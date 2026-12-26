"""Unit tests for TriVeda Stage 2 market agents (wholesale & trends)."""

from datetime import date

from app.services.triveda.trends import (
    build_trend_signals,
    list_market_trends,
)
from app.services.triveda.wholesale import (
    build_wholesale_signals,
    get_best_wholesale_option,
    list_wholesale_sources,
)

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


def _assert_iso_date(value: str) -> None:
    assert isinstance(value, str) and value
    date.fromisoformat(value)


def _assert_strict_int(value) -> None:
    assert type(value) is int


def test_all_four_telangana_markets_present():
    sources = list_wholesale_sources()
    assert len(sources) >= 4
    markets = {s["market"].lower() for s in sources}
    for expected in ("begum bazar", "kukatpally", "bowenpally", "gaddiannaram"):
        assert any(expected in m for m in markets), f"Missing market: {expected}"


def test_wholesale_records_integer_paise_and_synthetic_metadata():
    valid_categories = {"FMCG", "produce", "grains", "beverages", "dairy"}
    sources = list_wholesale_sources()
    seen_ids = set()

    for row in sources:
        assert row["id"] not in seen_ids
        seen_ids.add(row["id"])
        assert row["category"] in valid_categories
        _assert_strict_int(row["bulk_cost_paise"])
        assert row["bulk_cost_paise"] > 0
        _assert_strict_int(row["min_qty"])
        _assert_strict_int(row["typical_margin_bps"])
        assert row["synthetic"] is True
        _assert_iso_date(row["date"])
        _assert_iso_date(row["valid_until"])
        assert isinstance(row["source"], str) and row["source"].strip()


def test_wholesale_filtering_and_best_option():
    beverages = list_wholesale_sources(category="beverages")
    assert beverages
    assert all(row["category"] == "beverages" for row in beverages)

    tomato_options = list_wholesale_sources(item="tomato")
    assert len(tomato_options) >= 2

    best_tomato = get_best_wholesale_option("Tomato")
    assert best_tomato is not None
    _assert_strict_int(best_tomato["bulk_cost_paise"])
    assert best_tomato["bulk_cost_paise"] == min(
        opt["bulk_cost_paise"] for opt in tomato_options
    )
    assert get_best_wholesale_option("nonexistent-item-xyz") is None


def test_wholesale_returns_copies():
    first = list_wholesale_sources()
    first[0]["bulk_cost_paise"] = 999999999
    second = list_wholesale_sources()
    assert second[0]["bulk_cost_paise"] != 999999999


def test_trend_records_are_candidates_with_integer_paise():
    trends = list_market_trends()
    assert len(trends) >= 5
    valid_directions = {"UP", "DOWN", "STABLE"}

    for row in trends:
        assert row["direction"] in valid_directions
        _assert_strict_int(row["change_bps"])
        _assert_strict_int(row["suggested_cost_paise"])
        assert row["suggested_cost_paise"] > 0
        assert row["synthetic"] is True
        assert row["is_candidate"] is True
        _assert_iso_date(row["date"])
        _assert_iso_date(row["valid_until"])
        assert "DATA_GOV_IN_API_KEY" in row["source"]
        assert "demo" in row["source"].lower() or "synthetic" in row["source"].lower()

    up_trends = list_market_trends(direction="UP")
    assert up_trends
    assert all(row["direction"] == "UP" for row in up_trends)

    produce_trends = list_market_trends(category="produce")
    assert produce_trends
    assert all(row["category"] == "produce" for row in produce_trends)


def test_wholesale_and_trend_signals_schema_and_freshness():
    ws_signals = build_wholesale_signals(reference_date="2026-12-26")
    tr_signals = build_trend_signals(reference_date="2026-12-26")
    assert ws_signals
    assert tr_signals

    for sig in ws_signals + tr_signals:
        assert REQUIRED_SIGNAL_FIELDS.issubset(sig.keys())
        assert sig["synthetic"] is True
        _assert_strict_int(sig["cost_paise"])
        assert sig["cost_paise"] > 0
        _assert_iso_date(sig["date"])
        _assert_iso_date(sig["valid_until"])
        assert isinstance(sig["message"], str) and sig["message"].strip()
        assert isinstance(sig["source"], str) and sig["source"].strip()
        assert sig["confidence"] in {"low", "medium", "high"}

    expired_ws = build_wholesale_signals(reference_date="2028-01-01")
    assert all(sig["confidence"] == "low" for sig in expired_ws)

    expired_tr = build_trend_signals(reference_date="2028-01-01")
    assert all(sig["confidence"] == "low" for sig in expired_tr)
