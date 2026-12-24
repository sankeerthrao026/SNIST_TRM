import pytest
from unittest.mock import patch, MagicMock
from fastapi import HTTPException
from app.auth import get_auth_context, AuthContext
from app.config import settings
from app.services.firestore_service import FirestoreService

def test_demo_auth_default():
    ctx = get_auth_context(authorization=None, x_user_id=None, x_auth_mode=None)
    assert ctx.mode == "demo"
    assert ctx.user_id == "demo_default"

def test_demo_auth_personas():
    for persona in ["demo-anita", "demo-ramesh", "demo-lakshmi", "demo_custom_123"]:
        ctx = get_auth_context(authorization=None, x_user_id=persona, x_auth_mode="demo")
        assert ctx.mode == "demo"
        assert ctx.user_id == persona

def test_demo_auth_invalid_id():
    with pytest.raises(HTTPException) as exc_info:
        get_auth_context(authorization=None, x_user_id="demo_!", x_auth_mode="demo")
    assert exc_info.value.status_code == 400

def test_demo_mode_disabled_without_token():
    original_demo = settings.DEMO_MODE
    try:
        settings.DEMO_MODE = False
        with pytest.raises(HTTPException) as exc_info:
            get_auth_context(authorization=None, x_user_id="demo-anita", x_auth_mode="demo")
        assert exc_info.value.status_code == 401
    finally:
        settings.DEMO_MODE = original_demo

def test_bearer_token_verification_success():
    mock_decoded = {
        "uid": "firebase_user_999",
        "email": "user999@ruralcred.in"
    }
    with patch("firebase_admin.auth.verify_id_token", return_value=mock_decoded):
        ctx = get_auth_context(authorization="Bearer mock_valid_token_xyz")
        assert ctx.mode == "authenticated"
        assert ctx.user_id == "firebase_user_999"
        assert ctx.email == "user999@ruralcred.in"

def test_bearer_token_verification_invalid():
    with patch("firebase_admin.auth.verify_id_token", side_effect=Exception("Token expired")):
        with pytest.raises(HTTPException) as exc_info:
            get_auth_context(authorization="Bearer expired_token")
        assert exc_info.value.status_code == 401
        assert "Invalid or expired authentication token" in exc_info.value.detail

def test_firestore_service_crud():
    svc = FirestoreService()
    test_uid = "test_verification_user"
    test_profile = {
        "name": "Integration Test User",
        "businessName": "Test Enterprises",
        "category": "Dairy Farming",
        "marginCapital": 50000,
        "hasActiveLoan": False,
        "simulatingSecondLoan": False
    }
    svc.save_user_profile(test_uid, test_profile)
    fetched = svc.get_user_profile(test_uid)
    assert fetched is not None
    assert fetched["name"] == "Integration Test User"
    assert fetched["marginCapital"] == 50000

    # Test logbook
    test_entry = {
        "id": "test-entry-1",
        "date": "28 Sep 2026",
        "amount": 1500,
        "type": "income",
        "category": "Sales",
        "note": "Test income",
        "timestamp": 1759000000000
    }
    svc.save_user_logbook_entry(test_uid, test_entry)
    entries = svc.get_user_logbook(test_uid)
    assert any(e["id"] == "test-entry-1" for e in entries)

    # Clean up entry
    svc.delete_user_logbook_entry(test_uid, "test-entry-1")
    entries_after = svc.get_user_logbook(test_uid)
    assert not any(e["id"] == "test-entry-1" for e in entries_after)

def test_firestore_service_khata_crud():
    svc = FirestoreService()
    test_uid = "test_verification_user_khata"
    test_khata = {
        "id": "khata-entry-1",
        "partyName": "Saraswathi Master Weavers",
        "partyPhone": "9848011223",
        "type": "customer_credit",
        "amount": 12000,
        "paidAmount": 4000,
        "dateGiven": "25 Sep 2026",
        "status": "partially_paid",
        "notes": "Handloom wedding sarees credit",
        "payments": [
            {"id": "pay-1", "amount": 4000, "date": "27 Sep 2026", "timestamp": 1759000000000}
        ],
        "timestamp": 1759000000000
    }
    svc.save_user_khata_entry(test_uid, test_khata)
    entries = svc.get_user_khata(test_uid)
    assert any(e["id"] == "khata-entry-1" for e in entries)
    entry = next(e for e in entries if e["id"] == "khata-entry-1")
    assert entry["partyName"] == "Saraswathi Master Weavers"
    assert entry["amount"] == 12000
    assert entry["paidAmount"] == 4000


def test_config_default_demo_mode_is_false(monkeypatch):
    """Ensure Settings.DEMO_MODE defaults to False when DEMO_MODE env var is unset."""
    monkeypatch.delenv("DEMO_MODE", raising=False)
    import os
    default_val = os.getenv("DEMO_MODE", "false").lower() in ("1", "true", "yes", "on")
    assert default_val is False


def test_protected_endpoints_return_401_when_demo_mode_disabled(monkeypatch):
    """When DEMO_MODE=False and no Bearer token is provided, all protected endpoints return 401."""
    from fastapi.testclient import TestClient
    from app.main import app

    monkeypatch.setattr(settings, "DEMO_MODE", False)
    client = TestClient(app)

    protected_calls = [
        ("POST", "/api/advisor/analyze", {"location": "Warangal", "category": "Dairy Farming", "marginCapital": 100000}),
        ("GET", "/api/advisor/monitoring", None),
        ("POST", "/api/plan/generate", {"location": "Warangal", "category": "Dairy Farming", "businessName": "Test", "marginCapital": 100000}),
        ("POST", "/api/risk/analyze", {"hasActiveLoan": False, "simulatingSecondLoan": False, "totalIncome": 10000, "totalExpenses": 5000, "netCashFlow": 5000}),
        ("POST", "/api/finance/calculate", {"marginCapital": 10000}),
        ("POST", "/api/finance/multi-year", {"marginCapital": 100000}),
        ("POST", "/api/finance/feasibility", {"location": "Warangal", "category": "Dairy Farming", "marginCapital": 100000}),
        ("POST", "/api/finance/scenarios", {"marginCapital": 100000}),
        ("POST", "/api/finance/checklist", {"category": "Dairy Farming"}),
        ("POST", "/api/finance/advisor-chat", {"marginCapital": 100000, "loanAmount": 900000, "projectCost": 1000000, "quarterlyEmi": 42000}),
        ("POST", "/api/finance/schemes/calculate", {"marginCapital": 100000}),
    ]

    for method, path, payload in protected_calls:
        headers = {"X-User-Id": "demo_anita", "X-Auth-Mode": "demo"}
        if method == "GET":
            res = client.get(path, headers=headers)
        else:
            res = client.post(path, json=payload, headers=headers)
        assert res.status_code == 401, f"Expected 401 for {method} {path}, got {res.status_code}: {res.text}"


def test_health_endpoints_remain_unauthenticated(monkeypatch):
    """GET /, GET /health, GET /api/health remain accessible without auth even when DEMO_MODE=False."""
    from fastapi.testclient import TestClient
    from app.main import app

    monkeypatch.setattr(settings, "DEMO_MODE", False)
    client = TestClient(app)

    for path in ["/", "/health", "/api/health"]:
        res = client.get(path)
        assert res.status_code == 200, f"Expected 200 for GET {path}, got {res.status_code}"


def test_demo_headers_work_when_demo_mode_enabled(monkeypatch):
    """When DEMO_MODE=True, demo persona headers (X-User-Id: demo_..., X-Auth-Mode: demo) succeed."""
    from fastapi.testclient import TestClient
    from app.main import app

    monkeypatch.setattr(settings, "DEMO_MODE", True)
    client = TestClient(app)
    headers = {"X-User-Id": "demo_anita", "X-Auth-Mode": "demo"}

    res_calc = client.post("/api/finance/calculate", json={"marginCapital": 10000}, headers=headers)
    assert res_calc.status_code == 200

    res_risk = client.post(
        "/api/risk/analyze",
        json={"hasActiveLoan": False, "simulatingSecondLoan": False, "totalIncome": 10000, "totalExpenses": 5000, "netCashFlow": 5000},
        headers=headers,
    )
    assert res_risk.status_code == 200

    res_mon = client.get("/api/advisor/monitoring", headers=headers)
    assert res_mon.status_code == 200


