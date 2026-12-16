import { describe, expect, it } from 'vitest';
import type { TaxpayerInput } from '../src/rules/types';
import { DEFAULT_INPUT } from '../src/rules/defaultInput';
import {
  LEGACY_STORAGE_KEY,
  STORAGE_KEY,
  loadPersistedState,
  rollbackFilePatch,
  snapshotPatchValues,
  type StorageLike,
} from '../src/state/persistence';

function fakeStorage(seed: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe('localStorage v1 → v2 migration', () => {
  it('migrates a legacy v1 payload into v2 defaults and persists it under the v2 key', () => {
    const legacy = { grossSalary: 2_000_000, pan: 'ABCDE1234F', sec80C_123: 150_000 };
    const storage = fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(legacy) });

    const state = loadPersistedState(storage);
    expect(state.grossSalary).toBe(2_000_000);
    expect(state.pan).toBe('ABCDE1234F');
    expect(state.sec80C_123).toBe(150_000);
    // Untouched fields fall back to the current defaults
    expect(state.otherSourcesInterest).toBe(DEFAULT_INPUT.otherSourcesInterest);
    expect(state.era).toBe('AY_2026_27_ACT_1961');
    // Migration is written through to the v2 key
    expect(JSON.parse(storage.data[STORAGE_KEY]).grossSalary).toBe(2_000_000);
  });

  it('prefers an existing v2 payload over the legacy v1 key', () => {
    const storage = fakeStorage({
      [LEGACY_STORAGE_KEY]: JSON.stringify({ grossSalary: 1_000_000 }),
      [STORAGE_KEY]: JSON.stringify({ grossSalary: 3_000_000 }),
    });
    expect(loadPersistedState(storage).grossSalary).toBe(3_000_000);
  });

  it('falls back to defaults on corrupted payloads', () => {
    const storage = fakeStorage({ [STORAGE_KEY]: '{not-json' });
    expect(loadPersistedState(storage)).toEqual(DEFAULT_INPUT);
  });
});

describe('file-chip patch snapshot & rollback', () => {
  it('restores previous values and deletes keys that were absent before the merge', () => {
    const before: TaxpayerInput = { ...DEFAULT_INPUT, grossSalary: 1_500_000, tdsTotal: 110_000 };
    const patch: Partial<TaxpayerInput> = { grossSalary: 1_800_000, aisSalary: 1_900_000 };
    const merged: TaxpayerInput = { ...before, ...patch, aisSalary: 1_900_000 };

    const previousValues = snapshotPatchValues(before, patch);
    expect(previousValues.grossSalary).toBe(1_500_000);
    expect(previousValues.aisSalary).toBeUndefined();

    const rolledBack = rollbackFilePatch(merged, patch, previousValues);
    expect(rolledBack.grossSalary).toBe(1_500_000);
    expect('aisSalary' in rolledBack).toBe(false);
    // Keys the patch never touched stay intact
    expect(rolledBack.tdsTotal).toBe(110_000);
  });
});
