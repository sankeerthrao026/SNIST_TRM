"""Unit tests for TriVeda Inventory agents (godown, expiry, suppliers)."""

from __future__ import annotations

import shutil
import uuid
from datetime import date, timedelta

import pytest

from app.services.triveda import expiry, godown, suppliers

REQUIRED_SIGNAL_FIELDS = {
    "agent",
    "item",
    "message",
    "date",
    "valid_until",
    "source",
    "synthetic",
    "cost_paise",
    "confidence",
}


@pytest.fixture()
def test_uid():
    uid = f"pytest_triveda_inv_{uuid.uuid4().hex[:10]}"
    yield uid
    target = godown.LOCAL_STORE_DIR / uid
    if target.exists():
        shutil.rmtree(target)


def test_godown_seed_and_status(test_uid: str):
    items = godown.get_stock(test_uid)
    assert len(items) > 0
    assert all(entry["synthetic"] is True for entry in items)
    for entry in items:
        expected = "LOW_STOCK" if entry["qty"] < entry["min_qty"] else "OK"
        assert entry["status"] == expected


def test_godown_delta_and_abs_updates(test_uid: str):
    # Create a new item with abs_qty -> LOW_STOCK
    created = godown.update_stock(test_uid, "Salt", abs_qty=3, min_qty=10, unit="kg")
    assert created["qty"] == 3.0
    assert created["min_qty"] == 10.0
    assert created["status"] == "LOW_STOCK"
    assert created["synthetic"] is False

    # Delta update brings it to OK
    updated = godown.update_stock(test_uid, "Salt", delta_qty=7)
    assert updated["qty"] == 10.0
    assert updated["status"] == "OK"

    # Delta below zero clamps at 0 -> LOW_STOCK
    clamped = godown.update_stock(test_uid, "Salt", delta_qty=-50)
    assert clamped["qty"] == 0.0
    assert clamped["status"] == "LOW_STOCK"

    # Absolute update back to OK
    restored = godown.update_stock(test_uid, "Salt", abs_qty=25)
    assert restored["qty"] == 25.0
    assert restored["status"] == "OK"


def test_expiry_fefo_sorting_and_exact_boundaries(test_uid: str):
    ref = date(2026, 6, 1)

    expiry.add_batch(test_uid, "L-15D", "Ghee", 5, (ref + timedelta(days=15)).isoformat(), ref)
    expiry.add_batch(test_uid, "L-03D", "Milk", 5, (ref + timedelta(days=3)).isoformat(), ref)
    expiry.add_batch(test_uid, "L-14D", "Curd", 5, (ref + timedelta(days=14)).isoformat(), ref)
    expiry.add_batch(test_uid, "L-04D", "Bread", 5, (ref + timedelta(days=4)).isoformat(), ref)

    batches = expiry.list_batches_fefo(test_uid, reference_date=ref)
    dates = [b["expiry_date"] for b in batches]
    assert dates == sorted(dates), "Batches must be strictly sorted FEFO (earliest first)"

    by_lot = {b["lot_id"]: b for b in batches}
    assert by_lot["L-03D"]["urgency"] == "CRITICAL"
    assert by_lot["L-03D"]["blocks_reorder"] is True

    assert by_lot["L-04D"]["urgency"] == "SOON"
    assert by_lot["L-04D"]["blocks_reorder"] is False

    assert by_lot["L-14D"]["urgency"] == "SOON"
    assert by_lot["L-14D"]["blocks_reorder"] is False

    assert by_lot["L-15D"]["urgency"] == "SAFE"
    assert by_lot["L-15D"]["blocks_reorder"] is False


def test_supplier_tiering_and_drafts_never_sent(test_uid: str):
    # Default seeded supplier should be synthetic and blacklisted (MAJOR)
    seeded = suppliers.get_supplier_status(test_uid, "Sri Lakshmi Poultry")
    assert seeded["tier"] == "BLACKLIST"
    assert seeded["synthetic"] is True
    assert seeded["blocks_restock"] is True
    assert seeded["sent"] is False
    assert seeded["whatsapp_draft"]

    # 0 complaints -> TRUSTED
    trusted = suppliers.get_supplier_status(test_uid, "Fresh Farm Dairy")
    assert trusted["tier"] == "TRUSTED"
    assert trusted["complaint_count"] == 0
    assert trusted["blocks_restock"] is False
    assert trusted["whatsapp_draft"] is None
    assert trusted["sent"] is False

    # 1 minor complaint -> WARN (with draft, sent=False)
    suppliers.log_complaint(
        test_uid,
        supplier="Annapurna Mills",
        item="Atta",
        issue="slightly torn outer bag",
        severity="MINOR",
        date_str="2026-06-01",
    )
    warned = suppliers.get_supplier_status(test_uid, "Annapurna Mills")
    assert warned["tier"] == "WARN"
    assert warned["blocks_restock"] is False
    assert warned["whatsapp_draft"]
    assert warned["sent"] is False

    # 2 minor complaints -> BLACKLIST
    suppliers.log_complaint(
        test_uid,
        supplier="Annapurna Mills",
        item="Atta",
        issue="underweight bag",
        severity="MINOR",
        date_str="2026-06-02",
    )
    blacklisted_2m = suppliers.get_supplier_status(test_uid, "Annapurna Mills")
    assert blacklisted_2m["tier"] == "BLACKLIST"
    assert blacklisted_2m["minor_count"] == 2
    assert blacklisted_2m["blocks_restock"] is True
    assert blacklisted_2m["whatsapp_draft"]
    assert blacklisted_2m["sent"] is False

    # 1 major complaint -> BLACKLIST
    suppliers.log_complaint(
        test_uid,
        supplier="Balaji Oils",
        item="Cooking Oil",
        issue="leaking tin seal",
        severity="MAJOR",
        date_str="2026-06-03",
    )
    blacklisted_maj = suppliers.get_supplier_status(test_uid, "Balaji Oils")
    assert blacklisted_maj["tier"] == "BLACKLIST"
    assert blacklisted_maj["major_count"] == 1
    assert blacklisted_maj["blocks_restock"] is True
    assert blacklisted_maj["whatsapp_draft"]
    assert blacklisted_maj["sent"] is False


def test_all_signals_have_required_fields(test_uid: str):
    ref = date(2026, 6, 1)
    expiry.add_batch(test_uid, "SIG-CRIT", "Milk", 4, (ref + timedelta(days=2)).isoformat(), ref)
    expiry.add_batch(test_uid, "SIG-SOON", "Curd", 6, (ref + timedelta(days=10)).isoformat(), ref)
    suppliers.log_complaint(test_uid, "Warn Vendor", "Sugar", "damp sack", "MINOR", ref.isoformat())

    stock_signals = godown.build_stock_signals(test_uid, reference_date=ref)
    expiry_signals = expiry.build_expiry_signals(test_uid, reference_date=ref)
    supplier_signals = suppliers.build_supplier_signals(test_uid, reference_date=ref)

    assert len(stock_signals) > 0
    assert len(expiry_signals) > 0
    assert len(supplier_signals) > 0

    for sig in stock_signals + expiry_signals + supplier_signals:
        missing = REQUIRED_SIGNAL_FIELDS - set(sig.keys())
        assert not missing, f"Signal missing fields {missing}: {sig}"

    for sig in supplier_signals:
        assert sig["sent"] is False
