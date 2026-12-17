import type { TaxpayerInput } from '../rules/types';
import { DEFAULT_INPUT } from '../rules/defaultInput';

export const STORAGE_KEY = 'india-tax-intelligence.state.v2';
export const LEGACY_STORAGE_KEY = 'india-tax-intelligence.state.v1';
export const NOTICE_CASES_KEY = 'india-tax-intelligence.notice-cases.v1';
export const SNAPSHOTS_KEY = 'india-tax-intelligence.snapshots.v1';

export interface TaxSnapshot {
  id: string;
  label: string;
  ay: string;
  savedAt: string;
  regime: 'old' | 'new';
  form: string;
  totalTaxableIncome: number;
  totalTaxPayable: number;
  netPayableOrRefund: number;
  noticeRisk: 'LOW' | 'MEDIUM' | 'HIGH';
}

export function loadSnapshots(storage: StorageLike): TaxSnapshot[] {
  try {
    const raw = storage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is TaxSnapshot =>
        s !== null &&
        typeof s === 'object' &&
        typeof (s as TaxSnapshot).id === 'string' &&
        typeof (s as TaxSnapshot).label === 'string' &&
        typeof (s as TaxSnapshot).totalTaxPayable === 'number' &&
        typeof (s as TaxSnapshot).totalTaxableIncome === 'number' &&
        ((s as TaxSnapshot).regime === 'old' || (s as TaxSnapshot).regime === 'new')
    );
  } catch {
    return [];
  }
}

export function saveSnapshots(storage: StorageLike, snapshots: TaxSnapshot[]): void {
  try {
    storage.setItem(SNAPSHOTS_KEY, JSON.stringify(snapshots));
  } catch {
    // Ignore storage quota errors
  }
}

export type NoticeCaseStatus = 'open' | 'replied' | 'closed';

export interface NoticeCaseEntry {
  id: string;
  noticeId: string;
  section: string;
  noticeName: string;
  /** ISO date YYYY-MM-DD the notice was received. */
  dateReceived: string;
  status: NoticeCaseStatus;
  createdAt: string;
}

const NOTICE_CASE_STATUSES: NoticeCaseStatus[] = ['open', 'replied', 'closed'];

export function loadNoticeCases(storage: StorageLike): NoticeCaseEntry[] {
  try {
    const raw = storage.getItem(NOTICE_CASES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is NoticeCaseEntry =>
        c !== null &&
        typeof c === 'object' &&
        typeof (c as NoticeCaseEntry).id === 'string' &&
        typeof (c as NoticeCaseEntry).noticeId === 'string' &&
        typeof (c as NoticeCaseEntry).dateReceived === 'string' &&
        NOTICE_CASE_STATUSES.includes((c as NoticeCaseEntry).status)
    );
  } catch {
    return [];
  }
}

export function saveNoticeCases(storage: StorageLike, cases: NoticeCaseEntry[]): void {
  try {
    storage.setItem(NOTICE_CASES_KEY, JSON.stringify(cases));
  } catch {
    // Ignore storage quota errors
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const OPTIONAL_ALLOWED_KEYS = [
  'advanceTaxQuarterlyPaid',
  'aisSalary',
  'aisInterest',
  'aisDividends',
  'aisCapitalGains',
  'form26asTds',
  'filedForm10IEA',
  'filedForm67',
  'filedForm10E',
  'hasLateOrDefectiveHistory',
  'highValueTxnFlag',
  'addressProfile',
  'businessBooks',
  'foreignDetail',
  'entityProfile',
] as const;

const ALLOWED_INPUT_KEYS = new Set<string>([...Object.keys(DEFAULT_INPUT), ...OPTIONAL_ALLOWED_KEYS]);
const FORBIDDEN_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

/** Fields kept strictly in RAM/memory — never written to localStorage (cleared on refresh/tab close). */
export const MEMORY_ONLY_PII_KEYS = new Set<string>(['pan', 'fullName', 'addressProfile']);

export function pickAllowedTaxpayerFields(raw: unknown): Partial<TaxpayerInput> {
  const safe: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return safe;
  const defaults = DEFAULT_INPUT as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_INPUT_KEYS.has(k) || FORBIDDEN_KEYS.has(k)) continue;
    const expected = defaults[k];
    if (expected === undefined || v === null || v === undefined || typeof v === typeof expected) {
      safe[k] = v;
    }
  }
  return safe as Partial<TaxpayerInput>;
}

/** Returns a shallow clone safe for localStorage (strips PAN, full name, address/DOB/mobile/email/bank, and partner PANs). */
export function stripSensitivePiiForStorage(input: TaxpayerInput): TaxpayerInput {
  const copy: Record<string, unknown> = { ...(input as unknown as Record<string, unknown>) };
  for (const key of MEMORY_ONLY_PII_KEYS) {
    if (key in DEFAULT_INPUT) {
      copy[key] = (DEFAULT_INPUT as unknown as Record<string, unknown>)[key];
    } else {
      delete copy[key];
    }
  }
  if (input.businessBooks && Array.isArray(input.businessBooks.partners)) {
    copy.businessBooks = { ...input.businessBooks, partners: [] };
  }
  return copy as unknown as TaxpayerInput;
}

function mergeSafePersistedState(raw: unknown): TaxpayerInput {
  const picked = pickAllowedTaxpayerFields(raw);
  const merged = { ...DEFAULT_INPUT, ...picked };
  return stripSensitivePiiForStorage(merged);
}

/** Saves non-identifying tax figures to storage; sensitive PII (PAN, name, address, bank) stays in memory only. */
export function savePersistedState(storage: StorageLike, input: TaxpayerInput): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(stripSensitivePiiForStorage(input)));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Loads the v2 case state, transparently migrating a legacy v1 payload
 * (old flat fields merged onto the new defaults) on first read.
 * Also strips any legacy PII (PAN, name, address/bank) so it cannot linger in shared-origin storage.
 */
export function loadPersistedState(storage: StorageLike): TaxpayerInput {
  try {
    const rawV2 = storage.getItem(STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      const safe = mergeSafePersistedState(parsed);
      if (parsed && typeof parsed === 'object' && (parsed.pan || parsed.fullName || parsed.addressProfile)) {
        savePersistedState(storage, safe);
      }
      return safe;
    }
    const rawV1 = storage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      const migrated: TaxpayerInput = mergeSafePersistedState(JSON.parse(rawV1));
      savePersistedState(storage, migrated);
      return migrated;
    }
  } catch {
    // Corrupted payload — fall through to defaults
  }
  return { ...DEFAULT_INPUT };
}

/** Captures the pre-merge values of every key a parsed file patch is about to overwrite. */
export function snapshotPatchValues(state: TaxpayerInput, patch: Partial<TaxpayerInput>): Record<string, unknown> {
  const previous: Record<string, unknown> = {};
  const flat = state as unknown as Record<string, unknown>;
  for (const key of Object.keys(patch)) previous[key] = flat[key];
  return previous;
}

/** Restores the snapshot taken before a file patch was merged (used by file-chip Remove). */
export function rollbackFilePatch(
  state: TaxpayerInput,
  patch: Partial<TaxpayerInput>,
  previousValues: Record<string, unknown>
): TaxpayerInput {
  const next: Record<string, unknown> = { ...(state as unknown as Record<string, unknown>) };
  for (const key of Object.keys(patch)) {
    if (previousValues[key] === undefined) delete next[key];
    else next[key] = previousValues[key];
  }
  return next as unknown as TaxpayerInput;
}
