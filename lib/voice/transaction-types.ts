/**
 * Shared Voice & Logbook Transaction Type Classification System.
 *
 * Uses existing `tags` array (`#tx:<txType>`, `#dir:<in|out|none>`) and keeps
 * `type` strictly in `['income', 'expense']` so deployed Firestore Security Rules
 * remain 100% compatible with zero schema migration.
 */

export type TransactionType =
  | 'sale'
  | 'expense'
  | 'supplier_payment'
  | 'supplier_advance'
  | 'money_lent'
  | 'loan_received'
  | 'repayment'
  | 'credit_sale'
  | 'unknown';

export type KnownTransactionType = Exclude<TransactionType, 'unknown'>;

export type CashDirection = 'in' | 'out' | 'none' | 'unknown';

export type LegacyEntryType = 'income' | 'expense';

export interface TransactionTypeMeta {
  legacyType: LegacyEntryType;
  defaultDirection: Exclude<CashDirection, 'unknown'>;
  defaultCategory: string;
  affectsPnL: boolean;
  affectsCash: boolean;
  label: string;
}

export const KNOWN_TRANSACTION_TYPES: readonly KnownTransactionType[] = [
  'sale',
  'expense',
  'supplier_payment',
  'supplier_advance',
  'money_lent',
  'loan_received',
  'repayment',
  'credit_sale',
] as const;

export const ALLOWED_TRANSACTION_TYPES: readonly TransactionType[] = [
  ...KNOWN_TRANSACTION_TYPES,
  'unknown',
] as const;

export const ALLOWED_CASH_DIRECTIONS: readonly CashDirection[] = [
  'in',
  'out',
  'none',
  'unknown',
] as const;

export const TRANSACTION_TYPE_MAP: Record<KnownTransactionType, TransactionTypeMeta> = {
  sale: {
    legacyType: 'income',
    defaultDirection: 'in',
    defaultCategory: 'Sales',
    affectsPnL: true,
    affectsCash: true,
    label: 'Sale',
  },
  expense: {
    legacyType: 'expense',
    defaultDirection: 'out',
    defaultCategory: 'Other',
    affectsPnL: true,
    affectsCash: true,
    label: 'Expense',
  },
  supplier_payment: {
    legacyType: 'expense',
    defaultDirection: 'out',
    defaultCategory: 'Supplier Payment',
    affectsPnL: true,
    affectsCash: true,
    label: 'Supplier Payment',
  },
  supplier_advance: {
    legacyType: 'expense',
    defaultDirection: 'out',
    defaultCategory: 'Supplier Advance',
    affectsPnL: false,
    affectsCash: true,
    label: 'Supplier Advance',
  },
  money_lent: {
    legacyType: 'expense',
    defaultDirection: 'out',
    defaultCategory: 'Money Lent',
    affectsPnL: false,
    affectsCash: true,
    label: 'Money Lent',
  },
  loan_received: {
    legacyType: 'income',
    defaultDirection: 'in',
    defaultCategory: 'Loan Received',
    affectsPnL: false,
    affectsCash: true,
    label: 'Loan Received',
  },
  repayment: {
    legacyType: 'expense',
    defaultDirection: 'out',
    defaultCategory: 'Debt Repayment',
    affectsPnL: false,
    affectsCash: true,
    label: 'Debt Repayment',
  },
  credit_sale: {
    legacyType: 'income',
    defaultDirection: 'none',
    defaultCategory: 'Credit Sale',
    affectsPnL: true,
    affectsCash: false,
    label: 'Credit Sale',
  },
};

export const NON_PNL_TX_TYPES = new Set<TransactionType>([
  'supplier_advance',
  'money_lent',
  'loan_received',
  'repayment',
]);

export function isValidTxType(value: unknown): value is TransactionType {
  return typeof value === 'string' && (ALLOWED_TRANSACTION_TYPES as readonly string[]).includes(value);
}

export function isKnownTxType(value: unknown): value is KnownTransactionType {
  return typeof value === 'string' && (KNOWN_TRANSACTION_TYPES as readonly string[]).includes(value);
}

export function isValidCashDirection(value: unknown): value is CashDirection {
  return typeof value === 'string' && (ALLOWED_CASH_DIRECTIONS as readonly string[]).includes(value);
}

export function sanitizeTxType(value: unknown): TransactionType {
  if (typeof value !== 'string') return 'unknown';
  const normalized = value.trim().toLowerCase();
  return isValidTxType(normalized) ? normalized : 'unknown';
}

export function sanitizeCashDirection(value: unknown): CashDirection {
  if (typeof value !== 'string') return 'unknown';
  const normalized = value.trim().toLowerCase();
  return isValidCashDirection(normalized) ? normalized : 'unknown';
}

/**
 * Returns the legacy Firestore `type` ('income' | 'expense') for a given txType.
 */
export function getLegacyTypeForTxType(
  txType: TransactionType,
  direction?: CashDirection,
  fallback: LegacyEntryType = 'expense'
): LegacyEntryType {
  if (isKnownTxType(txType)) {
    return TRANSACTION_TYPE_MAP[txType].legacyType;
  }
  if (direction === 'in') return 'income';
  if (direction === 'out') return 'expense';
  return fallback;
}

/**
 * Returns a clean `tags` array with `#tx:<txType>` and `#dir:<in|out|none>`
 * replacing any previous `#tx:` / `#dir:` tags while preserving all user tags.
 */
export function buildTxTags(
  txType: TransactionType,
  direction: CashDirection,
  existingTags?: string[]
): string[] {
  const preserved = (existingTags || []).filter(
    (tag) => typeof tag === 'string' && !tag.startsWith('#tx:') && !tag.startsWith('#dir:')
  );
  const next = [...preserved];
  if (isKnownTxType(txType)) {
    next.push(`#tx:${txType}`);
  }
  const effectiveDir =
    direction !== 'unknown'
      ? direction
      : isKnownTxType(txType)
      ? TRANSACTION_TYPE_MAP[txType].defaultDirection
      : 'unknown';
  if (effectiveDir === 'in' || effectiveDir === 'out' || effectiveDir === 'none') {
    next.push(`#dir:${effectiveDir}`);
  }
  return Array.from(new Set(next));
}

export interface ParsedTxTagInfo {
  txType: TransactionType | null;
  direction: CashDirection | null;
  affectsPnL: boolean;
  affectsCash: boolean;
}

/**
 * Parses `#tx:` and `#dir:` metadata tags from a logbook entry's `tags` array.
 * Entries WITHOUT `#tx:` or `#dir:` tags default to `{ affectsPnL: true, affectsCash: true }`
 * for 100% backward compatibility with existing untagged entries.
 */
export function parseTxTags(tags?: string[]): ParsedTxTagInfo {
  let txType: TransactionType | null = null;
  let direction: CashDirection | null = null;

  if (Array.isArray(tags)) {
    for (const raw of tags) {
      if (typeof raw !== 'string') continue;
      const tag = raw.trim().toLowerCase();
      if (tag.startsWith('#tx:')) {
        const candidate = tag.slice(4);
        if (isValidTxType(candidate)) {
          txType = candidate;
        }
      } else if (tag.startsWith('#dir:')) {
        const candidate = tag.slice(5);
        if (isValidCashDirection(candidate)) {
          direction = candidate;
        }
      }
    }
  }

  let affectsPnL = true;
  let affectsCash = true;

  if (txType && isKnownTxType(txType)) {
    const meta = TRANSACTION_TYPE_MAP[txType];
    affectsPnL = meta.affectsPnL;
    affectsCash = meta.affectsCash;
  }

  if (direction === 'none') {
    affectsCash = false;
  }

  return {
    txType,
    direction,
    affectsPnL,
    affectsCash,
  };
}

/**
 * True if the entry should be included in operating Profit & Loss calculations.
 */
export function entryAffectsPnL(entry: { tags?: string[] }): boolean {
  return parseTxTags(entry?.tags).affectsPnL;
}

/**
 * True if the entry should be included in Cash Flow calculations.
 */
export function entryAffectsCash(entry: { tags?: string[] }): boolean {
  return parseTxTags(entry?.tags).affectsCash;
}
