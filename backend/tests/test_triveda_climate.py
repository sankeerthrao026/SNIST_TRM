"""Unit tests for TriVeda Climate & Event Radar Agent.

All HTTP calls are mocked — no live network access occurs during tests.
"""

from __future__ import annotations

import os
import sys
import unittest
from datetime import date

BACKEND_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_ROOT not in sys.path:
    sys.path.insert(0, BACKEND_ROOT)

from app.services.triveda.climate import (
    DEFAULT_LAT,
    DEFAULT_LON,
    TELANGANA_EVENTS,
    build_climate_signals,
    fetch_weather_forecast,
    get_upcoming_events,
)

REQUIRED_SIGNAL_FIELDS = (
    "agent",
    "item",
    "message",
    "date",
    "valid_until",
    "source",
    "synthetic",
    "cost_paise",
    "confidence",
)


class TestTrivedaClimate(unittest.TestCase):
    def test_heatwave_forecast_emits_live_signal(self):
        captured = {}

        def fake_http_get(url, timeout=5.0):
            captured["url"] = url
            captured["timeout"] = timeout
            return {
                "daily": {
                    "time": ["2027-04-20", "2027-04-21"],
                    "temperature_2m_max": [39.0, 42.5],
                    "precipitation_sum": [0.0, 1.2],
                }
            }

        forecast = fetch_weather_forecast(
            lat=DEFAULT_LAT,
            lon=DEFAULT_LON,
            timeout_s=5.0,
            http_get=fake_http_get,
        )
        self.assertEqual(forecast["status"], "OK")
        self.assertFalse(forecast["fallback"])
        self.assertFalse(forecast["synthetic"])
        self.assertEqual(forecast["source"], "open-meteo")
        self.assertTrue(forecast["heatwave"])
        self.assertFalse(forecast["heavy_rain"])
        self.assertEqual(forecast["max_temp_c"], 42.5)
        self.assertEqual(captured["timeout"], 5.0)
        self.assertIn("api.open-meteo.com/v1/forecast", captured["url"])

        signals = build_climate_signals(
            reference_date=date(2027, 4, 20),
            http_get=fake_http_get,
            window_days=7,
        )
        heat_signals = [s for s in signals if s["event_type"] == "heatwave"]
        self.assertEqual(len(heat_signals), 1)
        sig = heat_signals[0]
        self.assertFalse(sig["synthetic"])
        self.assertEqual(sig["source"], "open-meteo")
        self.assertEqual(sig["alert_level"], "HIGH")
        self.assertIsInstance(sig["cost_paise"], int)
        self.assertIn("cold drinks", sig["item"].lower())
        self.assertIn("water", sig["item"].lower())
        self.assertIn("ors", sig["item"].lower())
        for field in REQUIRED_SIGNAL_FIELDS:
            self.assertIn(field, sig)

    def test_heavy_rain_forecast_detection(self):
        def fake_http_get(url, timeout=5.0):
            return {
                "daily": {
                    "time": ["2026-08-10"],
                    "temperature_2m_max": [29.0],
                    "precipitation_sum": [34.5],
                }
            }

        forecast = fetch_weather_forecast(http_get=fake_http_get)
        self.assertEqual(forecast["status"], "OK")
        self.assertTrue(forecast["heavy_rain"])
        self.assertFalse(forecast["heatwave"])
        self.assertEqual(len(forecast["alerts"]), 1)
        self.assertEqual(forecast["alerts"][0]["type"], "heavy_rain")

    def test_weather_failure_and_timeout_return_graceful_fallback(self):
        def timeout_get(url, timeout=5.0):
            raise TimeoutError("Open-Meteo request timed out")

        forecast = fetch_weather_forecast(http_get=timeout_get)
        self.assertEqual(forecast["status"], "FALLBACK")
        self.assertTrue(forecast["fallback"])
        self.assertTrue(forecast["synthetic"])
        self.assertEqual(forecast["source"], "offline_fallback")
        self.assertIn("timed out", forecast["error"])

        signals = build_climate_signals(
            reference_date="2027-01-10",
            http_get=timeout_get,
            window_days=10,
        )
        fallback_signals = [s for s in signals if s["event_type"] == "weather_fallback"]
        self.assertEqual(len(fallback_signals), 1)
        fs = fallback_signals[0]
        self.assertTrue(fs["synthetic"])
        self.assertEqual(fs["source"], "offline_fallback")
        self.assertTrue(fs["fallback"])
        for field in REQUIRED_SIGNAL_FIELDS:
            self.assertIn(field, fs)

    def test_force_fallback_skips_network_call(self):
        called = False

        def should_not_be_called(url, timeout=5.0):
            nonlocal called
            called = True
            return {}

        signals = build_climate_signals(
            reference_date="2026-10-05",
            force_fallback=True,
            http_get=should_not_be_called,
            window_days=20,
        )
        self.assertFalse(called)
        self.assertTrue(any(s["source"] == "offline_fallback" for s in signals))

    def test_upcoming_festival_and_ipl_events_lookup(self):
        sankranti_window = get_upcoming_events(reference_date="2027-01-01", window_days=20)
        names = [e["event"] for e in sankranti_window]
        self.assertTrue(any("Sankranti" in n for n in names))
        for ev in sankranti_window:
            self.assertTrue(ev["synthetic"])
            self.assertIsInstance(ev["suggested_cost_paise"], int)

        ipl_window = get_upcoming_events(reference_date="2027-03-01", window_days=30)
        ipl_names = [e["event"] for e in ipl_window]
        self.assertTrue(any("IPL" in n for n in ipl_names))
        self.assertTrue(any("Ramzan" in n for n in ipl_names))

        # All catalog entries must be marked synthetic with integer paise costs
        for ev in TELANGANA_EVENTS:
            self.assertTrue(ev["synthetic"])
            self.assertIsInstance(ev["suggested_cost_paise"], int)

    def test_all_signals_have_required_fields_and_int_paise(self):
        def ok_http_get(url, timeout=5.0):
            return {
                "daily": {
                    "time": ["2026-10-08"],
                    "temperature_2m_max": [41.0],
                    "precipitation_sum": [25.0],
                }
            }

        signals = build_climate_signals(
            reference_date="2026-10-08",
            http_get=ok_http_get,
            window_days=35,
        )
        self.assertGreaterEqual(len(signals), 3)
        for sig in signals:
            for field in REQUIRED_SIGNAL_FIELDS:
                self.assertIn(field, sig)
            self.assertEqual(sig["agent"], "climate")
            self.assertIsInstance(sig["cost_paise"], int)
            self.assertIsInstance(sig["synthetic"], bool)
            self.assertIsInstance(sig["confidence"], float)
            self.assertGreaterEqual(sig["confidence"], 0.0)
            self.assertLessEqual(sig["confidence"], 1.0)


if __name__ == "__main__":
    unittest.main()
