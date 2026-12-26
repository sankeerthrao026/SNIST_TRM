import datetime
import time
import uuid
from typing import List, Dict, Any, Optional, Tuple
from app.models.schemas import LogbookEntry, LogbookCreate, LogbookUpdate
from app.services.firestore_service import firestore_service

NON_PNL_TX_TYPES = {"supplier_advance", "money_lent", "loan_received", "repayment"}


def parse_tx_tags(tags: Optional[List[str]]) -> Dict[str, Any]:
    """
    Parse `#tx:<type>` and `#dir:<in|out|none>` metadata tags.
    Untagged entries default to affecting both P&L and cash flow (zero regressions).
    """
    tx_type: Optional[str] = None
    direction: Optional[str] = None
    if isinstance(tags, list):
        for raw in tags:
            if not isinstance(raw, str):
                continue
            tag = raw.strip().lower()
            if tag.startswith("#tx:"):
                tx_type = tag[4:]
            elif tag.startswith("#dir:"):
                direction = tag[5:]

    affects_pnl = tx_type not in NON_PNL_TX_TYPES if tx_type else True
    affects_cash = tx_type != "credit_sale" if tx_type else True
    if direction == "none":
        affects_cash = False

    return {
        "txType": tx_type,
        "direction": direction,
        "affectsPnL": affects_pnl,
        "affectsCash": affects_cash,
    }


def _entry_tags(entry: Any) -> Optional[List[str]]:
    if isinstance(entry, dict):
        return entry.get("tags")
    return getattr(entry, "tags", None)


def entry_affects_pnl(entry: Any) -> bool:
    return bool(parse_tx_tags(_entry_tags(entry))["affectsPnL"])


def entry_affects_cash(entry: Any) -> bool:
    return bool(parse_tx_tags(_entry_tags(entry))["affectsCash"])


def _relative_entry_date(days_ago: int) -> tuple[str, int]:
    dt = datetime.datetime.now() - datetime.timedelta(days=days_ago)
    return dt.strftime("%d %b %Y"), int(dt.timestamp() * 1000)


def build_initial_demo_entries() -> List[Dict[str, Any]]:
    def mk(entry_id: str, days_ago: int, amount: float, entry_type: str, category: str, note: str, tags: List[str]) -> Dict[str, Any]:
        date_str, ts_ms = _relative_entry_date(days_ago)
        return {
            "id": entry_id,
            "date": date_str,
            "amount": amount,
            "type": entry_type,
            "category": category,
            "note": note,
            "tags": tags,
            "timestamp": ts_ms,
        }

    return [
        # Current 30-day period (2 to 26 days ago): ₹45,700 income, ₹12,700 expenses (net ₹33,000)
        mk("demo-exp-6", 2, 2000.0, "expense", "Transport", "Transport and delivery expenses", ["#transport", "#delivery"]),
        mk("demo-inc-6", 4, 6000.0, "income", "Sales", "Retail morning milk delivery", ["#morning_batch", "#retail"]),
        mk("demo-exp-5", 6, 2000.0, "expense", "Equipment Maintenance", "Dairy equipment maintenance", ["#maintenance", "#equipment"]),
        mk("demo-inc-5", 9, 7500.0, "income", "Sales", "Bulk milk supply", ["#bulk_supply", "#dairy"]),
        mk("demo-exp-4", 11, 1200.0, "expense", "Rent & Power", "Electricity and water", ["#utilities", "#electricity"]),
        mk("demo-inc-4", 14, 8700.0, "income", "Cooperative Payout", "Weekly cooperative milk payment", ["#cooperative", "#weekly_payout"]),
        mk("demo-exp-3", 16, 2800.0, "expense", "Feed / Supplies", "Fodder purchase", ["#fodder", "#green_feed"]),
        mk("demo-inc-3", 19, 9800.0, "income", "Cooperative Payout", "Cooperative bulk milk supply", ["#bulk_deal", "#cooperative"]),
        mk("demo-exp-2", 21, 1500.0, "expense", "Healthcare / Veterinary", "Veterinary visit and medicines", ["#veterinary", "#healthcare"]),
        mk("demo-inc-2", 23, 5200.0, "income", "Sales", "Local milk sales", ["#retail", "#local_sales"]),
        mk("demo-exp-1", 25, 3200.0, "expense", "Feed / Supplies", "Cattle feed and mineral mix", ["#feed", "#supplies"]),
        mk("demo-inc-1", 26, 8500.0, "income", "Cooperative Payout", "Weekly cooperative milk payment", ["#cooperative", "#milk_supply"]),
        # Previous 30-day period (32 to 56 days ago): ₹42,000 income, ₹12,000 expenses (net ₹30,000)
        mk("demo-prev-exp-4", 32, 2500.0, "expense", "Transport", "Previous cycle milk transport & chilling", ["#transport", "#chilling"]),
        mk("demo-prev-inc-4", 35, 11000.0, "income", "Cooperative Payout", "Previous cycle cooperative milk settlement", ["#cooperative", "#settlement"]),
        mk("demo-prev-exp-3", 39, 3500.0, "expense", "Feed / Supplies", "Previous cycle dry fodder & mineral supplement", ["#fodder", "#feed"]),
        mk("demo-prev-inc-3", 42, 10500.0, "income", "Sales", "Previous cycle bulk dairy & sweet shop supply", ["#bulk_supply", "#dairy"]),
        mk("demo-prev-exp-2", 46, 2200.0, "expense", "Healthcare / Veterinary", "Previous cycle routine cattle checkup & tonic", ["#veterinary", "#healthcare"]),
        mk("demo-prev-inc-2", 49, 10500.0, "income", "Cooperative Payout", "Previous cycle cooperative milk payout", ["#cooperative", "#weekly_payout"]),
        mk("demo-prev-exp-1", 53, 3800.0, "expense", "Feed / Supplies", "Previous cycle cattle feed stock", ["#feed", "#supplies"]),
        mk("demo-prev-inc-1", 56, 10000.0, "income", "Sales", "Previous cycle local retail milk route", ["#retail", "#local_sales"]),
    ]


INITIAL_DEMO_ENTRIES = build_initial_demo_entries()


class LogbookService:
    def get_entries(self, user_id: str) -> List[LogbookEntry]:
        raw_entries = firestore_service.get_user_logbook(user_id)
        is_anita_demo = "anita" in user_id.lower() or user_id == "demo-user"
        if is_anita_demo:
            now_ms = int(time.time() * 1000)
            thirty_days_ago_ms = now_ms - 30 * 24 * 3600 * 1000
            has_recent = bool(raw_entries) and any(
                thirty_days_ago_ms <= int(e.get("timestamp", 0) or 0) <= now_ms + 24 * 3600 * 1000
                for e in raw_entries
            )
            if not raw_entries or not has_recent:
                # Seed/refresh default demo entries for Anita Sharma evaluation persona
                fresh_entries = build_initial_demo_entries()
                for item in fresh_entries:
                    firestore_service.save_user_logbook_entry(user_id, item)
                raw_entries = fresh_entries

        return [LogbookEntry(**e) for e in raw_entries]

    def add_entry(self, user_id: str, entry_data: LogbookCreate) -> LogbookEntry:
        new_id = f"entry-{int(time.time())}-{str(uuid.uuid4())[:6]}"
        entry_dict = {
            "id": new_id,
            "date": entry_data.date,
            "amount": float(entry_data.amount),
            "type": entry_data.type,
            "category": entry_data.category,
            "note": entry_data.note,
            "tags": entry_data.tags or [],
            "timestamp": int(time.time() * 1000),
        }
        saved = firestore_service.save_user_logbook_entry(user_id, entry_dict)
        return LogbookEntry(**saved)

    def update_entry(self, user_id: str, entry_id: str, updates: LogbookUpdate) -> LogbookEntry:
        existing = self.get_entries(user_id)
        target = None
        for e in existing:
            if e.id == entry_id:
                target = e
                break

        if target:
            target_dict = target.model_dump()
            for k, v in updates.model_dump(exclude_unset=True).items():
                if v is not None:
                    target_dict[k] = v
        else:
            target_dict = {
                "id": entry_id,
                "date": updates.date or "2026-09-20",
                "amount": float(updates.amount or 1000.0),
                "type": updates.type or "income",
                "category": updates.category or "Sales",
                "note": updates.note or "",
                "tags": updates.tags or [],
                "timestamp": int(time.time() * 1000),
            }

        saved = firestore_service.save_user_logbook_entry(user_id, target_dict)
        return LogbookEntry(**saved)

    def delete_entry(self, user_id: str, entry_id: str):
        firestore_service.delete_user_logbook_entry(user_id, entry_id)

    def calculate_aggregates(self, entries: List[LogbookEntry]) -> Dict[str, Any]:
        total_income = sum(e.amount for e in entries if e.type == "income" and entry_affects_pnl(e))
        total_expenses = sum(e.amount for e in entries if e.type == "expense" and entry_affects_pnl(e))
        net_cash_flow = (
            sum(e.amount for e in entries if e.type == "income" and entry_affects_cash(e))
            - sum(e.amount for e in entries if e.type == "expense" and entry_affects_cash(e))
        )
        expense_ratio = (total_expenses / total_income) if total_income > 0 else 0.0

        return {
            "totalIncome": total_income,
            "totalExpenses": total_expenses,
            "netCashFlow": net_cash_flow,
            "expenseRatio": round(expense_ratio, 3),
        }

    def _resolve_entry_timestamp_ms(self, entry: LogbookEntry) -> int:
        ts = getattr(entry, "timestamp", 0) or 0
        if isinstance(ts, (int, float)) and ts > 0:
            return int(ts)
        date_str = (getattr(entry, "date", "") or "").strip()
        for fmt in ("%d %b %Y", "%Y-%m-%d"):
            try:
                dt = datetime.datetime.strptime(date_str, fmt)
                return int(dt.timestamp() * 1000)
            except ValueError:
                continue
        return 0

    def calculate_period_net_cash_flows(
        self, entries: List[LogbookEntry], now_ms: Optional[int] = None
    ) -> Tuple[float, Optional[float]]:
        """
        Compute current 30-day (days 0–30 ago) and previous 30-day (days 31–60 ago)
        net cash flows. Returns None for previous period when there is no history.
        """
        day_ms = 24 * 3600 * 1000
        ref_ms = now_ms if now_ms is not None else int(time.time() * 1000)
        thirty_days_ago_ms = ref_ms - 30 * day_ms
        sixty_days_ago_ms = ref_ms - 60 * day_ms
        upper_bound_ms = ref_ms + day_ms

        curr_inc = 0.0
        curr_exp = 0.0
        prev_inc = 0.0
        prev_exp = 0.0
        prev_count = 0

        for e in entries:
            ts = self._resolve_entry_timestamp_ms(e)
            if ts <= 0:
                continue
            if not entry_affects_cash(e):
                continue
            if thirty_days_ago_ms <= ts <= upper_bound_ms:
                if e.type == "income":
                    curr_inc += e.amount
                elif e.type == "expense":
                    curr_exp += e.amount
            elif sixty_days_ago_ms <= ts < thirty_days_ago_ms:
                prev_count += 1
                if e.type == "income":
                    prev_inc += e.amount
                elif e.type == "expense":
                    prev_exp += e.amount

        current_period_net = curr_inc - curr_exp
        previous_period_net = (prev_inc - prev_exp) if prev_count > 0 else None
        return current_period_net, previous_period_net

logbook_service = LogbookService()
