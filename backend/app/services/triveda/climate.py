"""Climate & Event Radar Agent for TriVeda (Telangana / Hyderabad).

Combines live Open-Meteo weather forecasts (with strict bounded timeout and
graceful offline fallback) with a dated synthetic Telangana festival & IPL
cricket event calendar to produce structured demand signals in integer paise.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from typing import Any, Callable, Dict, List, Optional, Union

DEFAULT_LAT = 17.3850
DEFAULT_LON = 78.4867
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
DEFAULT_TIMEOUT_S = 5.0

HEATWAVE_THRESHOLD_C = 40.0
HEAVY_RAIN_THRESHOLD_MM = 20.0

DateLike = Union[date, datetime, str, None]

# Dated Telangana festival & IPL cricket calendar (explicitly synthetic).
# All suggested stock-up costs are integer paise (100 paise = INR 1).
TELANGANA_EVENTS: List[Dict[str, Any]] = [
    {
        "event": "Bathukamma",
        "date": "2026-10-10",
        "valid_until": "2026-10-18",
        "category": "festival",
        "affected_items": ["flowers", "puja oil", "sweets", "snacks"],
        "suggested_cost_paise": 250000,
        "elasticity_note": "High demand for puja essentials and festive snacks across Telangana households.",
        "synthetic": True,
        "source": "telangana_event_calendar",
    },
    {
        "event": "Dussehra (Vijayadashami)",
        "date": "2026-10-20",
        "valid_until": "2026-10-21",
        "category": "festival",
        "affected_items": ["sweets", "dry fruits", "cool drinks", "puja items"],
        "suggested_cost_paise": 300000,
        "elasticity_note": "Major gifting and family gathering peak; strong price tolerance on sweets and beverages.",
        "synthetic": True,
        "source": "telangana_event_calendar",
    },
    {
        "event": "Diwali",
        "date": "2026-11-08",
        "valid_until": "2026-11-10",
        "category": "festival",
        "affected_items": ["cooking oil", "sweets", "dry fruits", "diyas", "sugar"],
        "suggested_cost_paise": 400000,
        "elasticity_note": "Peak annual spike for oil, sugar, dry fruits, and lighting items.",
        "synthetic": True,
        "source": "telangana_event_calendar",
    },
    {
        "event": "Sankranti (Makara Sankranti)",
        "date": "2027-01-14",
        "valid_until": "2027-01-16",
        "category": "festival",
        "affected_items": ["rice", "jaggery", "sesame", "ghee", "snacks"],
        "suggested_cost_paise": 350000,
        "elasticity_note": "Traditional Pongal/Sankranti sweet preparation drives steep jaggery and ghee demand.",
        "synthetic": True,
        "source": "telangana_event_calendar",
    },
    {
        "event": "Ramzan (Eid-ul-Fitr)",
        "date": "2027-03-10",
        "valid_until": "2027-03-11",
        "category": "festival",
        "affected_items": ["vermicelli", "sugar", "milk", "dates", "dry fruits"],
        "suggested_cost_paise": 380000,
        "elasticity_note": "Sheer khurma preparation triggers sharp short-term spike in vermicelli, milk, and dry fruits.",
        "synthetic": True,
        "source": "telangana_event_calendar",
    },
    {
        "event": "IPL Cricket Matches (SRH Home Window)",
        "date": "2027-03-22",
        "valid_until": "2027-05-20",
        "category": "cricket",
        "affected_items": ["cold drinks", "chips", "biscuits", "instant noodles", "bottled water"],
        "suggested_cost_paise": 200000,
        "elasticity_note": "Evening match screenings boost impulse demand for cold beverages and packaged snacks.",
        "synthetic": True,
        "source": "telangana_event_calendar",
    },
]


def _normalize_date(value: DateLike) -> date:
    """Parse a date-like value into a ``datetime.date``."""
    if value is None:
        return date.today()
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return date.fromisoformat(value.strip()[:10])
    raise TypeError(f"Unsupported date value: {type(value)!r}")


def _build_open_meteo_url(lat: float, lon: float) -> str:
    params = urllib.parse.urlencode(
        {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "daily": "temperature_2m_max,precipitation_sum",
            "timezone": "Asia/Kolkata",
            "forecast_days": 7,
        }
    )
    return f"{OPEN_METEO_URL}?{params}"


def _default_http_get(url: str, timeout: float = DEFAULT_TIMEOUT_S) -> Dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "TriVeda-ClimateRadar/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        raw = response.read().decode("utf-8")
    return json.loads(raw)


def _parse_http_response(response: Any) -> Dict[str, Any]:
    if isinstance(response, dict):
        return response
    if hasattr(response, "json") and callable(response.json):
        data = response.json()
        if isinstance(data, dict):
            return data
        raise ValueError("HTTP response .json() did not return a JSON object")
    if isinstance(response, (bytes, bytearray)):
        return json.loads(response.decode("utf-8"))
    if isinstance(response, str):
        return json.loads(response)
    raise ValueError(f"Unsupported HTTP response type: {type(response)!r}")


def _fallback_forecast(lat: float, lon: float, error_msg: str) -> Dict[str, Any]:
    return {
        "status": "FALLBACK",
        "source": "offline_fallback",
        "fallback": True,
        "synthetic": True,
        "lat": lat,
        "lon": lon,
        "forecast_days": [],
        "max_temp_c": None,
        "precip_mm": None,
        "heatwave": False,
        "heavy_rain": False,
        "alerts": [],
        "error": error_msg,
    }


def fetch_weather_forecast(
    lat: float = DEFAULT_LAT,
    lon: float = DEFAULT_LON,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    http_get: Optional[Callable[..., Any]] = None,
) -> Dict[str, Any]:
    """Fetch 7-day forecast from Open-Meteo and flag heatwave or heavy rain.

    Never raises on network errors, timeouts, or malformed payloads. Always
    returns an explicit fallback payload with ``fallback=True``,
    ``synthetic=True``, and ``source="offline_fallback"`` on failure.
    """
    url = _build_open_meteo_url(lat, lon)
    getter = http_get if http_get is not None else _default_http_get
    try:
        raw_response = getter(url, timeout=timeout_s)
        payload = _parse_http_response(raw_response)

        daily = payload.get("daily")
        if not isinstance(daily, dict):
            raise ValueError("Open-Meteo response missing 'daily' object")

        times = daily.get("time") or []
        temps = daily.get("temperature_2m_max") or []
        precips = daily.get("precipitation_sum") or []

        if not temps and not precips:
            raise ValueError("Open-Meteo response missing daily temperature/precipitation arrays")

        days: List[Dict[str, Any]] = []
        max_len = max(len(times), len(temps), len(precips))
        for idx in range(max_len):
            day_date = str(times[idx]) if idx < len(times) else None
            t_val = float(temps[idx]) if idx < len(temps) and temps[idx] is not None else None
            p_val = float(precips[idx]) if idx < len(precips) and precips[idx] is not None else None
            days.append(
                {
                    "date": day_date,
                    "max_temp_c": t_val,
                    "precip_mm": p_val,
                }
            )

        valid_temps = [d["max_temp_c"] for d in days if d["max_temp_c"] is not None]
        valid_precips = [d["precip_mm"] for d in days if d["precip_mm"] is not None]
        peak_temp = max(valid_temps) if valid_temps else None
        peak_precip = max(valid_precips) if valid_precips else None

        heatwave = peak_temp is not None and peak_temp >= HEATWAVE_THRESHOLD_C
        heavy_rain = peak_precip is not None and peak_precip >= HEAVY_RAIN_THRESHOLD_MM

        alerts: List[Dict[str, Any]] = []
        if heatwave:
            hot_day = next(
                (d for d in days if d["max_temp_c"] == peak_temp),
                {"date": date.today().isoformat()},
            )
            alerts.append(
                {
                    "type": "heatwave",
                    "date": hot_day.get("date") or date.today().isoformat(),
                    "value": peak_temp,
                    "unit": "C",
                    "level": "HIGH",
                    "affected_items": ["cold drinks", "bottled water", "ORS"],
                    "suggested_cost_paise": 150000,
                }
            )
        if heavy_rain:
            wet_day = next(
                (d for d in days if d["precip_mm"] == peak_precip),
                {"date": date.today().isoformat()},
            )
            alerts.append(
                {
                    "type": "heavy_rain",
                    "date": wet_day.get("date") or date.today().isoformat(),
                    "value": peak_precip,
                    "unit": "mm",
                    "level": "HIGH",
                    "affected_items": ["umbrellas", "raincoats", "hot snacks"],
                    "suggested_cost_paise": 120000,
                }
            )

        return {
            "status": "OK",
            "source": "open-meteo",
            "fallback": False,
            "synthetic": False,
            "lat": lat,
            "lon": lon,
            "forecast_days": days,
            "max_temp_c": peak_temp,
            "precip_mm": peak_precip,
            "heatwave": heatwave,
            "heavy_rain": heavy_rain,
            "alerts": alerts,
            "error": None,
        }
    except Exception as exc:  # noqa: BLE001 — graceful fallback is mandatory
        return _fallback_forecast(lat, lon, str(exc))


def get_upcoming_events(
    reference_date: DateLike = None,
    window_days: int = 30,
) -> List[Dict[str, Any]]:
    """Return synthetic Telangana festival & IPL events active within the window."""
    ref = _normalize_date(reference_date)
    horizon = ref + timedelta(days=window_days)

    upcoming: List[Dict[str, Any]] = []
    for entry in TELANGANA_EVENTS:
        ev_start = date.fromisoformat(entry["date"])
        ev_end = date.fromisoformat(entry["valid_until"])
        if ev_end >= ref and ev_start <= horizon:
            item = dict(entry)
            item["days_until"] = max(0, (ev_start - ref).days)
            upcoming.append(item)

    upcoming.sort(key=lambda e: e["date"])
    return upcoming


def build_climate_signals(
    lat: float = DEFAULT_LAT,
    lon: float = DEFAULT_LON,
    reference_date: DateLike = None,
    force_fallback: bool = False,
    http_get: Optional[Callable[..., Any]] = None,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    window_days: int = 30,
) -> List[Dict[str, Any]]:
    """Build structured climate & event demand signals for TriVeda.

    Every signal contains:
    ``agent``, ``item``, ``message``, ``date``, ``valid_until``, ``source``,
    ``synthetic``, ``cost_paise`` (int), ``confidence``, ``event_type``,
    ``alert_level``.
    """
    ref = _normalize_date(reference_date)
    ref_iso = ref.isoformat()
    signals: List[Dict[str, Any]] = []

    if force_fallback:
        forecast = _fallback_forecast(lat, lon, "force_fallback requested")
    else:
        forecast = fetch_weather_forecast(
            lat=lat,
            lon=lon,
            timeout_s=timeout_s,
            http_get=http_get,
        )

    if forecast["fallback"]:
        signals.append(
            {
                "agent": "climate",
                "item": "general essentials",
                "message": (
                    f"Weather radar unavailable ({forecast['error']}); "
                    "using offline fallback advisory."
                ),
                "date": ref_iso,
                "valid_until": (ref + timedelta(days=1)).isoformat(),
                "source": "offline_fallback",
                "synthetic": True,
                "fallback": True,
                "cost_paise": 0,
                "confidence": 0.25,
                "event_type": "weather_fallback",
                "alert_level": "INFO",
            }
        )
    else:
        for alert in forecast["alerts"]:
            alert_date_str = str(alert.get("date") or ref_iso)
            try:
                alert_date = date.fromisoformat(alert_date_str[:10])
            except ValueError:
                alert_date = ref
            valid_until = (alert_date + timedelta(days=3)).isoformat()

            if alert["type"] == "heatwave":
                message = (
                    f"Heatwave alert ({alert['value']:.1f}°C forecast on {alert_date.isoformat()}): "
                    "expect higher demand for cold drinks, bottled water, and ORS."
                )
                confidence = 0.85
            else:
                message = (
                    f"Heavy rain alert ({alert['value']:.1f} mm forecast on {alert_date.isoformat()}): "
                    "stock umbrellas, raincoats, and hot snacks."
                )
                confidence = 0.80

            signals.append(
                {
                    "agent": "climate",
                    "item": ", ".join(alert["affected_items"]),
                    "message": message,
                    "date": alert_date.isoformat(),
                    "valid_until": valid_until,
                    "source": "open-meteo",
                    "synthetic": False,
                    "cost_paise": int(alert["suggested_cost_paise"]),
                    "confidence": confidence,
                    "event_type": alert["type"],
                    "alert_level": alert["level"],
                }
            )

    for ev in get_upcoming_events(reference_date=ref, window_days=window_days):
        signals.append(
            {
                "agent": "climate",
                "item": ", ".join(ev["affected_items"]),
                "message": (
                    f"Upcoming {ev['event']} ({ev['date']} to {ev['valid_until']}): "
                    f"{ev['elasticity_note']}"
                ),
                "date": ev["date"],
                "valid_until": ev["valid_until"],
                "source": ev["source"],
                "synthetic": True,
                "cost_paise": int(ev["suggested_cost_paise"]),
                "confidence": 0.70,
                "event_type": ev["category"],
                "alert_level": "MEDIUM",
            }
        )

    return signals
