import type { TaxpayerInput } from '../rules/types';
import { rulesForInput } from '../rules/yearRules';
import type { TaxComparisonResult, RegimeBreakdown } from './tax';
import { compareTaxRegimes, computeRegime } from './tax';
import type { NoticeRiskReport } from './validator';
import type { TaxSnapshot } from '../state/persistence';

const pos = (v: number | undefined): number => Math.max(0, Number(v) || 0);
const inr = (n: number): string => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** TDS-type credits that reduce the advance-tax base (aligned with tax.ts taxesAlreadyPaid minus advance/SA tax). */
function tdsCreditsOf(input: TaxpayerInput): number {
  return pos(input.tdsTotal) + pos(input.vdaTds194S) + pos(input.foreignTaxPaid);
}

// ---------------------------------------------------------------------------
// (a) Advance tax schedule + interest u/s 234B / 234C
// ---------------------------------------------------------------------------

export const ADVANCE_TAX_MIN_LIABILITY = 10_000; // Sec 208: advance tax only if liability after TDS >= ₹10,000
const SEC_234C_MONTHS = [3, 3, 3, 1]; // 1%/month, 3 months per short quarter, 1 month for the last
const SEC_234C_RATES = [0.15, 0.45, 0.75, 1];
const SEC_234C_SAFE_HARBOR = [0.12, 0.36, null, null] as const; // Q1 12% / Q2 36% deemed-compliant proviso
/** Illustrative months for 234B: Apr 1 of AY to a typical Jul 31 filing (part month counts as full). */
export const DEFAULT_234B_MONTHS = 4;

export interface AdvanceTaxInstallment {
  quarter: string;
  dueDate: string;
  cumulativeRate: number;
  expectedCumulative: number;
  paidCumulative: number;
  shortfall: number;
  interest234C: number;
}

export interface AdvanceTaxPlan {
  assessedTax: number;
  tdsCredits: number;
  netLiability: number;
  advanceTaxApplicable: boolean;
  /** 44AD/44ADA presumptive taxpayers pay 100% by 15 Mar (Sec 211(1) proviso). */
  presumptiveSingleInstallment: boolean;
  installments: AdvanceTaxInstallment[];
  totalExpected: number;
  totalPaid: number;
  totalShortfall: number;
  interest234C: number;
  shortfall234B: number;
  interest234B: number;
  interest234BMonths: number;
  notes: string[];
}

const QUARTER_LABELS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;
const QUARTER_DUE_DATES = ['15 Jun', '15 Sep', '15 Dec', '15 Mar'] as const;

export function buildAdvanceTaxPlan(
  input: TaxpayerInput,
  comparison: TaxComparisonResult,
  months234B: number = DEFAULT_234B_MONTHS
): AdvanceTaxPlan {
  const assessedTax = comparison[comparison.recommended].totalTaxPayable;
  const tdsCredits = tdsCreditsOf(input);
  const netLiability = Math.max(0, assessedTax - tdsCredits);
  const advanceTaxApplicable = netLiability >= ADVANCE_TAX_MIN_LIABILITY;
  const presumptiveSingleInstallment =
    input.businessMode === 'presumptive_44ad' || input.businessMode === 'presumptive_44ada';
  const rates = presumptiveSingleInstallment ? [0, 0, 0, 1] : SEC_234C_RATES;

  // Per-quarter payments: use explicit quarterly figures when any are entered;
  // otherwise treat the single advanceTaxPaid figure as a last-quarter (March)
  // payment — a deliberately conservative assumption for 234C, documented.
  const quarterly = input.advanceTaxQuarterlyPaid ?? [];
  const hasQuarterly = quarterly.some(v => pos(v) > 0);
  const quarterlyPaid = hasQuarterly ? [0, 1, 2, 3].map(i => pos(quarterly[i])) : [0, 0, 0, pos(input.advanceTaxPaid)];
  const totalPaid = hasQuarterly ? quarterlyPaid.reduce((a, b) => a + b, 0) : pos(input.advanceTaxPaid);

  const notes: string[] = [];
  if (presumptiveSingleInstallment) {
    notes.push('Presumptive (44AD/44ADA): the entire advance tax is due in one installment by 15 March (Sec 211(1) proviso).');
  }
  if (!hasQuarterly && totalPaid > 0) {
    notes.push('No per-quarter payment dates entered: all advance tax is conservatively treated as paid in the March quarter for 234C.');
  }
  notes.push('234C safe harbor applied: a quarter is deemed compliant if you paid at least 12% (Q1) / 36% (Q2) of the tax due.');
  notes.push('Simplifications: capital-gains/lottery income arising mid-year is NOT carved out of 234C; part-month counts as a full month; 234B months are an assumption until you actually file.');

  let cumPaid = 0;
  let interest234C = 0;
  const installments: AdvanceTaxInstallment[] = rates.map((rate, i) => {
    cumPaid += quarterlyPaid[i];
    const expectedCumulative = Math.round(rate * netLiability);
    let shortfall = Math.max(0, expectedCumulative - cumPaid);
    let interest = 0;
    if (advanceTaxApplicable && shortfall > 0) {
      const harbor = SEC_234C_SAFE_HARBOR[i];
      if (harbor !== null && cumPaid >= harbor * netLiability) {
        shortfall = 0; // deemed compliant under the 12%/36% proviso
      } else {
        interest = Math.round(shortfall * 0.01 * SEC_234C_MONTHS[i]);
      }
    }
    interest234C += interest;
    return {
      quarter: QUARTER_LABELS[i],
      dueDate: QUARTER_DUE_DATES[i],
      cumulativeRate: rate,
      expectedCumulative,
      paidCumulative: Math.round(cumPaid),
      shortfall: Math.round(shortfall),
      interest234C: interest,
    };
  });

  const totalExpected = Math.round(netLiability);
  const totalShortfall = Math.max(0, totalExpected - totalPaid);
  const shortfall234B =
    advanceTaxApplicable && totalPaid < 0.9 * netLiability ? Math.round(netLiability - totalPaid) : 0;
  const interest234B = Math.round(shortfall234B * 0.01 * months234B);

  return {
    assessedTax,
    tdsCredits,
    netLiability: totalExpected,
    advanceTaxApplicable,
    presumptiveSingleInstallment,
    installments,
    totalExpected,
    totalPaid: Math.round(totalPaid),
    totalShortfall: Math.round(totalShortfall),
    interest234C,
    shortfall234B,
    interest234B,
    interest234BMonths: months234B,
    notes,
  };
}

// ---------------------------------------------------------------------------
// (b) TDS tracker
// ---------------------------------------------------------------------------

export interface TdsBucket {
  label: string;
  section: string;
  expected: number;
  /** Known actual amount, or null when only the pooled tdsTotal exists. */
  actual: number | null;
}

export interface TdsTracker {
  buckets: TdsBucket[];
  expectedTotal: number;
  actualTotal: number;
  form26asTds: number | null;
  form26asMatches: boolean | null;
  shortfall: number;
  shortfallRisk: boolean;
  notes: string[];
}

const TDS_SHORTFALL_TOLERANCE = 1_000;

export function buildTdsTracker(input: TaxpayerInput, comparison: TaxComparisonResult): TdsTracker {
  const rules = rulesForInput(input);
  // Salary TDS expectation: regime tax on a salary-only shadow input (same deductions),
  // approximating what the employer should withhold across the year.
  const shadow: TaxpayerInput = {
    ...input,
    netHousePropertyIncome: 0,
    otherSourcesInterest: 0,
    dividends: 0,
    agriculturalIncome: 0,
    stcg111A: 0,
    ltcg112A: 0,
    otherCapitalGains: 0,
    businessNetProfit: 0,
    foNetProfit: 0,
    intradayProfit: 0,
    vdaNetGain: 0,
    foreignIncome: 0,
    tdsTotal: 0,
    vdaTds194S: 0,
    advanceTaxPaid: 0,
    selfAssessmentTaxPaid: 0,
    foreignTaxPaid: 0,
  };
  const salaryExpected = computeRegime(shadow, comparison.recommended, rules).totalTaxPayable;

  const senior = input.age !== 'under_60';
  const interestThreshold = senior ? 50_000 : 40_000; // Sec 194A
  const interestExpected = pos(input.otherSourcesInterest) > interestThreshold ? Math.round(pos(input.otherSourcesInterest) * 0.1) : 0;
  const dividendExpected = pos(input.dividends) > 5_000 ? Math.round(pos(input.dividends) * 0.1) : 0; // Sec 194

  const buckets: TdsBucket[] = [
    { label: 'Salary (employer withholding)', section: '192', expected: salaryExpected, actual: null },
    { label: `Bank / FD interest (threshold ${inr(interestThreshold)})`, section: '194A', expected: interestExpected, actual: null },
    { label: 'Dividends (threshold ₹5,000)', section: '194', expected: dividendExpected, actual: null },
  ];
  if (pos(input.vdaTds194S) > 0 || pos(input.vdaNetGain) > 0) {
    buckets.push({ label: 'Crypto / VDA transfers', section: '194S', expected: 0, actual: pos(input.vdaTds194S) });
  }

  const expectedTotal = salaryExpected + interestExpected + dividendExpected + pos(input.vdaTds194S);
  const actualTotal = pos(input.tdsTotal) + pos(input.vdaTds194S);
  const form26asTds = input.form26asTds ?? null;
  const form26asMatches = form26asTds === null ? null : Math.abs(form26asTds - actualTotal) <= 100;
  const shortfall = Math.max(0, expectedTotal - actualTotal);

  const notes: string[] = [
    'Salary expectation is the regime tax recomputed on salary income alone — an approximation of employer withholding, not your Form 16 figure.',
    '194A/194 expectations use flat 10% estimates above the statutory thresholds; actual rates/thresholds vary by deductor.',
  ];
  if (shortfall > TDS_SHORTFALL_TOLERANCE) {
    notes.push(`Expected TDS exceeds credits by ${inr(shortfall)} — cover the gap via advance tax before 31 March to avoid 234B/234C interest.`);
  }
  if (form26asMatches === false) {
    notes.push(`Form 26AS shows ${inr(form26asTds as number)} vs claimed ${inr(actualTotal)} — reconcile before filing (see the Notices tab).`);
  }

  return {
    buckets,
    expectedTotal: Math.round(expectedTotal),
    actualTotal: Math.round(actualTotal),
    form26asTds,
    form26asMatches,
    shortfall: Math.round(shortfall),
    shortfallRisk: shortfall > TDS_SHORTFALL_TOLERANCE,
    notes,
  };
}

// ---------------------------------------------------------------------------
// (c) HRA vs home-loan optimizer (old regime only — new regime allows neither)
// ---------------------------------------------------------------------------

/**
 * HRA exemption estimate = min(rent paid − 10% of salary, 50%/40% of salary).
 * Simplifications: grossSalary is used as the Basic+DA proxy, and the third
 * statutory limb (actual HRA received from employer) is unknown, so the result
 * is an upper-bound estimate — the engine still respects any manually entered
 * hraExemption that is higher.
 */
export function computeHraExemption(
  input: TaxpayerInput,
  rent: number = pos(input.annualRentPaid),
  metro: boolean = Boolean(input.hraMetroCity)
): number {
  const salary = pos(input.grossSalary);
  if (salary <= 0 || rent <= 0) return 0;
  const rentMinusTenPercent = rent - 0.1 * salary;
  const salaryCap = (metro ? 0.5 : 0.4) * salary;
  return Math.max(0, Math.round(Math.min(rentMinusTenPercent, salaryCap)));
}

export const HOME_LOAN_INTEREST_24B_CAP = 200_000;

export interface HousingScenario {
  id: 'renter_old' | 'owner_old' | 'new_regime';
  label: string;
  totalTaxableIncome: number;
  totalTaxPayable: number;
  note: string;
}

export interface HousingOptimizerResult {
  applicable: boolean;
  computedHraExemption: number;
  cappedLoanInterest: number;
  scenarios: HousingScenario[];
  bestScenarioId: HousingScenario['id'];
  netDifferenceVsNew: number;
  recommendation: string;
  notes: string[];
}

export function optimizeHousing(input: TaxpayerInput, comparison: TaxComparisonResult): HousingOptimizerResult {
  const isEntity = input.taxpayerType !== 'individual' && input.taxpayerType !== 'huf';
  const hra = computeHraExemption(input);
  const cappedInterest = Math.min(pos(input.homeLoanInterest), HOME_LOAN_INTEREST_24B_CAP);
  const notes: string[] = [
    'HRA estimate uses gross salary as the Basic+DA proxy and ignores the actual-HRA-received limb (upper bound).',
    'Home-loan interest is capped at ₹2,00,000 u/s 24(b) (self-occupied); principal counts within the ₹1.5L 80C cap.',
    'Renter and owner scenarios are mutually exclusive here — if you rented for part of the year AND own with a loan, consult a CA.',
  ];
  if (isEntity) {
    return {
      applicable: false,
      computedHraExemption: 0,
      cappedLoanInterest: cappedInterest,
      scenarios: [],
      bestScenarioId: 'new_regime',
      netDifferenceVsNew: 0,
      recommendation: 'HRA / home-loan optimization applies only to individuals and HUFs.',
      notes,
    };
  }
  const rules = rulesForInput(input);

  const renterInput: TaxpayerInput = { ...input, hraExemption: Math.max(pos(input.hraExemption), hra) };
  const ownerInput: TaxpayerInput = {
    ...input,
    hraExemption: 0,
    netHousePropertyIncome: (Number(input.netHousePropertyIncome) || 0) - cappedInterest,
    sec80C_123: pos(input.sec80C_123) + pos(input.homeLoanPrincipal),
  };
  const renter = computeRegime(renterInput, 'old', rules);
  const owner = computeRegime(ownerInput, 'old', rules);
  const newRegime: RegimeBreakdown = comparison.new;

  const scenarios: HousingScenario[] = [
    {
      id: 'renter_old',
      label: 'Old regime · Renter (HRA)',
      totalTaxableIncome: renter.totalTaxableIncome,
      totalTaxPayable: renter.totalTaxPayable,
      note: `HRA exemption ${inr(renter.hraExemption)}`,
    },
    {
      id: 'owner_old',
      label: 'Old regime · Owner (home loan)',
      totalTaxableIncome: owner.totalTaxableIncome,
      totalTaxPayable: owner.totalTaxPayable,
      note: `24(b) interest ${inr(cappedInterest)} · 80C principal ${inr(pos(input.homeLoanPrincipal))}`,
    },
    {
      id: 'new_regime',
      label: 'New regime (no HRA / 24(b))',
      totalTaxableIncome: newRegime.totalTaxableIncome,
      totalTaxPayable: newRegime.totalTaxPayable,
      note: 'Default regime; no housing deductions',
    },
  ];
  const best = scenarios.reduce((a, b) => (b.totalTaxPayable < a.totalTaxPayable ? b : a));
  const netDifferenceVsNew = best.totalTaxPayable - newRegime.totalTaxPayable;
  const recommendation =
    best.id === 'new_regime'
      ? `Stay in the New regime — housing deductions in the Old regime cannot beat ${inr(newRegime.totalTaxPayable)}.`
      : `${best.label} wins at ${inr(best.totalTaxPayable)} — ${inr(Math.abs(netDifferenceVsNew))} less than the New regime (engine recommendation: ${comparison.recommended.toUpperCase()} regime on current inputs).`;

  return {
    applicable: true,
    computedHraExemption: hra,
    cappedLoanInterest: cappedInterest,
    scenarios,
    bestScenarioId: best.id,
    netDifferenceVsNew,
    recommendation,
    notes,
  };
}

// ---------------------------------------------------------------------------
// (d) Regime what-if simulator
// ---------------------------------------------------------------------------

export interface WhatIfDeltas {
  extra80C?: number;
  extraNpsSelf?: number;
  annualRentPaid?: number;
  homeLoanInterest?: number;
}

export interface WhatIfResult {
  baseline: TaxComparisonResult;
  scenario: TaxComparisonResult;
  taxDeltaOld: number;
  taxDeltaNew: number;
  changedRecommendation: boolean;
  summary: string;
}

export function simulateRegimeWhatIf(input: TaxpayerInput, deltas: WhatIfDeltas): WhatIfResult {
  const baseline = compareTaxRegimes(input);
  const modified: TaxpayerInput = { ...input };
  if (deltas.extra80C) modified.sec80C_123 = pos(input.sec80C_123) + pos(deltas.extra80C);
  if (deltas.extraNpsSelf) modified.sec80CCD1B_npsSelf = pos(input.sec80CCD1B_npsSelf) + pos(deltas.extraNpsSelf);
  if (deltas.annualRentPaid !== undefined) {
    const hra = computeHraExemption(input, pos(deltas.annualRentPaid), Boolean(input.hraMetroCity));
    modified.hraExemption = Math.max(pos(input.hraExemption), hra);
  }
  if (deltas.homeLoanInterest) {
    modified.netHousePropertyIncome =
      (Number(input.netHousePropertyIncome) || 0) - Math.min(pos(deltas.homeLoanInterest), HOME_LOAN_INTEREST_24B_CAP);
  }
  const scenario = compareTaxRegimes(modified);
  const taxDeltaOld = scenario.old.totalTaxPayable - baseline.old.totalTaxPayable;
  const taxDeltaNew = scenario.new.totalTaxPayable - baseline.new.totalTaxPayable;
  const changedRecommendation = scenario.recommended !== baseline.recommended;
  const summary =
    taxDeltaOld === 0 && taxDeltaNew === 0
      ? 'No change in tax from these adjustments.'
      : `Old regime: ${inr(scenario.old.totalTaxPayable)} (${taxDeltaOld <= 0 ? '−' : '+'}${inr(Math.abs(taxDeltaOld))}) · New regime: ${inr(scenario.new.totalTaxPayable)} (${taxDeltaNew <= 0 ? '−' : '+'}${inr(Math.abs(taxDeltaNew))}) · Recommended: ${scenario.recommended.toUpperCase()}${changedRecommendation ? ' (changed!)' : ''}`;
  return { baseline, scenario, taxDeltaOld, taxDeltaNew, changedRecommendation, summary };
}

// ---------------------------------------------------------------------------
// (e) Multi-year snapshots
// ---------------------------------------------------------------------------

export function buildSnapshot(
  label: string,
  input: TaxpayerInput,
  comparison: TaxComparisonResult,
  risk: NoticeRiskReport,
  form: string
): TaxSnapshot {
  const rec = comparison[comparison.recommended];
  return {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    label: label.trim() || 'Untitled snapshot',
    ay: input.era === 'TY_2026_27_ACT_2025' ? 'TY 2026-27 (2025 Act)' : 'AY 2026-27 (1961 Act)',
    savedAt: new Date().toISOString(),
    regime: comparison.recommended,
    form,
    totalTaxableIncome: rec.totalTaxableIncome,
    totalTaxPayable: rec.totalTaxPayable,
    netPayableOrRefund: rec.netPayableOrRefund,
    noticeRisk: risk.level,
  };
}
