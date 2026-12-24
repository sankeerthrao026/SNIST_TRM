export interface ConsentRecord {
  accepted: boolean;
  acceptedAt: string;
}

export function getConsentStorageKey(userId: string): string {
  return `ruralcred_consent_${userId}`;
}

export function getUserConsent(userId?: string | null): ConsentRecord | null {
  if (!userId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getConsentStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConsentRecord>;
    if (parsed && parsed.accepted === true && typeof parsed.acceptedAt === 'string') {
      return { accepted: true, acceptedAt: parsed.acceptedAt };
    }
  } catch {
    // Ignore malformed storage entries
  }
  return null;
}

export function saveUserConsent(userId: string): ConsentRecord {
  const record: ConsentRecord = {
    accepted: true,
    acceptedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(getConsentStorageKey(userId), JSON.stringify(record));
  }
  return record;
}

export function revokeUserConsent(userId: string): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(getConsentStorageKey(userId));
  }
}
