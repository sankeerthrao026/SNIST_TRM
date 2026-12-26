"""Pure integer paise money utilities for TriVeda.

All currency calculations in TriVeda MUST remain in integer paise (`int`).
No floating-point arithmetic is permitted for money values.
"""

from decimal import Decimal, InvalidOperation
from typing import Any, Optional


def ensure_int_paise(value: Any, field_name: str = "amount_paise") -> int:
    """Validate that a value is a strict integer (not bool or float)."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError(f"{field_name} must be an integer in paise, got {type(value).__name__}")
    return value


def _indian_group(digits: str) -> str:
    """Format a non-negative integer digit string using Indian numbering (3,2,2,...)."""
    if len(digits) <= 3:
        return digits
    last3 = digits[-3:]
    rest = digits[:-3]
    groups = []
    while len(rest) > 2:
        groups.append(rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.append(rest)
    groups.reverse()
    return ",".join(groups) + "," + last3


def format_paise_inr(paise: int, include_paise: bool = True) -> str:
    """Format integer paise as an INR string using pure integer slicing.

    Examples:
        format_paise_inr(300000) -> '₹3,000.00'
        format_paise_inr(-300000) -> '-₹3,000.00'
        format_paise_inr(12345678) -> '₹1,23,456.78'
        format_paise_inr(0) -> '₹0.00'
        format_paise_inr(-50000, include_paise=False) -> '-₹500'
    """
    ensure_int_paise(paise, "paise")
    sign = "-" if paise < 0 else ""
    abs_paise = -paise if paise < 0 else paise
    rupees_part = abs_paise // 100
    paise_part = abs_paise % 100
    grouped = _indian_group(str(rupees_part))
    if not include_paise:
        return f"{sign}₹{grouped}"
    return f"{sign}₹{grouped}.{paise_part:02d}"


def rupees_to_paise(val: Any) -> Optional[int]:
    """Convert a rupee representation to exact integer paise, or None if invalid.

    Accepts int, str (with optional ₹, commas, whitespace), or Decimal.
    Rejects booleans, NaN, Infinity, and values with > 2 decimal digits.
    """
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val * 100
    if isinstance(val, Decimal):
        dec = val
    elif isinstance(val, str):
        cleaned = (
            val.strip()
            .replace("₹", "")
            .replace("Rs.", "")
            .replace("Rs", "")
            .replace("INR", "")
            .replace(",", "")
            .strip()
        )
        if not cleaned:
            return None
        try:
            dec = Decimal(cleaned)
        except InvalidOperation:
            return None
    elif isinstance(val, float):
        # Convert via str to avoid binary representation artifacts
        try:
            dec = Decimal(str(val))
        except InvalidOperation:
            return None
    else:
        return None

    if not dec.is_finite():
        return None

    scaled = dec * Decimal(100)
    if scaled != scaled.to_integral_value():
        return None
    return int(scaled)
