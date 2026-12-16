import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import {
  PLACEHOLDER_BANK_ROW,
  bankDetailRow,
  buildPersonalInfo,
  buildVerification,
  creationInfo,
  selectRefundBank,
} from './shared';

const CAP_44AD_TURNOVER = 30_000_000; // schema GrsTotalTrnOver ceiling (3 Cr)
const CAP_44ADA_RECEIPTS = 7_500_000; // schema GrsReceipt ceiling (75 L)

export function buildITR4JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const optOld = comparison.recommended === 'old';
  const netSalary = Math.max(0, Math.round(input.grossSalary - rec.standardDeduction - rec.hraExemption));
  const hpIncome = Math.round(
    optOld ? Math.max(-200_000, input.netHousePropertyIncome) : Math.max(0, input.netHousePropertyIncome)
  );
  const othSrc = Math.round(Math.max(0, input.otherSourcesInterest + input.dividends + input.foreignIncome));

  // Presumptive deemed income: 44AD = 8% of cash receipts + 6% of non-cash; 44ADA = 50% of receipts.
  const is44AD = input.businessMode === 'presumptive_44ad';
  const is44ADA = input.businessMode === 'presumptive_44ada';
  const turnover = Math.min(CAP_44AD_TURNOVER, Math.round(Math.max(0, input.businessTurnover)));
  const cashShare = Math.min(100, Math.max(0, input.cashReceiptsPercent));
  const cashTurnover = Math.round((turnover * cashShare) / 100);
  const nonCashTurnover = turnover - cashTurnover;
  const inc44AD8 = Math.round(cashTurnover * 0.08);
  const inc44AD6 = Math.round(nonCashTurnover * 0.06);
  const deemed44AD = is44AD ? inc44AD8 + inc44AD6 : 0;
  const receipts44ADA = Math.min(CAP_44ADA_RECEIPTS, Math.round(Math.max(0, input.businessTurnover)));
  const deemed44ADA = is44ADA ? Math.round(receipts44ADA * 0.5) : 0;
  const deemedTotal = deemed44AD + deemed44ADA;
  // Declared presumptive income: what the engine taxed (UI sets businessNetProfit to the deemed figure).
  const declaredBP = Math.round(Math.max(0, input.businessNetProfit)) || deemedTotal;

  const grossTotIncome = netSalary + hpIncome + declaredBP + othSrc;
  const ltcg112AExempt = Math.min(125_000, Math.max(0, Math.round(input.ltcg112A)));
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);

  const city = input.addressProfile?.city?.trim();
  const bank = selectRefundBank(input);

  // Chapter VI-A split, mirroring the engine's caps (old regime; new regime keeps only 80CCD(2)).
  const cap80C = Math.min(150_000, Math.max(0, Math.round(input.sec80C_123)));
  const cap80D =
    Math.min(Math.max(0, Math.round(input.sec80D_126_self)), input.age === 'under_60' ? 25_000 : 50_000) +
    Math.min(Math.max(0, Math.round(input.sec80D_126_parents)), input.parentsSeniorCitizen ? 50_000 : 25_000);
  const cap80CCD1B = Math.min(50_000, Math.max(0, Math.round(input.sec80CCD1B_npsSelf)));
  const empNps = Math.max(0, Math.round(input.sec80CCD2_employerNps));
  const donations = Math.max(0, Math.round(input.sec80G_donations));
  const otherDed = Math.max(0, Math.round(input.otherOldDeductions));
  const totalVIA = Math.round(rec.chapterVIADeductions);

  const usrVIA = {
    Section80C: Math.max(0, Math.round(input.sec80C_123)),
    Section80CCC: 0,
    Section80CCDEmployeeOrSE: 0,
    Section80CCD1B: Math.max(0, Math.round(input.sec80CCD1B_npsSelf)),
    Section80CCDEmployer: empNps,
    Section80D: Math.max(0, Math.round(input.sec80D_126_self)) + Math.max(0, Math.round(input.sec80D_126_parents)),
    Section80DD: 0,
    Section80DDB: 0,
    Section80E: 0,
    Section80G: donations,
    Section80GG: 0,
    Section80GGC: 0,
    Section80U: 0,
    Section80TTA: 0,
    Section80TTB: 0,
    AnyOthSec80CCH: otherDed,
    TotalChapVIADeductions:
      Math.max(0, Math.round(input.sec80C_123)) +
      Math.max(0, Math.round(input.sec80CCD1B_npsSelf)) +
      empNps +
      Math.max(0, Math.round(input.sec80D_126_self)) +
      Math.max(0, Math.round(input.sec80D_126_parents)) +
      donations +
      otherDed,
  };

  const allowedVIA = optOld
    ? {
        Section80C: cap80C,
        Section80CCC: 0,
        Section80CCDEmployeeOrSE: 0,
        Section80CCD1B: cap80CCD1B,
        Section80CCDEmployer: empNps,
        Section80D: cap80D,
        Section80DD: 0,
        Section80DDB: 0,
        Section80E: 0,
        Section80G: donations,
        Section80GG: 0,
        Section80GGC: 0,
        Section80U: 0,
        Section80TTA: 0,
        Section80TTB: 0,
        AnyOthSec80CCH: otherDed,
        TotalChapVIADeductions: totalVIA,
      }
    : {
        Section80C: 0,
        Section80CCC: 0,
        Section80CCDEmployeeOrSE: 0,
        Section80CCD1B: 0,
        Section80CCDEmployer: totalVIA,
        Section80D: 0,
        Section80DD: 0,
        Section80DDB: 0,
        Section80E: 0,
        Section80G: 0,
        Section80GG: 0,
        Section80GGC: 0,
        Section80U: 0,
        Section80TTA: 0,
        Section80TTB: 0,
        AnyOthSec80CCH: 0,
        TotalChapVIADeductions: totalVIA,
      };

  const scheduleBP = {
    ...(is44AD
      ? {
          NatOfBus44AD: [{ NameOfBusiness: 'BUSINESS', CodeAD: '21001', Description: 'Business (44AD presumptive)' }],
          PersumptiveInc44AD: {
            GrsTotalTrnOver: turnover,
            GrsTrnOverBank: nonCashTurnover,
            GrsTotalTrnOverInCash: cashTurnover,
            PersumptiveInc44AD6Per: inc44AD6,
            PersumptiveInc44AD8Per: inc44AD8,
            TotPersumptiveInc44AD: deemed44AD,
          },
        }
      : {}),
    ...(is44ADA
      ? {
          NatOfBus44ADA: [
            { NameOfBusiness: 'PROFESSION', CodeADA: '16001', Description: 'Profession (44ADA presumptive)' },
          ],
          PersumptiveInc44ADA: { GrsReceipt: receipts44ADA, TotPersumptiveInc44ADA: deemed44ADA },
        }
      : {}),
    PersumptiveInc44AE: {
      TotPersumInc44AE: 0,
      TotalPersumptiveInc: declaredBP,
      IncChargeableUnderBus: declaredBP,
    },
  };

  return {
    ITR: {
      ITR4: {
        CreationInfo: creationInfo(city, today),
        Form_ITR4: {
          FormName: 'ITR-4',
          Description: 'Sugam - presumptive income for resident Individuals, HUFs and Firms',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PersonalInfo: {
          ...(buildPersonalInfo(input) as Record<string, unknown>),
          EmployerCategory: Math.round(input.grossSalary) > 0 ? 'OTH' : 'NA',
        },
        FilingStatus: {
          ReturnFileSec: 11,
          Form10IEAEarlierAYOldRegime: optOld ? 'Y' : 'NA',
          F10IEACurrAYOldRegime: optOld ? 'Y' : 'N',
          SeventhProvisio139: 'N',
          AsseseeRepFlg: 'N',
          ItrFilingDueDate: '2026-08-31',
        },
        IncomeDeductions: {
          IncomeFromBusinessProf: declaredBP,
          GrossSalary: Math.round(Math.max(0, input.grossSalary)),
          ...(rec.hraExemption > 0
            ? { AllwncExemptUs10: { TotalAllwncExemptUs10: Math.round(rec.hraExemption) } }
            : {}),
          NetSalary: Math.round(Math.max(0, input.grossSalary) - rec.hraExemption),
          DeductionUs16: Math.round(rec.standardDeduction),
          IncomeFromSal: netSalary,
          TotalIncomeChargeableUnHP: hpIncome,
          IncomeOthSrc: othSrc,
          GrossTotIncome: grossTotIncome,
          GrossTotIncomeIncLTCG112A: grossTotIncome + ltcg112AExempt,
          UsrDeductUndChapVIA: usrVIA,
          DeductUndChapVIA: allowedVIA,
          TotalIncome: Math.round(rec.totalTaxableIncome),
        },
        ScheduleBP: scheduleBP,
        TaxComputation: {
          TotalTaxPayable: Math.round(rec.normalSlabTax + rec.specialRateTax),
          Rebate87A: Math.round(rec.rebate),
          TaxPayableOnRebate: Math.round(rec.taxAfterRebate),
          EducationCess: Math.round(rec.cess),
          GrossTaxLiability: Math.round(rec.totalTaxPayable),
          NetTaxLiability: Math.round(rec.totalTaxPayable),
          IntrstPay: { IntrstPayUs234A: 0, IntrstPayUs234B: 0, IntrstPayUs234C: 0, LateFilingFee234F: 0 },
          TotTaxPlusIntrstPay: Math.round(rec.totalTaxPayable),
        },
        TaxPaid: {
          TaxesPaid: {
            AdvanceTax: Math.round(input.advanceTaxPaid),
            TDS: Math.round(input.tdsTotal + input.vdaTds194S),
            TCS: 0,
            SelfAssessmentTax: Math.round(input.selfAssessmentTaxPaid),
            TotalTaxesPaid: Math.round(rec.taxesAlreadyPaid),
          },
          BalTaxPayable: Math.round(balTaxPayable),
        },
        Refund: {
          RefundDue: Math.round(refundDue),
          BankAccountDtls: {
            AddtnlBankDetails: [bank ? bankDetailRow(bank) : PLACEHOLDER_BANK_ROW],
          },
        },
        Verification: buildVerification(input, city),
      },
    },
  };
}
