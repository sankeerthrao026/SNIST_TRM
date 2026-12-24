import { firestoreInstance, isFirebaseConfigured } from './config';
import { collection, addDoc, getDocs, deleteDoc, updateDoc, doc, query, orderBy, setDoc } from 'firebase/firestore';
import { formatDisplayDateToIso } from '@/lib/utils/date';
import {
  enqueueOfflineOperation,
  mergeLogbookWithPendingQueue,
  mergeKhataWithPendingQueue,
  type OfflineQueueItem,
} from '@/lib/offline/sync-queue';

function isClientOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function readCachedArray<T>(key: string): T[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RELATIVE_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatRelativeEntryDate(daysAgo: number): { date: string; timestamp: number } {
  const d = new Date(Date.now() - daysAgo * DAY_MS);
  const day = String(d.getDate()).padStart(2, '0');
  const month = RELATIVE_MONTH_NAMES[d.getMonth()];
  const year = d.getFullYear();
  return {
    date: `${day} ${month} ${year}`,
    timestamp: d.getTime(),
  };
}

function getEntryTimestampMs(entry: any): number {
  if (typeof entry?.timestamp === 'number' && !isNaN(entry.timestamp) && entry.timestamp > 0) {
    return entry.timestamp;
  }
  if (typeof entry?.date === 'string' && entry.date.trim()) {
    const parsed = new Date(formatDisplayDateToIso(entry.date)).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

export interface LogbookEntry {
  id: string;
  date: string;
  amount: number;
  type: 'income' | 'expense';
  category: string;
  note: string;
  timestamp: number;
  tags?: string[];
}

export interface KhataPayment {
  id: string;
  amount: number;
  date: string;
  note?: string;
  timestamp: number;
}

export interface KhataEntry {
  id: string;
  partyName: string;
  partyPhone?: string;
  type: 'customer_credit' | 'supplier_credit';
  amount: number;
  paidAmount: number;
  dateGiven: string;
  dueDate?: string;
  status: 'unpaid' | 'partially_paid' | 'settled';
  notes?: string;
  payments?: KhataPayment[];
  timestamp: number;
}

export function buildInitialKhataEntries(): KhataEntry[] {
  const d = (daysAgo: number) => formatRelativeEntryDate(daysAgo);
  const due = (daysAgoGiven: number, termDays: number) => formatRelativeEntryDate(daysAgoGiven - termDays).date;
  return [
    {
      id: 'khata-anita-c1',
      partyName: 'Warangal Milk Cooperative Society',
      partyPhone: '9848011220',
      type: 'customer_credit',
      amount: 8500,
      paidAmount: 0,
      dateGiven: d(26).date,
      dueDate: due(26, 8),
      status: 'unpaid',
      notes: 'Weekly cooperative milk payment',
      payments: [],
      timestamp: d(26).timestamp,
    },
    {
      id: 'khata-anita-c2',
      partyName: 'Local Village Milk Customers (K. Rao)',
      partyPhone: '9848011221',
      type: 'customer_credit',
      amount: 5200,
      paidAmount: 0,
      dateGiven: d(23).date,
      dueDate: due(23, 9),
      status: 'unpaid',
      notes: 'Local milk sales',
      payments: [],
      timestamp: d(23).timestamp,
    },
    {
      id: 'khata-anita-c3',
      partyName: 'Warangal Milk Cooperative Bulk Center',
      partyPhone: '9848011222',
      type: 'customer_credit',
      amount: 9800,
      paidAmount: 0,
      dateGiven: d(19).date,
      dueDate: due(19, 10),
      status: 'unpaid',
      notes: 'Cooperative bulk milk supply',
      payments: [],
      timestamp: d(19).timestamp,
    },
    {
      id: 'khata-anita-c4',
      partyName: 'Warangal Milk Cooperative Society',
      partyPhone: '9848011220',
      type: 'customer_credit',
      amount: 8700,
      paidAmount: 0,
      dateGiven: d(14).date,
      dueDate: due(14, 10),
      status: 'unpaid',
      notes: 'Weekly cooperative milk payment',
      payments: [],
      timestamp: d(14).timestamp,
    },
    {
      id: 'khata-anita-c5',
      partyName: 'Sri Laxmi Sweets & Dairy Outlet',
      partyPhone: '9848011223',
      type: 'customer_credit',
      amount: 7500,
      paidAmount: 0,
      dateGiven: d(9).date,
      dueDate: due(9, 10),
      status: 'unpaid',
      notes: 'Bulk milk supply',
      payments: [],
      timestamp: d(9).timestamp,
    },
    {
      id: 'khata-anita-c6',
      partyName: 'Morning Residential Delivery Route',
      partyPhone: '9848011224',
      type: 'customer_credit',
      amount: 6000,
      paidAmount: 0,
      dateGiven: d(4).date,
      dueDate: due(4, 8),
      status: 'unpaid',
      notes: 'Retail milk delivery',
      payments: [],
      timestamp: d(4).timestamp,
    },
    {
      id: 'khata-anita-d1',
      partyName: 'Balaji Agro Cattle Feed Depot',
      partyPhone: '9848022331',
      type: 'supplier_credit',
      amount: 3200,
      paidAmount: 0,
      dateGiven: d(25).date,
      dueDate: due(25, 12),
      status: 'unpaid',
      notes: 'Cattle feed and mineral mix',
      payments: [],
      timestamp: d(25).timestamp,
    },
    {
      id: 'khata-anita-d2',
      partyName: 'Dr. Reddy Veterinary Clinic',
      partyPhone: '9848022332',
      type: 'supplier_credit',
      amount: 1500,
      paidAmount: 0,
      dateGiven: d(21).date,
      dueDate: due(21, 10),
      status: 'unpaid',
      notes: 'Veterinary visit and medicines',
      payments: [],
      timestamp: d(21).timestamp,
    },
    {
      id: 'khata-anita-d3',
      partyName: 'Kishan Green Fodder Depot',
      partyPhone: '9848022333',
      type: 'supplier_credit',
      amount: 2800,
      paidAmount: 0,
      dateGiven: d(16).date,
      dueDate: due(16, 10),
      status: 'unpaid',
      notes: 'Fodder purchase',
      payments: [],
      timestamp: d(16).timestamp,
    },
    {
      id: 'khata-anita-d4',
      partyName: 'TSSPDCL Rural Electricity & Water Supply',
      partyPhone: '9848022334',
      type: 'supplier_credit',
      amount: 1200,
      paidAmount: 0,
      dateGiven: d(11).date,
      dueDate: due(11, 10),
      status: 'unpaid',
      notes: 'Electricity and water',
      payments: [],
      timestamp: d(11).timestamp,
    },
    {
      id: 'khata-anita-d5',
      partyName: 'Venkata Dairy Equipment Services',
      partyPhone: '9848022335',
      type: 'supplier_credit',
      amount: 2000,
      paidAmount: 0,
      dateGiven: d(6).date,
      dueDate: due(6, 10),
      status: 'unpaid',
      notes: 'Dairy equipment maintenance',
      payments: [],
      timestamp: d(6).timestamp,
    },
    {
      id: 'khata-anita-d6',
      partyName: 'Sri Sai Milk Transport Logistics',
      partyPhone: '9848022336',
      type: 'supplier_credit',
      amount: 2000,
      paidAmount: 0,
      dateGiven: d(2).date,
      dueDate: due(2, 10),
      status: 'unpaid',
      notes: 'Transport and delivery expenses',
      payments: [],
      timestamp: d(2).timestamp,
    },
  ];
}

export const INITIAL_KHATA_ENTRIES: KhataEntry[] = buildInitialKhataEntries();

export function buildInitialDemoEntries(): LogbookEntry[] {
  const d = (daysAgo: number) => formatRelativeEntryDate(daysAgo);
  return [
    // Current 30-day period (2 to 26 days ago): ₹45,700 income, ₹12,700 expenses (net ₹33,000)
    {
      id: 'demo-exp-6',
      ...d(2),
      amount: 2000,
      type: 'expense',
      category: 'Transport',
      note: 'Transport and delivery expenses',
      tags: ['#transport', '#delivery'],
    },
    {
      id: 'demo-inc-6',
      ...d(4),
      amount: 6000,
      type: 'income',
      category: 'Sales',
      note: 'Retail morning milk delivery',
      tags: ['#morning_batch', '#retail'],
    },
    {
      id: 'demo-exp-5',
      ...d(6),
      amount: 2000,
      type: 'expense',
      category: 'Equipment Maintenance',
      note: 'Dairy equipment maintenance',
      tags: ['#maintenance', '#equipment'],
    },
    {
      id: 'demo-inc-5',
      ...d(9),
      amount: 7500,
      type: 'income',
      category: 'Sales',
      note: 'Bulk milk supply',
      tags: ['#bulk_supply', '#dairy'],
    },
    {
      id: 'demo-exp-4',
      ...d(11),
      amount: 1200,
      type: 'expense',
      category: 'Rent & Power',
      note: 'Electricity and water',
      tags: ['#utilities', '#electricity'],
    },
    {
      id: 'demo-inc-4',
      ...d(14),
      amount: 8700,
      type: 'income',
      category: 'Cooperative Payout',
      note: 'Weekly cooperative milk payment',
      tags: ['#cooperative', '#weekly_payout'],
    },
    {
      id: 'demo-exp-3',
      ...d(16),
      amount: 2800,
      type: 'expense',
      category: 'Feed / Supplies',
      note: 'Fodder purchase',
      tags: ['#fodder', '#green_feed'],
    },
    {
      id: 'demo-inc-3',
      ...d(19),
      amount: 9800,
      type: 'income',
      category: 'Cooperative Payout',
      note: 'Cooperative bulk milk supply',
      tags: ['#bulk_deal', '#cooperative'],
    },
    {
      id: 'demo-exp-2',
      ...d(21),
      amount: 1500,
      type: 'expense',
      category: 'Healthcare / Veterinary',
      note: 'Veterinary visit and medicines',
      tags: ['#veterinary', '#healthcare'],
    },
    {
      id: 'demo-inc-2',
      ...d(23),
      amount: 5200,
      type: 'income',
      category: 'Sales',
      note: 'Local milk sales',
      tags: ['#retail', '#local_sales'],
    },
    {
      id: 'demo-exp-1',
      ...d(25),
      amount: 3200,
      type: 'expense',
      category: 'Feed / Supplies',
      note: 'Cattle feed and mineral mix',
      tags: ['#feed', '#supplies'],
    },
    {
      id: 'demo-inc-1',
      ...d(26),
      amount: 8500,
      type: 'income',
      category: 'Cooperative Payout',
      note: 'Weekly cooperative milk payment',
      tags: ['#cooperative', '#milk_supply'],
    },
    // Previous 30-day period (32 to 56 days ago): ₹42,000 income, ₹12,000 expenses (net ₹30,000)
    {
      id: 'demo-prev-exp-4',
      ...d(32),
      amount: 2500,
      type: 'expense',
      category: 'Transport',
      note: 'Previous cycle milk transport & chilling',
      tags: ['#transport', '#chilling'],
    },
    {
      id: 'demo-prev-inc-4',
      ...d(35),
      amount: 11000,
      type: 'income',
      category: 'Cooperative Payout',
      note: 'Previous cycle cooperative milk settlement',
      tags: ['#cooperative', '#settlement'],
    },
    {
      id: 'demo-prev-exp-3',
      ...d(39),
      amount: 3500,
      type: 'expense',
      category: 'Feed / Supplies',
      note: 'Previous cycle dry fodder & mineral supplement',
      tags: ['#fodder', '#feed'],
    },
    {
      id: 'demo-prev-inc-3',
      ...d(42),
      amount: 10500,
      type: 'income',
      category: 'Sales',
      note: 'Previous cycle bulk dairy & sweet shop supply',
      tags: ['#bulk_supply', '#dairy'],
    },
    {
      id: 'demo-prev-exp-2',
      ...d(46),
      amount: 2200,
      type: 'expense',
      category: 'Healthcare / Veterinary',
      note: 'Previous cycle routine cattle checkup & tonic',
      tags: ['#veterinary', '#healthcare'],
    },
    {
      id: 'demo-prev-inc-2',
      ...d(49),
      amount: 10500,
      type: 'income',
      category: 'Cooperative Payout',
      note: 'Previous cycle cooperative milk payout',
      tags: ['#cooperative', '#weekly_payout'],
    },
    {
      id: 'demo-prev-exp-1',
      ...d(53),
      amount: 3800,
      type: 'expense',
      category: 'Feed / Supplies',
      note: 'Previous cycle cattle feed stock',
      tags: ['#feed', '#supplies'],
    },
    {
      id: 'demo-prev-inc-1',
      ...d(56),
      amount: 10000,
      type: 'income',
      category: 'Sales',
      note: 'Previous cycle local retail milk route',
      tags: ['#retail', '#local_sales'],
    },
  ];
}

export const INITIAL_DEMO_ENTRIES: LogbookEntry[] = buildInitialDemoEntries();

export function buildInitialKiranaEntries(): LogbookEntry[] {
  const d = (daysAgo: number) => formatRelativeEntryDate(daysAgo);
  return [
    {
      id: 'kirana-1',
      ...d(1),
      amount: 14200,
      type: 'income',
      category: 'Sales',
      note: 'Daily counter retail sales & groceries',
    },
    {
      id: 'kirana-2',
      ...d(2),
      amount: 8500,
      type: 'expense',
      category: 'Inventory',
      note: 'Wholesale grains, pulses & edible oil restock',
    },
    {
      id: 'kirana-3',
      ...d(4),
      amount: 9800,
      type: 'income',
      category: 'Sales',
      note: 'UPI QR settlements & festival snack packages',
    },
    {
      id: 'kirana-4',
      ...d(7),
      amount: 1200,
      type: 'expense',
      category: 'Utilities',
      note: 'Shop electricity bill & refrigerator maintenance',
    },
    {
      id: 'kirana-5',
      ...d(11),
      amount: 16500,
      type: 'income',
      category: 'Sales',
      note: 'Weekly mandi bulk supply to village tiffin centers',
    },
    {
      id: 'kirana-prev-1',
      ...d(35),
      amount: 18500,
      type: 'income',
      category: 'Sales',
      note: 'Previous cycle retail & festival grocery sales',
    },
    {
      id: 'kirana-prev-2',
      ...d(42),
      amount: 9500,
      type: 'expense',
      category: 'Inventory',
      note: 'Previous cycle wholesale staples restock',
    },
  ];
}

export const INITIAL_KIRANA_ENTRIES: LogbookEntry[] = buildInitialKiranaEntries();

export function buildInitialWeavingEntries(): LogbookEntry[] {
  const d = (daysAgo: number) => formatRelativeEntryDate(daysAgo);
  return [
    {
      id: 'weaving-1',
      ...d(1),
      amount: 22000,
      type: 'income',
      category: 'Sales',
      note: 'Handloom Pochampally silk sarees delivered to weavers cooperative',
    },
    {
      id: 'weaving-2',
      ...d(3),
      amount: 7800,
      type: 'expense',
      category: 'Raw Materials',
      note: 'Mulberry raw silk yarn & natural dyes purchase',
    },
    {
      id: 'weaving-3',
      ...d(5),
      amount: 15500,
      type: 'income',
      category: 'Sales',
      note: 'Custom bridal border saree delivery to local boutique',
    },
    {
      id: 'weaving-4',
      ...d(9),
      amount: 1400,
      type: 'expense',
      category: 'Equipment',
      note: 'Pit loom shuttle replacement & reed tuning',
    },
    {
      id: 'weaving-prev-1',
      ...d(36),
      amount: 24000,
      type: 'income',
      category: 'Sales',
      note: 'Previous cycle cooperative silk saree batch delivery',
    },
    {
      id: 'weaving-prev-2',
      ...d(44),
      amount: 8200,
      type: 'expense',
      category: 'Raw Materials',
      note: 'Previous cycle raw silk yarn & zari procurement',
    },
  ];
}

export const INITIAL_WEAVING_ENTRIES: LogbookEntry[] = buildInitialWeavingEntries();

const getStorageKey = (userId: string) => `ruralcred_logbook_${userId}`;

export async function fetchLogbookEntries(userId: string): Promise<LogbookEntry[]> {
  if (!userId) return [];

  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';
  const lowerId = userId.toLowerCase();

  // If Firestore configured and online, attempt to fetch from user's isolated subcollection (real users only)
  if (!isClientOffline() && isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      const colRef = collection(firestoreInstance, `users/${userId}/logbook`);
      const q = query(colRef, orderBy('timestamp', 'desc'));
      const snapshot = await getDocs(q);
      const remote = snapshot.empty
        ? []
        : snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as LogbookEntry));
      const merged = mergeLogbookWithPendingQueue(userId, remote);
      if (typeof window !== 'undefined') {
        localStorage.setItem(getStorageKey(userId), JSON.stringify(merged));
      }
      return merged;
    } catch (e) {
      console.warn('Firestore fetch failed, using local storage cache:', e);
    }
  }

  // Fallback to isolated user localStorage
  if (typeof window !== 'undefined') {
    const key = getStorageKey(userId);
    const cached = localStorage.getItem(key);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          if (!isDemoUser) {
            return mergeLogbookWithPendingQueue(userId, parsed);
          }
          const nowMs = Date.now();
          const thirtyDaysAgoMs = nowMs - 30 * DAY_MS;
          const hasRecentEntry = parsed.some((entry) => {
            const t = getEntryTimestampMs(entry);
            return t >= thirtyDaysAgoMs && t <= nowMs + DAY_MS;
          });
          if (hasRecentEntry) {
            return mergeLogbookWithPendingQueue(userId, parsed);
          }
          // Stale demo cache (e.g., hardcoded old dates): fall through to refresh with relative dates
        }
      } catch (e) {}
    }

    // Real users start with an empty logbook (plus any pending offline additions)
    if (!isDemoUser) {
      return mergeLogbookWithPendingQueue(userId, []);
    }
    
    // Seed appropriate demo entries only for demo personas
    if (lowerId.includes('kirana') || lowerId.includes('ramesh')) {
      const fresh = buildInitialKiranaEntries();
      localStorage.setItem(key, JSON.stringify(fresh));
      return fresh;
    }
    if (lowerId.includes('weaving') || lowerId.includes('lakshmi') || lowerId.includes('handloom')) {
      const fresh = buildInitialWeavingEntries();
      localStorage.setItem(key, JSON.stringify(fresh));
      return fresh;
    }
    // Default demo entries for anita
    const fresh = buildInitialDemoEntries();
    localStorage.setItem(key, JSON.stringify(fresh));
    return fresh;
  }

  if (!isDemoUser) return [];
  if (lowerId.includes('kirana') || lowerId.includes('ramesh')) {
    return buildInitialKiranaEntries();
  }
  if (lowerId.includes('weaving') || lowerId.includes('lakshmi')) {
    return buildInitialWeavingEntries();
  }
  return buildInitialDemoEntries();
}

export async function addLogbookEntry(
  entry: Omit<LogbookEntry, 'id'>,
  userId: string
): Promise<LogbookEntry> {
  const newEntry: LogbookEntry = {
    ...entry,
    id: `entry-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
  };

  if (!userId) return newEntry;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  if (isClientOffline()) {
    enqueueOfflineOperation(userId, {
      kind: 'logbook_add',
      entityId: newEntry.id,
      payload: newEntry,
    });
  } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      const colRef = collection(firestoreInstance, `users/${userId}/logbook`);
      const docRef = await addDoc(colRef, { ...entry });
      newEntry.id = docRef.id;
    } catch (e) {
      console.warn('Firestore write failed, preserving to local storage & offline queue:', e);
      enqueueOfflineOperation(userId, {
        kind: 'logbook_add',
        entityId: newEntry.id,
        payload: newEntry,
      });
    }
  }

  if (typeof window !== 'undefined') {
    const key = getStorageKey(userId);
    const current = readCachedArray<LogbookEntry>(key) ?? (await fetchLogbookEntries(userId));
    const updated = [newEntry, ...current.filter((e) => e.id !== newEntry.id)];
    localStorage.setItem(key, JSON.stringify(updated));
  }

  return newEntry;
}

export async function deleteLogbookEntry(id: string, userId: string): Promise<void> {
  if (!userId) return;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  if (isClientOffline()) {
    enqueueOfflineOperation(userId, {
      kind: 'logbook_delete',
      entityId: id,
      payload: { id },
    });
  } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      await deleteDoc(doc(firestoreInstance, `users/${userId}/logbook`, id));
    } catch (e) {
      console.warn('Firestore delete failed, queuing offline delete:', e);
      enqueueOfflineOperation(userId, {
        kind: 'logbook_delete',
        entityId: id,
        payload: { id },
      });
    }
  }

  if (typeof window !== 'undefined') {
    const key = getStorageKey(userId);
    const current = readCachedArray<LogbookEntry>(key) ?? (await fetchLogbookEntries(userId));
    const updated = current.filter((e) => e.id !== id);
    localStorage.setItem(key, JSON.stringify(updated));
  }
}

export async function updateLogbookEntry(entry: LogbookEntry, userId: string): Promise<LogbookEntry> {
  if (!userId) return entry;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  if (isClientOffline()) {
    enqueueOfflineOperation(userId, {
      kind: 'logbook_update',
      entityId: entry.id,
      payload: entry,
    });
  } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      const { id, ...fields } = entry;
      await updateDoc(doc(firestoreInstance, `users/${userId}/logbook`, id), fields);
    } catch (e) {
      console.warn('Firestore update failed, preserving to local storage & offline queue:', e);
      enqueueOfflineOperation(userId, {
        kind: 'logbook_update',
        entityId: entry.id,
        payload: entry,
      });
    }
  }

  if (typeof window !== 'undefined') {
    const key = getStorageKey(userId);
    const current = readCachedArray<LogbookEntry>(key) ?? (await fetchLogbookEntries(userId));
    const updated = current.map((e) => (e.id === entry.id ? entry : e));
    localStorage.setItem(key, JSON.stringify(updated));
  }

  return entry;
}

// ----------------- Khata / Udhaar Storage Helpers -----------------
function getKhataStorageKey(userId: string) {
  return `ruralcred_khata_${userId || 'demo-user'}`;
}

export async function fetchKhataEntries(userId: string): Promise<KhataEntry[]> {
  if (!userId) return [];

  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  // If Firestore configured and online, attempt to fetch from user's isolated khata subcollection (real users only)
  if (!isClientOffline() && isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      const colRef = collection(firestoreInstance, `users/${userId}/khata`);
      const q = query(colRef, orderBy('timestamp', 'desc'));
      const snapshot = await getDocs(q);
      const remoteEntries = snapshot.empty
        ? []
        : snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as KhataEntry));
      const merged = mergeKhataWithPendingQueue(userId, remoteEntries);
      if (typeof window !== 'undefined') {
        const key = getKhataStorageKey(userId);
        localStorage.setItem(key, JSON.stringify(merged));
      }
      return merged;
    } catch (e) {
      console.warn('Firestore khata fetch failed, using local storage cache:', e);
    }
  }

  if (typeof window === 'undefined') return isDemoUser ? INITIAL_KHATA_ENTRIES : [];

  const key = getKhataStorageKey(userId);
  const stored = localStorage.getItem(key);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return mergeKhataWithPendingQueue(userId, parsed);
      }
    } catch (e) {
      console.warn('Failed to parse local khata:', e);
    }
  }

  if (!isDemoUser) return mergeKhataWithPendingQueue(userId, []);

  localStorage.setItem(key, JSON.stringify(INITIAL_KHATA_ENTRIES));
  return INITIAL_KHATA_ENTRIES;
}


export async function saveKhataEntry(
  entry: Omit<KhataEntry, 'id' | 'paidAmount' | 'status' | 'payments' | 'timestamp'>,
  userId: string
): Promise<KhataEntry> {
  const newKhata: KhataEntry = {
    ...entry,
    id: `khata-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    paidAmount: 0,
    status: 'unpaid',
    payments: [],
    timestamp: Date.now(),
  };

  if (!userId) return newKhata;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  if (isClientOffline()) {
    enqueueOfflineOperation(userId, {
      kind: 'khata_add',
      entityId: newKhata.id,
      payload: newKhata,
    });
  } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      const docRef = doc(firestoreInstance, `users/${userId}/khata`, newKhata.id);
      await setDoc(docRef, newKhata);
    } catch (e) {
      console.warn('Firestore khata write failed, preserving to local storage & offline queue:', e);
      enqueueOfflineOperation(userId, {
        kind: 'khata_add',
        entityId: newKhata.id,
        payload: newKhata,
      });
    }
  }

  if (typeof window !== 'undefined') {
    const key = getKhataStorageKey(userId);
    const current = readCachedArray<KhataEntry>(key) ?? (await fetchKhataEntries(userId));
    const updated = [newKhata, ...current.filter((k) => k.id !== newKhata.id)];
    localStorage.setItem(key, JSON.stringify(updated));
  }

  return newKhata;
}

export async function recordKhataPayment(
  khataId: string,
  paymentAmount: number,
  paymentDate: string,
  note: string | undefined,
  userId: string
): Promise<KhataEntry | null> {
  if (!userId) return null;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  const key = getKhataStorageKey(userId);
  const current = readCachedArray<KhataEntry>(key) ?? (await fetchKhataEntries(userId));
  let updatedEntry: KhataEntry | null = null;

  const updated = current.map((k) => {
    if (k.id === khataId) {
      const nextPaid = Math.min(k.amount, k.paidAmount + paymentAmount);
      const nextStatus: KhataEntry['status'] =
        nextPaid >= k.amount ? 'settled' : nextPaid > 0 ? 'partially_paid' : 'unpaid';

      const newPayment: KhataPayment = {
        id: `pay-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        amount: paymentAmount,
        date: paymentDate,
        note,
        timestamp: Date.now(),
      };

      updatedEntry = {
        ...k,
        paidAmount: nextPaid,
        status: nextStatus,
        payments: [...(k.payments || []), newPayment],
      };
      return updatedEntry;
    }
    return k;
  });

  if (updatedEntry) {
    if (isClientOffline()) {
      enqueueOfflineOperation(userId, {
        kind: 'khata_payment',
        entityId: khataId,
        payload: updatedEntry,
      });
    } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
      try {
        const docRef = doc(firestoreInstance, `users/${userId}/khata`, khataId);
        await setDoc(docRef, updatedEntry, { merge: true });
      } catch (e) {
        console.warn('Firestore khata payment update failed, queuing offline payment:', e);
        enqueueOfflineOperation(userId, {
          kind: 'khata_payment',
          entityId: khataId,
          payload: updatedEntry,
        });
      }
    }
  }

  if (typeof window !== 'undefined') {
    localStorage.setItem(key, JSON.stringify(updated));
  }

  return updatedEntry;
}

export async function updateKhataEntry(entry: KhataEntry, userId: string): Promise<KhataEntry> {
  if (!userId) return entry;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  if (isClientOffline()) {
    enqueueOfflineOperation(userId, {
      kind: 'khata_payment',
      entityId: entry.id,
      payload: entry,
    });
  } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      const docRef = doc(firestoreInstance, `users/${userId}/khata`, entry.id);
      await setDoc(docRef, entry, { merge: true });
    } catch (e) {
      console.warn('Firestore khata update failed, queuing offline update:', e);
      enqueueOfflineOperation(userId, {
        kind: 'khata_payment',
        entityId: entry.id,
        payload: entry,
      });
    }
  }

  if (typeof window !== 'undefined') {
    const key = getKhataStorageKey(userId);
    const current = readCachedArray<KhataEntry>(key) ?? (await fetchKhataEntries(userId));
    const updated = current.map((k) => (k.id === entry.id ? entry : k));
    localStorage.setItem(key, JSON.stringify(updated));
  }
  return entry;
}

export async function deleteKhataEntry(id: string, userId: string): Promise<void> {
  if (!userId) return;
  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';

  if (isClientOffline()) {
    enqueueOfflineOperation(userId, {
      kind: 'khata_delete',
      entityId: id,
      payload: { id },
    });
  } else if (isFirebaseConfigured && firestoreInstance && !isDemoUser) {
    try {
      await deleteDoc(doc(firestoreInstance, `users/${userId}/khata`, id));
    } catch (e) {
      console.warn('Firestore khata delete failed, queuing offline delete:', e);
      enqueueOfflineOperation(userId, {
        kind: 'khata_delete',
        entityId: id,
        payload: { id },
      });
    }
  }

  if (typeof window !== 'undefined') {
    const key = getKhataStorageKey(userId);
    const current = readCachedArray<KhataEntry>(key) ?? (await fetchKhataEntries(userId));
    const updated = current.filter((k) => k.id !== id);
    localStorage.setItem(key, JSON.stringify(updated));
  }
}

export async function syncOfflineItem(userId: string, item: OfflineQueueItem): Promise<void> {
  if (!userId) return;
  if (isClientOffline()) {
    throw new Error('Device is offline');
  }

  const isDemoUser = userId.startsWith('demo-') || userId.startsWith('demo_') || userId === 'demo-user';
  if (!isFirebaseConfigured || !firestoreInstance || isDemoUser) {
    return;
  }

  switch (item.kind) {
    case 'logbook_add': {
      const { id: _id, ...fields } = item.payload || {};
      await setDoc(doc(firestoreInstance, `users/${userId}/logbook`, item.entityId), fields, { merge: true });
      return;
    }
    case 'logbook_update': {
      const { id: _id, ...fields } = item.payload || {};
      await setDoc(doc(firestoreInstance, `users/${userId}/logbook`, item.entityId), fields, { merge: true });
      return;
    }
    case 'logbook_delete': {
      await deleteDoc(doc(firestoreInstance, `users/${userId}/logbook`, item.entityId));
      return;
    }
    case 'khata_add':
    case 'khata_payment': {
      await setDoc(doc(firestoreInstance, `users/${userId}/khata`, item.entityId), item.payload, { merge: true });
      return;
    }
    case 'khata_delete': {
      await deleteDoc(doc(firestoreInstance, `users/${userId}/khata`, item.entityId));
      return;
    }
  }
}


