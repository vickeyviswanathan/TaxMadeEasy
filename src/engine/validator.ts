import type { CBDTDefectCategory, TaxpayerInput } from '../rules/types';
import type { TaxComparisonResult } from './tax';
import type { ITRRoutingDecision } from './itrRouter';

export interface ValidationFinding {
  id: string;
  category: CBDTDefectCategory;
  title: string;
  detail: string;
  action: string;
  sectionRef: string;
}

export interface NoticeRiskReport {
  score: number;
  maxScore: number;
  level: 'LOW' | 'MEDIUM' | 'HIGH';
  triggers: string[];
  findings: ValidationFinding[];
}

export function runCBDTAndNoticeChecks(
  input: TaxpayerInput,
  comparison: TaxComparisonResult,
  routing: ITRRoutingDecision
): NoticeRiskReport {
  const findings: ValidationFinding[] = [];
  const triggers: string[] = [];
  let riskScore = 0;
  const maxScore = 16;

  const recommended = comparison[comparison.recommended];

  // 1. Category A — Hard Blocking Checks
  if (input.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(input.pan.trim().toUpperCase())) {
    findings.push({
      id: 'CAT-A-PAN-FORMAT',
      category: 'A',
      title: 'Invalid PAN Format',
      detail: `PAN "${input.pan}" does not match CBDT regex [A-Z]{5}[0-9]{4}[A-Z].`,
      action: 'Fix PAN before generating ITR JSON — portal will reject upload.',
      sectionRef: 'CBDT Schema Pattern / Category A',
    });
  }

  if (input.sec80C_123 > 150_000 && comparison.recommended === 'old') {
    findings.push({
      id: 'CAT-A-80C-CAP',
      category: 'A',
      title: 'Section 80C / 123 Claim Exceeds ₹1.5L Cap',
      detail: `Claimed ₹${input.sec80C_123.toLocaleString('en-IN')}; engine automatically capped at ₹1,50,000.`,
      action: 'Verify proof totals; only ₹1,50,000 is admissible in Schedule 80C/123.',
      sectionRef: input.era === 'TY_2026_27_ACT_2025' ? 'Section 123 (Sch. XV)' : 'Section 80C',
    });
  }

  // 2. Category B — AIS / Form 26AS Mismatches (Notice Risk weight: 3)
  const aisDiffs: string[] = [];
  if (input.aisSalary !== undefined && Math.abs(input.aisSalary - input.grossSalary) > 1000) {
    aisDiffs.push(`Salary: AIS ₹${input.aisSalary.toLocaleString('en-IN')} vs Reported ₹${input.grossSalary.toLocaleString('en-IN')}`);
  }
  if (input.aisInterest !== undefined && Math.abs(input.aisInterest - input.otherSourcesInterest) > 500) {
    aisDiffs.push(`Interest: AIS ₹${input.aisInterest.toLocaleString('en-IN')} vs Reported ₹${input.otherSourcesInterest.toLocaleString('en-IN')}`);
  }
  if (input.aisDividends !== undefined && Math.abs(input.aisDividends - input.dividends) > 500) {
    aisDiffs.push(`Dividends: AIS ₹${input.aisDividends.toLocaleString('en-IN')} vs Reported ₹${input.dividends.toLocaleString('en-IN')}`);
  }
  const reportedCG = input.stcg111A + input.ltcg112A + input.otherCapitalGains;
  if (input.aisCapitalGains !== undefined && Math.abs(input.aisCapitalGains - reportedCG) > 1000) {
    aisDiffs.push(`Capital Gains: AIS ₹${input.aisCapitalGains.toLocaleString('en-IN')} vs Reported ₹${reportedCG.toLocaleString('en-IN')}`);
  }
  if (input.form26asTds !== undefined && Math.abs(input.form26asTds - (input.tdsTotal + input.vdaTds194S)) > 100) {
    aisDiffs.push(`TDS Credit: Form 26AS ₹${input.form26asTds.toLocaleString('en-IN')} vs Claimed ₹${(input.tdsTotal + input.vdaTds194S).toLocaleString('en-IN')}`);
  }

  if (aisDiffs.length > 0) {
    riskScore += 3;
    triggers.push('143(1)(a) adjustment / AIS-26AS mismatch');
    findings.push({
      id: 'CAT-B-AIS-MISMATCH',
      category: 'B',
      title: 'AIS / Form 26AS Mismatch Detected',
      detail: aisDiffs.join(' | '),
      action: 'Either align ITR figures with AIS/26AS OR submit AIS feedback on incometax.gov.in before filing to prevent a 143(1)(a) demand.',
      sectionRef: 'Section 143(1)(a) / CBDT Category B',
    });
  }

  // 3. Category B — Foreign Crypto × Schedule FA Intersection (White-space check!)
  if (input.usesForeignCryptoExchange && input.residency === 'ROR') {
    riskScore += 3;
    triggers.push('Schedule VDA + Schedule FA dual disclosure (Black Money Act risk)');
    findings.push({
      id: 'CAT-B-CRYPTO-FA-DUAL',
      category: 'B',
      title: 'Foreign Crypto Exchange Triggers BOTH Schedule VDA & Schedule FA',
      detail: 'As an ROR holding crypto on a foreign exchange (e.g., Binance/Bybit/Coinbase), you must report trades in Schedule VDA AND account custody in Schedule FA.',
      action: `File ${routing.form} with Schedule VDA + Schedule FA (peak & closing balances). Omitting Schedule FA carries up to ₹10,00,000/year penalty under Black Money Act Sec 43.`,
      sectionRef: 'Section 115BBH + Black Money Act Sec 43',
    });
  } else if (input.hasForeignAssetsOrIncome || input.vdaNetGain > 0 || input.vdaLoss > 0) {
    riskScore += 3;
    triggers.push('Schedule FA / VDA high-scrutiny schedule');
  }

  // 4. VDA Loss Set-Off Guardrail
  if (input.vdaLoss > 0) {
    findings.push({
      id: 'CAT-D-VDA-LOSS-NO-SETOFF',
      category: 'D',
      title: 'Crypto / VDA Losses Cannot Be Set Off',
      detail: `Recorded ₹${input.vdaLoss.toLocaleString('en-IN')} in VDA losses. Indian tax law prohibits setting off VDA losses against any other income or even other coins, and prohibits carry-forward.`,
      action: 'Do not net VDA losses against gains; report positive transfers at 30% + 4% cess in Schedule VDA.',
      sectionRef: 'Section 115BBH(2)(b)',
    });
  }

  // 5. Category B — Tax Audit Check (Sec 44AB / Sec 63)
  if (comparison.taxAuditRequired) {
    riskScore += 2;
    triggers.push('Tax Audit (3CA/3CB-3CD) mandatory u/s 44AB / Sec 63');
    findings.push({
      id: 'CAT-B-TAX-AUDIT',
      category: 'B',
      title: 'Tax Audit Required Before ITR-3 Filing',
      detail: `Business + F&O turnover (₹${comparison.totalBusinessAndFoTurnover.toLocaleString('en-IN')}) exceeds ₹${(comparison.effectiveAuditThreshold / 10_000_000).toFixed(0)} Cr threshold.`,
      action: 'Have a practising CA upload Form 3CA/3CB-3CD on the portal before submitting ITR-3, otherwise CPC will mark the return defective u/s 139(9).',
      sectionRef: input.era === 'TY_2026_27_ACT_2025' ? 'Section 63' : 'Section 44AB',
    });
  }

  // 6. Category D — Missing Mandatory Supporting Forms
  if (comparison.recommended === 'old' && (routing.form === 'ITR-3' || routing.form === 'ITR-4') && !input.filedForm10IEA) {
    findings.push({
      id: 'CAT-D-FORM-10IEA',
      category: 'D',
      title: 'Form 10-IEA Required to Opt Into Old Regime',
      detail: `Business/profession filers (${routing.form}) must file Form 10-IEA on or before the due date to opt out of the default New Regime.`,
      action: 'File Form 10-IEA on incometax.gov.in first and enter its acknowledgement number in the ITR.',
      sectionRef: input.era === 'TY_2026_27_ACT_2025' ? 'Section 202(4)' : 'Section 115BAC(6)',
    });
  }

  if (input.foreignTaxPaid > 0 && !input.filedForm67) {
    findings.push({
      id: 'CAT-D-FORM-67',
      category: 'D',
      title: 'Form 67 Required for Foreign Tax Credit (Schedule TR)',
      detail: `Claiming ₹${input.foreignTaxPaid.toLocaleString('en-IN')} Foreign Tax Credit without Form 67 triggers automatic CPC disallowance.`,
      action: 'Submit Form 67 on the e-Filing portal before uploading the ITR JSON.',
      sectionRef: 'Rule 128 / CBDT Category D',
    });
  }

  // 7. Additional Notice-Risk Scoring Factors (matching Notice Mitra heuristic weights)
  if (recommended.netPayableOrRefund < -100_000) {
    riskScore += 2;
    triggers.push('Large refund (>₹1L) — higher 143(1) verification');
  }
  if (input.highValueTxnFlag) {
    riskScore += 2;
    triggers.push('High-value SFT transaction (property/card/remittance)');
  }
  if (recommended.chapterVIADeductions > 250_000 && comparison.recommended === 'old') {
    riskScore += 1;
    triggers.push('High Chapter VI-A deductions (>₹2.5L) — retain proofs');
  }
  if (input.hasLateOrDefectiveHistory) {
    riskScore += 1;
    triggers.push('Prior late/revised/defective filing history');
  }

  const ratio = riskScore / maxScore;
  const level: 'LOW' | 'MEDIUM' | 'HIGH' = ratio >= 0.45 ? 'HIGH' : ratio >= 0.18 ? 'MEDIUM' : 'LOW';

  return {
    score: Math.min(riskScore, maxScore),
    maxScore,
    level,
    triggers,
    findings,
  };
}
