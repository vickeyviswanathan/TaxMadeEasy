import type { TaxpayerInput } from '../rules/types';
import type { TaxComparisonResult } from './tax';
import type { ITRRoutingDecision } from './itrRouter';
import type { NoticeRiskReport } from './validator';
import { BUILDERS } from './builders/registry';

// buildITR1JsonDraft moved to ./builders/itr1Builder (Phase 0 builder registry);
// re-exported here so existing imports keep working.
export { buildITR1JsonDraft } from './builders/itr1Builder';

export interface CAActionItem {
  priority: 'P0_BLOCKER' | 'P1_HIGH_VALUE' | 'P2_PRE_FILING' | 'P3_ADVISORY';
  title: string;
  why: string;
  howToExecute: string;
}

export interface ManualFilingRow {
  schedule: string;
  field: string;
  amountOrValue: string;
  note: string;
}

export interface CAAdvisoryPack {
  headline: string;
  actions: CAActionItem[];
  manualFilingSheet: ManualFilingRow[];
  itr1JsonDraft: Record<string, unknown> | null;
  itr2JsonDraft: Record<string, unknown> | null;
  /** Registry-built draft for the routed form, whichever form that is (null when no builder is registered). */
  itrJsonDraft: Record<string, unknown> | null;
  aiExplanationPrompt: string;
}

const inr = (n: number): string => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function buildCAAdvisoryPack(
  input: TaxpayerInput,
  comparison: TaxComparisonResult,
  routing: ITRRoutingDecision,
  risk: NoticeRiskReport
): CAAdvisoryPack {
  const rec = comparison[comparison.recommended];
  const actions: CAActionItem[] = [];

  // 1. Surface Category A blockers first
  for (const f of risk.findings.filter(x => x.category === 'A')) {
    actions.push({
      priority: 'P0_BLOCKER',
      title: f.title,
      why: f.detail,
      howToExecute: f.action,
    });
  }

  // 2. Regime recommendation (individuals/HUF) or entity tax-rate note (ITR-5/6/7)
  const isEntity = input.taxpayerType === 'firm_llp' || input.taxpayerType === 'company' || input.taxpayerType === 'trust_aop';
  if (isEntity) {
    const entityNote =
      input.taxpayerType === 'firm_llp'
        ? 'Partnership firms/LLPs pay a flat 30% on total income (+12% surcharge above ₹1 Cr, +4% cess). There is no old/new regime choice.'
        : input.taxpayerType === 'company'
          ? 'Domestic companies pay 25% (gross receipts ≤ ₹400 Cr) or 30%, plus surcharge/cess; MAT u/s 115JB (15% of book profit) applies if higher. The 22% u/s 115BAA election is not modeled in this workbench.'
          : 'Trusts/AOPs are taxed at the Maximum Marginal Rate (30%) in this workbench — a simplification of the Sec 161/164 slab-vs-MMR analysis. Verify the correct basis with your CA.';
    actions.push({
      priority: 'P1_HIGH_VALUE',
      title: 'Entity tax rate applied — no regime comparison',
      why: entityNote,
      howToExecute: rec.ruleTrace.length > 0 ? rec.ruleTrace.join(' ') : 'Review the computed liability in Part B-TTI of the export draft.',
    });
  } else {
    actions.push({
      priority: 'P1_HIGH_VALUE',
      title: `Choose ${comparison.recommended === 'new' ? 'New' : 'Old'} Tax Regime (saves ${inr(comparison.savings)})`,
      why: `New Regime tax is ${inr(comparison.new.totalTaxPayable)} vs Old Regime ${inr(comparison.old.totalTaxPayable)}.`,
      howToExecute:
        comparison.recommended === 'old'
          ? routing.form === 'ITR-3' || routing.form === 'ITR-4'
            ? 'File Form 10-IEA before due date, then select OptOutNewTaxRegime = Y in your ITR.'
            : 'Select "Opt out of New Tax Regime" directly inside the ITR filing form.'
          : 'Stay in the default New Tax Regime (no Form 10-IEA needed).',
    });
  }

  // 3. Missed deduction suggestions (CA mindset!)
  if (comparison.recommended === 'new' && input.grossSalary > 1_275_000 && input.sec80CCD2_employerNps === 0) {
    actions.push({
      priority: 'P1_HIGH_VALUE',
      title: 'Ask HR for Corporate NPS (Section 80CCD(2) / Section 124)',
      why: 'Employer NPS contribution (up to 14% of Basic+DA under New Regime) is one of the only deductions allowed in the New Regime.',
      howToExecute: 'Restructure CTC with HR before next payroll cycle to route up to 14% of Basic into Corporate NPS.',
    });
  }
  if (comparison.recommended === 'old' && input.sec80C_123 < 150_000) {
    actions.push({
      priority: 'P1_HIGH_VALUE',
      title: `Unused Section 80C / 123 Headroom: ${inr(150_000 - input.sec80C_123)}`,
      why: 'You are in the Old Regime and have not filled the ₹1.5L limit.',
      howToExecute: 'Top up PPF / ELSS / EPF before 31 March only if it matches your cash-flow goals (avoid locking into low-yield insurance).',
    });
  }

  // 4. Category B & D compliance actions
  for (const f of risk.findings.filter(x => x.category === 'B' || x.category === 'D')) {
    actions.push({
      priority: 'P2_PRE_FILING',
      title: `[CBDT Cat ${f.category}] ${f.title}`,
      why: f.detail,
      howToExecute: f.action,
    });
  }

  // 5. Net tax payable / refund action
  if (rec.netPayableOrRefund > 0) {
    actions.push({
      priority: 'P2_PRE_FILING',
      title: `Pay Self-Assessment Tax of ${inr(rec.netPayableOrRefund)} Before Uploading ITR`,
      why: `Total tax liability (${inr(rec.totalTaxPayable)}) exceeds prepaid TDS/Advance tax (${inr(rec.taxesAlreadyPaid)}).`,
      howToExecute: 'Go to incometax.gov.in → e-Pay Tax → Challan 280 (Minor Head 300), pay balance, and enter the BSR Code + Challan Serial No. in Schedule IT before submitting.',
    });
  } else if (rec.netPayableOrRefund < 0) {
    actions.push({
      priority: 'P3_ADVISORY',
      title: `Claim Refund of ${inr(Math.abs(rec.netPayableOrRefund))}`,
      why: `Prepaid taxes (${inr(rec.taxesAlreadyPaid)}) exceed total tax payable (${inr(rec.totalTaxPayable)}).`,
      howToExecute: 'Ensure your primary bank account is pre-validated on incometax.gov.in so CPC credits the refund without failure.',
    });
  }

  // Build Manual Filing Sheet (Schedule-by-Schedule Copy-Paste Guide)
  const sheet: ManualFilingRow[] = [
    { schedule: 'Form Selection', field: 'ITR Form & Regime', amountOrValue: `${routing.form} (${comparison.recommended.toUpperCase()} Regime)`, note: routing.reasons[0] || '' },
    { schedule: 'Schedule S', field: 'Gross Salary', amountOrValue: inr(input.grossSalary), note: `Std Deduction: ${inr(rec.standardDeduction)}${rec.hraExemption > 0 ? `, HRA: ${inr(rec.hraExemption)}` : ''}` },
    { schedule: 'Schedule HP', field: 'House Property Income/Loss', amountOrValue: inr(input.netHousePropertyIncome), note: `${input.housePropertyCount} property(ies)` },
    { schedule: 'Schedule OS', field: 'Interest + Dividends', amountOrValue: inr(input.otherSourcesInterest + input.dividends), note: 'Cross-check against AIS TIS values' },
  ];

  if (input.stcg111A > 0 || input.ltcg112A > 0 || input.otherCapitalGains > 0) {
    sheet.push({
      schedule: input.ltcg112A <= 125_000 && input.stcg111A === 0 && input.otherCapitalGains === 0 ? 'LTCG112A' : 'Schedule CG / 112A',
      field: 'Capital Gains (111A / 112A / Other)',
      amountOrValue: `STCG ${inr(input.stcg111A)} | LTCG ${inr(input.ltcg112A)} | Other ${inr(input.otherCapitalGains)}`,
      note: '112A exempt up to ₹1.25L; excess @ 12.5%',
    });
  }
  if (input.vdaNetGain > 0 || input.vdaLoss > 0) {
    sheet.push({
      schedule: 'Schedule VDA',
      field: 'Crypto / VDA Net Gain',
      amountOrValue: inr(input.vdaNetGain),
      note: `Flat 30% tax + 4% cess. Disallowed VDA loss: ${inr(input.vdaLoss)}. 194S TDS: ${inr(input.vdaTds194S)}`,
    });
  }
  if (input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange) {
    sheet.push({
      schedule: 'Schedule FA / FSI / TR',
      field: 'Foreign Assets & Income',
      amountOrValue: `Foreign Income ${inr(input.foreignIncome)} | FTC ${inr(input.foreignTaxPaid)}`,
      note: input.usesForeignCryptoExchange ? 'Include foreign crypto exchange accounts (peak & closing value)' : 'Report all foreign bank/equity/RSU holdings',
    });
  }
  sheet.push(
    { schedule: 'Schedule VI-A', field: 'Total Deductions', amountOrValue: inr(rec.chapterVIADeductions), note: comparison.recommended === 'old' ? '80C/123 + 80D/126 + NPS + 80G' : 'Employer NPS 80CCD(2)/124 only' },
    { schedule: 'Part B-TTI', field: 'Total Tax Payable (incl. Surcharge & 4% Cess)', amountOrValue: inr(rec.totalTaxPayable), note: `Rebate: ${inr(rec.rebate)} | Surcharge: ${inr(rec.surcharge)} | Cess: ${inr(rec.cess)}` },
    { schedule: 'Tax Paid', field: rec.netPayableOrRefund >= 0 ? 'Balance Tax to Pay' : 'Refund Due', amountOrValue: inr(Math.abs(rec.netPayableOrRefund)), note: `Prepaid TDS/Advance/SA Tax: ${inr(rec.taxesAlreadyPaid)}` }
  );

  const jsonDraft = BUILDERS[routing.form]?.(input, comparison) ?? null;
  const itr1JsonDraft = routing.form === 'ITR-1' ? jsonDraft : null;
  const itr2JsonDraft = routing.form === 'ITR-2' ? jsonDraft : null;

  const aiExplanationPrompt = [
    `Act as an Indian Chartered Accountant reviewing a pre-computed deterministic tax summary (do NOT recalculate slab math — use the exact verified numbers below):`,
    `- Era: ${input.era === 'TY_2026_27_ACT_2025' ? 'Tax Year 2026–27 (Income-tax Act, 2025)' : 'AY 2026–27 / FY 2025–26 (Income-tax Act, 1961)'}`,
    isEntity
      ? `- Recommended Form: ${routing.form} | Entity taxation (no regime choice): ${input.taxpayerType === 'firm_llp' ? 'flat 30% + surcharge/cess' : input.taxpayerType === 'company' ? '25%/30% corporate rate + MAT 115JB higher-of' : 'MMR 30% (simplified)'}`
      : `- Recommended Form: ${routing.form} | Recommended Regime: ${comparison.recommended.toUpperCase()} (saves ${inr(comparison.savings)})`,
    `- Taxable Income: ${inr(rec.totalTaxableIncome)} | Total Tax: ${inr(rec.totalTaxPayable)} | Prepaid: ${inr(rec.taxesAlreadyPaid)} | ${rec.netPayableOrRefund >= 0 ? 'Payable' : 'Refund'}: ${inr(Math.abs(rec.netPayableOrRefund))}`,
    `- Notice Risk: ${risk.level} (${risk.score}/${risk.maxScore}) — Triggers: ${risk.triggers.join('; ') || 'None'}`,
    `Explain in plain English: (1) any subtle compliance traps I should double-check before manually uploading on incometax.gov.in, and (2) legitimate ways to reduce next year's tax.`,
  ].join('\n');

  const headline = isEntity
    ? `File ${routing.form} · ${
        input.taxpayerType === 'firm_llp'
          ? 'Firm/LLP taxed at flat 30% + cess'
          : input.taxpayerType === 'company'
            ? 'Company taxed at 25%/30% (+ MAT u/s 115JB if higher)'
            : 'Trust/AOP taxed at MMR 30% (simplified)'
      } · Notice Risk: ${risk.level}`
    : `File ${routing.form} under ${comparison.recommended === 'new' ? 'New' : 'Old'} Regime` +
      (comparison.savings > 0 ? ` (saves ${inr(comparison.savings)})` : '') +
      ` · Notice Risk: ${risk.level}`;

  return {
    headline,
    actions,
    manualFilingSheet: sheet,
    itr1JsonDraft,
    itr2JsonDraft,
    itrJsonDraft: jsonDraft,
    aiExplanationPrompt,
  };
}
