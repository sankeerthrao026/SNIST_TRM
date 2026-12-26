"""Unit tests for TriVeda real finance snapshot + GeminiService live AI fixes."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services.gemini_service import GeminiService
from app.services.triveda.finance_snapshot import build_user_finance_snapshot


def test_integer_paise_cash_flow_respects_non_cash_and_drafts():
    entries = [
        {"id": "e1", "date": "2026-10-01", "amount": 1000.50, "type": "income", "category": "Sales", "note": "Cash sale", "tags": ["#dir:in"]},
        {"id": "e2", "date": "2026-10-02", "amount": 250.25, "type": "expense", "category": "Feed", "note": "Feed", "tags": ["#dir:out"]},
        {"id": "e3", "date": "2026-10-02", "amount": 500.00, "type": "income", "category": "Sales", "note": "Credit sale", "tags": ["#tx:credit_sale"]},
        {"id": "e4", "date": "2026-10-03", "amount": 400.00, "type": "expense", "category": "Other", "note": "Non-cash", "tags": ["#dir:none"]},
        {"id": "e5", "date": "2026-10-03", "amount": 999.00, "type": "income", "category": "Sales", "note": "Draft", "tags": ["#confirmed:false"]},
    ]
    snap = build_user_finance_snapshot("u1", query="what is my cash flow", entries_override=entries, khata_override=[])

    assert snap["has_logbook_data"] is True
    assert snap["has_khata_data"] is False
    assert snap["confirmed_logbook_count"] == 4
    assert snap["draft_excluded_count"] == 1
    assert isinstance(snap["cash_in_paise"], int)
    assert isinstance(snap["cash_out_paise"], int)
    assert isinstance(snap["net_cash_paise"], int)
    assert snap["cash_in_paise"] == 100050
    assert snap["cash_out_paise"] == 25025
    assert snap["net_cash_paise"] == 75025


def test_khata_per_person_balances_and_repayment_deduplicated_by_tag_and_date():
    entries = [
        # Already recorded cash sale
        {"id": "l1", "date": "2026-10-01", "amount": 5000.0, "type": "income", "category": "Sales", "note": "Milk", "tags": []},
        # Ramesh repayment already logged with #khata:k1 tag -> MUST NOT be double-counted
        {"id": "l2", "date": "2026-10-05", "amount": 1000.0, "type": "income", "category": "Khata", "note": "Ramesh paid", "tags": ["#khata:k1"]},
        # Supplier repayment already logged with matching (amount, date, direction=out) -> MUST NOT be double-counted
        {"id": "l3", "date": "2026-10-06", "amount": 400.0, "type": "expense", "category": "Khata", "note": "Feed vendor paid", "tags": []},
    ]
    khata = [
        {
            "id": "k1",
            "partyName": "Ramesh",
            "type": "customer_credit",
            "amount": 2500.0,
            "paidAmount": 1500.0,
            "dateGiven": "2026-10-01",
            "payments": [
                # Duplicate of l2 (matched by #khata:k1) -> count once
                {"id": "p1", "amount": 1000.0, "date": "2026-10-05"},
                # NOT in logbook -> add once to cash_in_paise
                {"id": "p2", "amount": 500.0, "date": "2026-10-07"},
            ],
        },
        {
            "id": "k2",
            "partyName": "Feed Vendor",
            "type": "supplier_credit",
            "amount": 1200.0,
            "paidAmount": 400.0,
            "dateGiven": "2026-10-02",
            "payments": [
                # Duplicate of l3 (matched by amount + date + out) -> count once
                {"id": "p3", "amount": 400.0, "date": "2026-10-06"},
            ],
        },
    ]

    snap = build_user_finance_snapshot(
        "u1",
        query="how much does ramesh owe me?",
        entries_override=entries,
        khata_override=khata,
    )

    assert snap["has_khata_data"] is True
    # Cash in = 5000 (l1) + 1000 (l2/p1 once) + 500 (p2 not in logbook) = 6500.00
    assert snap["cash_in_paise"] == 650000
    # Cash out = 400 (l3/p3 once) = 400.00
    assert snap["cash_out_paise"] == 40000
    assert snap["net_cash_paise"] == 610000
    assert snap["khata_repayments_deduplicated_count"] == 2
    assert snap["khata_repayments_added_paise"] == 50000

    # Receivables / Payables
    assert snap["khata_customer_receivable_paise"] == 100000  # 2500 - 1500
    assert snap["khata_supplier_payable_paise"] == 80000      # 1200 - 400

    # Matched person details
    assert snap["matched_person"] is not None
    assert snap["matched_person"]["name"] == "Ramesh"
    assert snap["matched_person"]["total_paise"] == 250000
    assert snap["matched_person"]["paid_paise"] == 150000
    assert snap["matched_person"]["balance_paise"] == 100000
    assert snap["matched_person"]["payments_count"] == 2
    assert "Ramesh" in snap["compact_context_text"]


def test_unknown_person_suresh_returns_none_and_extracts_amount():
    khata = [
        {"id": "k1", "partyName": "Ramesh", "type": "customer_credit", "amount": 2000.0, "paidAmount": 0.0, "payments": []},
    ]
    snap = build_user_finance_snapshot(
        "u1",
        query="can i give a 1000 khata to suresh",
        entries_override=[],
        khata_override=khata,
    )

    assert snap["has_logbook_data"] is False
    assert snap["has_khata_data"] is True
    assert snap["target_person_query"] == "suresh"
    assert snap["target_amount_paise"] == 100000
    assert snap["matched_person"] is None
    assert "NOT found in Khata" in snap["compact_context_text"]
    assert "Ramesh" not in snap["compact_context_text"]


def test_gemini_service_fallback_model_and_nvidia_disable_thinking():
    svc = GeminiService()
    svc.api_key = "test-key"
    svc.gemini_model = "gemini-3.8-flash"
    svc.nvidia_api_key = "nv-test-key"
    svc.nvidia_model = "nvidia/nemotron-3.5-lightning-30b-a3b"

    # 1. Gemini 429 on gemini-3.8-flash falls back to gemini-3.5-flash-lite
    attempted_models = []

    def fake_generate_content(model, contents, config):
        attempted_models.append(model)
        if model == "gemini-3.8-flash":
            raise RuntimeError("429 RESOURCE_EXHAUSTED: quota exceeded")
        return SimpleNamespace(text="Fallback reply OK", usage_metadata=None)

    svc.client = SimpleNamespace(models=SimpleNamespace(generate_content=fake_generate_content))
    res = svc._call_gemini("sys", "user", max_tokens=128, json_mode=False)

    assert res == "Fallback reply OK"
    assert attempted_models == ["gemini-3.8-flash", "gemini-3.5-flash-lite"]
    assert svc.last_model_used == "Google Gemini • gemini-3.5-flash-lite"
    assert svc.last_failure_reason is None

    # 2. NVIDIA sends chat_template_kwargs.enable_thinking == False
    captured_payload = {}

    def fake_post(url, headers, json, timeout):
        captured_payload.update(json)
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "choices": [{"message": {"content": "Direct answer"}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        }
        return resp

    with patch("httpx.post", side_effect=fake_post):
        nim_res = svc._call_nvidia_nim("sys", "user", max_tokens=128, json_mode=False)

    assert nim_res == "Direct answer"
    assert captured_payload["chat_template_kwargs"] == {"enable_thinking": False}


def test_gemini_service_records_sanitized_last_failure_reason():
    svc = GeminiService()
    svc.api_key = "secret-gemini-key-should-not-leak"
    svc.gemini_model = "gemini-3.8-flash"
    svc.nvidia_api_key = "secret-nvidia-key-should-not-leak"

    def always_429(model, contents, config):
        raise RuntimeError("429 quota exceeded for secret-gemini-key-should-not-leak")

    svc.client = SimpleNamespace(models=SimpleNamespace(generate_content=always_429))

    def nvidia_503(url, headers, json, timeout):
        resp = MagicMock()
        resp.status_code = 503
        resp.text = "Service unavailable"
        return resp

    with patch("httpx.post", side_effect=nvidia_503):
        reply = svc.generate_conversational_finance_reply(
            user_query="can i give a 1000 khata to suresh",
            loan_context={},
            language="en",
        )

    assert reply is None
    assert svc.last_failure_reason is not None
    assert "429" in svc.last_failure_reason
    assert "Gemini" in svc.last_failure_reason
    assert "NVIDIA" in svc.last_failure_reason
    assert "secret-gemini-key" not in svc.last_failure_reason
    assert "secret-nvidia-key" not in svc.last_failure_reason
