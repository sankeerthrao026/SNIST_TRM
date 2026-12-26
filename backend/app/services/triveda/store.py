"""Owner-scoped JSON + Firestore persistence helper for TriVeda.

Stores TriVeda records under Firestore ``users/{uid}/triveda_{collection}``
when Firebase Admin is configured, with automatic fallback to
``backend/local_store/{safe_uid}/triveda_{collection}.json``.

Guarantees:
- Pure JSON, NO SQLite.
- Atomic writes (temp file + os.replace).
- Thread-safe via per-process RLock.
- Reuses existing ``LOCAL_STORE_DIR`` and ``firestore_service``.
"""

from __future__ import annotations

import json
import os
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.services.firestore_service import LOCAL_STORE_DIR, firestore_service

_STORE_LOCK = threading.RLock()


def _safe_segment(value: str) -> str:
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in str(value or "default"))
    return safe or "default"


def _collection_name(collection: str) -> str:
    col = _safe_segment(collection)
    return col if col.startswith("triveda_") else f"triveda_{col}"


def _local_path(user_id: str, collection: str) -> Path:
    user_dir = LOCAL_STORE_DIR / _safe_segment(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)
    return user_dir / f"{_collection_name(collection)}.json"


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(payload, indent=2, ensure_ascii=False, sort_keys=False)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}_", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(serialized)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _read_local_dict(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


class TriVedaStore:
    """Owner-scoped key-document persistence over Firestore with local JSON fallback."""

    def _firestore_col(self, user_id: str, collection: str):
        if firestore_service.firebase_initialized and firestore_service.db is not None:
            return (
                firestore_service.db.collection("users")
                .document(user_id)
                .collection(_collection_name(collection))
            )
        return None

    def get_record(self, user_id: str, collection: str, record_id: str) -> Optional[Dict[str, Any]]:
        with _STORE_LOCK:
            col = self._firestore_col(user_id, collection)
            if col is not None:
                try:
                    snap = col.document(record_id).get()
                    if snap.exists:
                        data = snap.to_dict() or {}
                        return dict(data)
                except Exception:
                    pass

            data = _read_local_dict(_local_path(user_id, collection))
            rec = data.get(record_id)
            return dict(rec) if isinstance(rec, dict) else None

    def list_records(self, user_id: str, collection: str) -> List[Dict[str, Any]]:
        with _STORE_LOCK:
            col = self._firestore_col(user_id, collection)
            if col is not None:
                try:
                    docs = col.stream()
                    return [dict(d.to_dict() or {}) for d in docs]
                except Exception:
                    pass

            data = _read_local_dict(_local_path(user_id, collection))
            return [dict(v) for v in data.values() if isinstance(v, dict)]

    def upsert_record(
        self, user_id: str, collection: str, record_id: str, record: Dict[str, Any]
    ) -> Dict[str, Any]:
        stored = dict(record)
        with _STORE_LOCK:
            col = self._firestore_col(user_id, collection)
            if col is not None:
                try:
                    col.document(record_id).set(stored)
                except Exception:
                    pass

            path = _local_path(user_id, collection)
            data = _read_local_dict(path)
            data[record_id] = stored
            _atomic_write_json(path, data)
            return dict(stored)

    def delete_record(self, user_id: str, collection: str, record_id: str) -> bool:
        with _STORE_LOCK:
            col = self._firestore_col(user_id, collection)
            if col is not None:
                try:
                    col.document(record_id).delete()
                except Exception:
                    pass

            path = _local_path(user_id, collection)
            data = _read_local_dict(path)
            if record_id in data:
                del data[record_id]
                _atomic_write_json(path, data)
                return True
            return False

    def clear_collection(self, user_id: str, collection: str) -> None:
        with _STORE_LOCK:
            path = _local_path(user_id, collection)
            if path.exists():
                _atomic_write_json(path, {})


triveda_store = TriVedaStore()
