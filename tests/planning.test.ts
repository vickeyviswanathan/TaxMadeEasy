import { describe, expect, it } from 'vitest';
import type { TaxpayerInput } from '../src/rules/types';
import { compareTaxRegimes } from '../src/engine/tax';
import { routeITRForm } from '../src/engine/itrRouter';
import { runCBDTAndNoticeChecks } from '../src/engine/validator';
import {
  buildAdvanceTaxPlan,
  buildSnapshot,
  buildTdsTracker,
  computeHraExemption,
  optimizeHousing,
  simulateRegimeWhatIf,
} from '../src/engine/planning';
import {
  NOTICE_CASES_KEY,
  SNAPSHOTS_KEY,
  STORAGE_KEY,
  loadSnapshots,
  saveSnapshots,
  type StorageLike,
} from '../src/state/persistence';

function baseInput(overrides: Partial<TaxpayerInput> = {}): TaxpayerInput {
  return {
    era: 'AY_2026_27_ACT_1961',
    taxpayerType: 'individual',
    residency: 'ROR',
    age: 'under_60',
    pan: 'ABCPA1234F',
    fullName: 'Vivek Sharma',
    grossSalary: 1_500_000,
    housePropertyCount: 0,
    netHousePropertyIncome: 0,
    otherSourcesInterest: 0,
    dividends: 0,
    agriculturalIncome: 0,
    stcg111A: 0,
    ltcg112A: 0,
    otherCapitalGains: 0,
    hasUnlistedShares: false,
    isDirectorInCompany: false,
    businessMode: 'none',
    businessTurnover: 0,
    businessNetProfit: 0,
    foTurnover: 0,
    foNetProfit: 0,
    intradayProfit: 0,
    cashReceiptsPercent: 0,
    vdaNetGain: 0,
    vdaLoss: 0,
    vdaTds194S: 0,
    usesForeignCryptoExchange: false,
    hasForeignAssetsOrIncome: false,
    foreignIncome: 0,
    foreignTaxPaid: 0,
    hraExemption: 0,
    sec80C_123: 0,
    sec80D_126_self: 0,
    sec80D_126_parents: 0,
    parentsSeniorCitizen: false,
    sec80CCD1B_npsSelf: 0,
    sec80CCD2_employerNps: 0,
    sec80G_donations: 0,
    otherOldDeductions: 0,
    tdsTotal: 0,
    advanceTaxPaid: 0,
    selfAssessmentTaxPaid: 0,
    ...overrides,
  };
}

// New-regime tax on ₹15,00,000 salary (verified in engine tests):
// taxable 14,25,000 → slab 20,000+40,000+33,750 = 93,750; above ₹12L so marginal
// relief (93,750 − 2,25,000 < 0) → no rebate; +4% cess = 97,500.
const SALARY_15L_NEW_TAX = 97_500;

describe('Advance tax schedule — installment split & applicability', () => {
  it('splits net liability 15/45/75/100 cumulative and compares against payments', () => {
    const input = baseInput(); // new regime tax 97,500, no TDS
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.assessedTax).toBe(SALARY_15L_NEW_TAX);
    expect(plan.netLiability).toBe(97_500);
    expect(plan.advanceTaxApplicable).toBe(true);
    expect(plan.installments.map(q => q.expectedCumulative)).toEqual([
      Math.round(0.15 * 97_500), // 14,625
      Math.round(0.45 * 97_500), // 43,875
      Math.round(0.75 * 97_500), // 73,125
      97_500,
    ]);
  });

  it('does not apply advance tax when liability after TDS is below ₹10,000', () => {
    // ₹12,95,000 salary → new-regime tax 20,800 (engine test fixture); TDS 15,000 → base 5,800 < 10,000
    const input = baseInput({ grossSalary: 1_295_000, tdsTotal: 15_000 });
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.netLiability).toBe(5_800);
    expect(plan.advanceTaxApplicable).toBe(false);
    expect(plan.interest234B).toBe(0);
    expect(plan.interest234C).toBe(0);
    expect(plan.installments.every(q => q.interest234C === 0)).toBe(true);
  });
});

describe('Interest u/s 234C — per-quarter deferment', () => {
  it('zero payments: each short quarter accrues 1%/month (3 months, 1 for Q4)', () => {
    // Net liability 97,500; required cum: 14,625 / 43,875 / 73,125 / 97,500; paid 0.
    // Q1: 14,625 × 3% = 438.75 → 439
    // Q2: 43,875 × 3% = 1,316.25 → 1,316
    // Q3: 73,125 × 3% = 2,193.75 → 2,194
    // Q4: 97,500 × 1% = 975
    // Total 234C = 4,924
    const input = baseInput();
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.installments.map(q => q.interest234C)).toEqual([439, 1316, 2194, 975]);
    expect(plan.interest234C).toBe(4_924);
  });

  it('applies the 12% / 36% safe harbors for Q1 and Q2', () => {
    // Net liability 97,500. Pay 11,700 (=12%) in Q1 and 23,400 in Q2 (cum 35,100 = 36%).
    // Q1: harbor met → 0. Q2: harbor met → 0.
    // Q3: shortfall 73,125 − 35,100 = 38,025 × 3% = 1,140.75 → 1,141
    // Q4: shortfall 97,500 − 35,100 = 62,400 × 1% = 624
    // Total = 1,765
    const input = baseInput({ advanceTaxQuarterlyPaid: [11_700, 23_400, 0, 0] });
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.installments.map(q => q.interest234C)).toEqual([0, 0, 1141, 624]);
    expect(plan.interest234C).toBe(1_765);
  });

  it('presumptive 44AD/44ADA pays 100% by 15 Mar — no Q1–Q3 deferment', () => {
    // Business net profit 16,00,000 → new-regime tax 1,24,800 (no salary std ded):
    // slab 20,000+40,000+60,000 = 1,20,000; >12L, marginal relief 1,20,000−4,00,000<0 → 0 rebate; +4% = 1,24,800.
    // Only Q4 shortfall: 1,24,800 × 1% = 1,248.
    const input = baseInput({ grossSalary: 0, businessMode: 'presumptive_44ad', businessNetProfit: 1_600_000, businessTurnover: 2_000_000 });
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.presumptiveSingleInstallment).toBe(true);
    expect(plan.netLiability).toBe(124_800);
    expect(plan.installments.map(q => q.expectedCumulative)).toEqual([0, 0, 0, 124_800]);
    expect(plan.installments.map(q => q.interest234C)).toEqual([0, 0, 0, 1248]);
    expect(plan.interest234C).toBe(1_248);
  });

  it('without quarterly detail, a single advanceTaxPaid figure is treated as a Q4 payment', () => {
    // Net liability 97,500; advanceTaxPaid 35,100 treated as paid in Q4:
    // Q1 439 + Q2 1,316 + Q3 2,194 + Q4 (97,500−35,100)×1% = 624 → 4,573
    const input = baseInput({ advanceTaxPaid: 35_100 });
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.installments.map(q => q.paidCumulative)).toEqual([0, 0, 0, 35_100]);
    expect(plan.interest234C).toBe(439 + 1316 + 2194 + 624);
    expect(plan.notes.some(n => n.includes('conservatively treated as paid in the March quarter'))).toBe(true);
  });
});

describe('Interest u/s 234B — shortfall of 90% of assessed tax', () => {
  it('charges 1%/month on the shortfall for the assumed months', () => {
    // Net liability 97,500; paid 0 < 90% (87,750) → shortfall 97,500 × 1% × 4 months = 3,900
    const input = baseInput();
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.shortfall234B).toBe(97_500);
    expect(plan.interest234B).toBe(3_900);
  });

  it('is nil once at least 90% of the tax due is paid', () => {
    // 90% of 97,500 = 87,750; paying 88,000 clears the 234B threshold.
    const input = baseInput({ advanceTaxQuarterlyPaid: [0, 0, 0, 88_000] });
    const plan = buildAdvanceTaxPlan(input, compareTaxRegimes(input));
    expect(plan.shortfall234B).toBe(0);
    expect(plan.interest234B).toBe(0);
  });
});

describe('TDS tracker', () => {
  it('estimates salary (192), interest (194A), dividend (194) buckets and flags shortfall', () => {
    const input = baseInput({
      otherSourcesInterest: 50_000, // > 40,000 threshold → 10% = 5,000
      dividends: 10_000, // > 5,000 threshold → 10% = 1,000
      vdaNetGain: 40_000,
      vdaTds194S: 1_200,
      tdsTotal: 100_000,
    });
    const tds = buildTdsTracker(input, compareTaxRegimes(input));
    const salaryBucket = tds.buckets.find(b => b.section === '192');
    expect(salaryBucket?.expected).toBe(SALARY_15L_NEW_TAX); // salary-only shadow computation
    expect(tds.buckets.find(b => b.section === '194A')?.expected).toBe(5_000);
    expect(tds.buckets.find(b => b.section === '194')?.expected).toBe(1_000);
    expect(tds.buckets.find(b => b.section === '194S')?.actual).toBe(1_200);
    // Expected 97,500 + 5,000 + 1,000 + 1,200 = 1,04,700 vs actual 1,01,200 → shortfall 3,500
    expect(tds.expectedTotal).toBe(104_700);
    expect(tds.actualTotal).toBe(101_200);
    expect(tds.shortfall).toBe(3_500);
    expect(tds.shortfallRisk).toBe(true);
  });

  it('does not flag shortfall when pooled TDS covers the expectation, and tracks 26AS', () => {
    const input = baseInput({ tdsTotal: 120_000, form26asTds: 120_050 });
    const tds = buildTdsTracker(input, compareTaxRegimes(input));
    expect(tds.shortfallRisk).toBe(false);
    expect(tds.form26asMatches).toBe(true); // within ₹100 tolerance
  });

  it('uses the ₹50,000 senior-citizen 194A threshold', () => {
    const senior = buildTdsTracker(baseInput({ age: '60_to_79', otherSourcesInterest: 45_000 }), compareTaxRegimes(baseInput({ age: '60_to_79' })));
    expect(senior.buckets.find(b => b.section === '194A')?.expected).toBe(0);
    const younger = buildTdsTracker(baseInput({ otherSourcesInterest: 45_000 }), compareTaxRegimes(baseInput()));
    expect(younger.buckets.find(b => b.section === '194A')?.expected).toBe(4_500);
  });
});

describe('HRA vs home-loan optimizer', () => {
  it('computes HRA exemption as min(rent − 10% salary, 50%/40% salary)', () => {
    const metro = baseInput({ grossSalary: 1_000_000, annualRentPaid: 600_000, hraMetroCity: true });
    // min(6,00,000 − 1,00,000, 50% × 10,00,000) = min(5,00,000, 5,00,000) = 5,00,000
    expect(computeHraExemption(metro)).toBe(500_000);
    const nonMetro = baseInput({ grossSalary: 1_000_000, annualRentPaid: 600_000, hraMetroCity: false });
    // min(5,00,000, 40% × 10,00,000) = 4,00,000
    expect(computeHraExemption(nonMetro)).toBe(400_000);
    expect(computeHraExemption(baseInput({ annualRentPaid: 0 }))).toBe(0);
  });

  it('recommends Old regime when HRA + deductions beat the New regime', () => {
    // Rent 6,00,000 metro, salary 15,00,000 → HRA = min(4,50,000, 7,50,000) = 4,50,000.
    // VI-A = 80C 1,50,000 + 80D 25,000 + NPS 50,000 = 2,25,000.
    // renter_old taxable = 15,00,000 − 50,000 − 4,50,000 − 2,25,000 = 7,75,000
    //   → tax 12,500 + 20%×2,75,000 = 67,500 → +4% = 70,200
    // owner_old (no loan, HRA 0) taxable = 12,25,000 → 12,500+1,00,000+67,500 = 1,80,000 → 1,87,200
    // new = 97,500 → best is renter_old
    const input = baseInput({
      annualRentPaid: 600_000,
      hraMetroCity: true,
      sec80C_123: 150_000,
      sec80D_126_self: 25_000,
      sec80CCD1B_npsSelf: 50_000,
    });
    const res = optimizeHousing(input, compareTaxRegimes(input));
    expect(res.computedHraExemption).toBe(450_000);
    expect(res.scenarios.find(s => s.id === 'renter_old')?.totalTaxPayable).toBe(70_200);
    expect(res.scenarios.find(s => s.id === 'owner_old')?.totalTaxPayable).toBe(187_200);
    expect(res.scenarios.find(s => s.id === 'new_regime')?.totalTaxPayable).toBe(SALARY_15L_NEW_TAX);
    expect(res.bestScenarioId).toBe('renter_old');
    expect(res.netDifferenceVsNew).toBe(70_200 - SALARY_15L_NEW_TAX);
    expect(res.recommendation).toContain('Old regime');
  });

  it('recommends New regime when deductions are too thin', () => {
    // Rent 1,20,000 → HRA = min(1,20,000 − 1,50,000 < 0) = 0. Only 80C 1,50,000.
    // old taxable = 15,00,000 − 50,000 − 1,50,000 = 13,00,000 → 12,500+1,00,000+90,000 = 2,02,500 → 2,10,600 vs new 97,500.
    const input = baseInput({ annualRentPaid: 120_000, sec80C_123: 150_000 });
    const res = optimizeHousing(input, compareTaxRegimes(input));
    expect(res.bestScenarioId).toBe('new_regime');
    expect(res.recommendation).toContain('New regime');
  });

  it('caps home-loan interest at ₹2L u/s 24(b) and principal within 80C', () => {
    // Loan interest 2,50,000 → capped 2,00,000 HP loss; 80C = min(1,00,000 + 80,000, 1,50,000) = 1,50,000.
    // owner_old: normalGross = 14,50,000 − 2,00,000 = 12,50,000; taxable = 12,50,000 − 1,50,000 = 11,00,000
    //   → tax 12,500 + 1,00,000 + 30,000 = 1,42,500 → +4% = 1,48,200
    const input = baseInput({ homeLoanInterest: 250_000, homeLoanPrincipal: 80_000, sec80C_123: 100_000 });
    const res = optimizeHousing(input, compareTaxRegimes(input));
    const owner = res.scenarios.find(s => s.id === 'owner_old');
    expect(res.cappedLoanInterest).toBe(200_000);
    expect(owner?.totalTaxableIncome).toBe(1_100_000);
    expect(owner?.totalTaxPayable).toBe(148_200);
  });
});

describe('Regime what-if simulator', () => {
  it('applies an NPS 80CCD(1B) delta to the old regime only', () => {
    const input = baseInput({ sec80C_123: 140_000 });
    const res = simulateRegimeWhatIf(input, { extraNpsSelf: 50_000 });
    expect(res.scenario.old.totalTaxableIncome).toBe(res.baseline.old.totalTaxableIncome - 50_000);
    expect(res.taxDeltaNew).toBe(0); // 80CCD(1B) is old-regime-only
    expect(res.taxDeltaOld).toBeLessThan(0);
    expect(res.changedRecommendation).toBe(false);
  });

  it('clamps extra 80C at the ₹1.5L cap', () => {
    const input = baseInput({ sec80C_123: 140_000 });
    const res = simulateRegimeWhatIf(input, { extra80C: 20_000 });
    // Only ₹10,000 of headroom before the cap → old taxable drops by 10,000, not 20,000
    expect(res.scenario.old.totalTaxableIncome).toBe(res.baseline.old.totalTaxableIncome - 10_000);
  });

  it('turns a rent slider value into a computed HRA exemption and a loan delta into HP loss', () => {
    const input = baseInput({ hraMetroCity: false });
    const res = simulateRegimeWhatIf(input, { annualRentPaid: 600_000, homeLoanInterest: 200_000 });
    // HRA = min(6,00,000 − 1,50,000, 40% × 15,00,000) = 4,50,000; HP loss = −2,00,000 (old only)
    expect(res.scenario.old.hraExemption).toBe(450_000);
    expect(res.scenario.old.totalTaxableIncome).toBeLessThan(res.baseline.old.totalTaxableIncome);
    expect(res.scenario.new.totalTaxPayable).toBe(res.baseline.new.totalTaxPayable); // new regime unchanged
  });
});

describe('Case snapshots', () => {
  function memStorage(): StorageLike & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
    };
  }

  it('builds a snapshot from the current computation and round-trips through storage', () => {
    const input = baseInput({ tdsTotal: 50_000 });
    const comp = compareTaxRegimes(input);
    const risk = runCBDTAndNoticeChecks(input, comp, routeITRForm(input, comp.new.grossTotalIncome));
    const snap = buildSnapshot('Mid-year check', input, comp, risk, 'ITR-1');
    expect(snap.label).toBe('Mid-year check');
    expect(snap.regime).toBe('new');
    expect(snap.totalTaxPayable).toBe(comp.new.totalTaxPayable);
    expect(snap.netPayableOrRefund).toBe(comp.new.netPayableOrRefund);
    expect(snap.ay).toContain('AY 2026-27');

    const storage = memStorage();
    saveSnapshots(storage, [snap]);
    expect(loadSnapshots(storage)).toEqual([snap]);
  });

  it('uses a sibling key, survives corruption, and drops malformed entries', () => {
    expect(SNAPSHOTS_KEY).not.toBe(STORAGE_KEY);
    expect(SNAPSHOTS_KEY).not.toBe(NOTICE_CASES_KEY);
    const storage = memStorage();
    storage.setItem(SNAPSHOTS_KEY, '{broken');
    expect(loadSnapshots(storage)).toEqual([]);
    const input = baseInput();
    const comp = compareTaxRegimes(input);
    const risk = runCBDTAndNoticeChecks(input, comp, routeITRForm(input, comp.new.grossTotalIncome));
    const good = buildSnapshot('ok', input, comp, risk, 'ITR-1');
    storage.setItem(SNAPSHOTS_KEY, JSON.stringify([good, { id: 7 }, { ...good, regime: 'sideways' }, null]));
    const loaded = loadSnapshots(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].label).toBe('ok');
  });
});
