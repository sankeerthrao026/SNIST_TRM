import assert from 'node:assert/strict';
import {
  formatDisplayDateToIso,
  formatIsoToDisplayDate,
  getTodayDisplayDate,
  getTodayIso,
  isSameDay,
} from '../lib/utils/date';

/**
 * Mirrors MoneyTrailScreen's local calendar date formatter (toIsoDate).
 */
function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function inRange(isoDate: string, startIso: string, endIso: string): boolean {
  if (!startIso && !endIso) return true;
  if (startIso && isoDate < startIso) return false;
  if (endIso && isoDate > endIso) return false;
  return true;
}

// 01:48 AM IST on 2026-12-27 is 20:18 UTC on 2026-12-26.
const IST_MIDNIGHT_WINDOW_UTC = '2026-12-26T20:18:00Z';
const istEntryDisplayDate = '27 Dec 2026';
const istEntryIsoDate = formatDisplayDateToIso(istEntryDisplayDate);

assert.equal(istEntryIsoDate, '2026-12-27');
assert.equal(formatIsoToDisplayDate('2026-12-27'), '27 Dec 2026');
assert.equal(new Date(IST_MIDNIGHT_WINDOW_UTC).toISOString().slice(0, 10), '2026-12-26');

// Simulate a Date whose local calendar getters reflect Asia/Kolkata (+05:30)
// regardless of the host machine's timezone.
const utcMs = Date.parse(IST_MIDNIGHT_WINDOW_UTC);
const istOffsetMs = 5.5 * 60 * 60 * 1000;
const RealDate = globalThis.Date;

class FakeIstDate extends RealDate {
  constructor(value?: string | number | Date) {
    super(value === undefined ? utcMs : value);
  }
  private istView(): Date {
    return new RealDate(super.getTime() + istOffsetMs);
  }
  override getFullYear(): number {
    return this.istView().getUTCFullYear();
  }
  override getMonth(): number {
    return this.istView().getUTCMonth();
  }
  override getDate(): number {
    return this.istView().getUTCDate();
  }
}

globalThis.Date = FakeIstDate as unknown as DateConstructor;

try {
  // getTodayIso() / getTodayDisplayDate() use local calendar date -> 2026-12-27
  const todayIso = getTodayIso();
  assert.equal(todayIso, '2026-12-27', 'Local IST date at 01:48 AM IST must be 2026-12-27');
  assert.equal(getTodayDisplayDate(), '27 Dec 2026');
  assert.equal(isSameDay(istEntryDisplayDate, todayIso), true);

  // MoneyTrailScreen preset bounds using local calendar date
  const now = new Date();
  const endIso = toLocalIsoDate(now);
  const start7d = toLocalIsoDate(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  const start30d = toLocalIsoDate(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

  assert.equal(endIso, '2026-12-27');
  assert.equal(start7d, '2026-12-21');
  assert.equal(start30d, '2026-11-28');
  assert.equal(inRange(istEntryIsoDate, '', ''), true, 'default "all" range must include 2026-12-27');
  assert.equal(inRange(istEntryIsoDate, endIso, endIso), true, '"today" local range must include 2026-12-27');
  assert.equal(inRange(istEntryIsoDate, start7d, endIso), true, '"7d" local range must include 2026-12-27');
  assert.equal(inRange(istEntryIsoDate, start30d, endIso), true, '"30d" local range must include 2026-12-27');

  // Contrast: a naive UTC end bound (toISOString().slice(0, 10)) excludes the IST entry.
  const naiveUtcEnd = new Date().toISOString().slice(0, 10);
  assert.equal(naiveUtcEnd, '2026-12-26');
  assert.equal(
    inRange(istEntryIsoDate, '2026-12-20', naiveUtcEnd),
    false,
    'naive UTC end bound (2026-12-26) incorrectly excludes 2026-12-27'
  );
} finally {
  globalThis.Date = RealDate;
}

console.log(
  'PASS: money_trail_ist_date.test.ts — local calendar date keeps 01:48 AM IST (27 Dec 2026) inside all/today/7d/30d bounds.'
);
