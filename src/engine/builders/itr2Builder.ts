import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import {
  PLACEHOLDER_BANK_ROW,
  bankDetailRow,
  bflaNoBfRow,
  bflaRow,
  buildPersonalInfo,
  buildVerification,
  creationInfo,
  incCylaRow,
  selectRefundBank,
} from './shared';

export function buildITR2JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const optOutNew = comparison.recommended === 'old' ? 'Y' : 'N';
  const netSalary = Math.max(0, Math.round(input.grossSalary - rec.standardDeduction - rec.hraExemption));
  const hpIncome = Math.round(
    comparison.recommended === 'new'
      ? Math.max(0, input.netHousePropertyIncome)
      : Math.max(-200_000, input.netHousePropertyIncome)
  );
  const stcg20 = Math.round(Math.max(0, input.stcg111A));
  const ltcg125 = Math.round(Math.max(0, input.ltcg112A + input.otherCapitalGains));
  const vdaGain = Math.round(Math.max(0, input.vdaNetGain));
  const totalCG = stcg20 + ltcg125 + vdaGain;
  const othSrc = Math.round(Math.max(0, input.otherSourcesInterest + input.dividends + input.foreignIncome));
  const totalTI = netSalary + Math.max(0, hpIncome) + totalCG + othSrc;
  const curYrLoss = hpIncome < 0 ? Math.abs(hpIncome) : 0;
  const balAfterLoss = Math.max(0, totalTI - curYrLoss);
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);

  const city = input.addressProfile?.city?.trim();
  const bank = selectRefundBank(input);

  const resStatus = input.residency === 'NRI' ? 'NRI' : 'RES';

  return {
    ITR: {
      ITR2: {
        CreationInfo: creationInfo(city, today),
        Form_ITR2: {
          FormName: 'ITR-2',
          Description: 'For Individuals and HUFs not having income from profits and gains of business or profession',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PartA_GEN1: {
          PersonalInfo: buildPersonalInfo(input),
          FilingStatus: {
            ReturnFileSec: 11,
            OptOutNewTaxRegime: optOutNew,
            SeventhProvisio139: 'N',
            ResidentialStatus: resStatus,
            HeldUnlistedEqShrPrYrFlg: input.hasUnlistedShares ? 'Y' : 'N',
            FiiFpiFlag: 'N',
            ItrFilingDueDate: '2026-07-31',
          },
        },
        ScheduleCYLA: {
          STCG20Per: incCylaRow(stcg20),
          STCG30Per: incCylaRow(0),
          STCGAppRate: incCylaRow(0),
          STCGDTAARate: incCylaRow(0),
          LTCG12_5Per: incCylaRow(ltcg125),
          LTCGDTAARate: incCylaRow(0),
          TotalCurYr: { TotHPlossCurYr: curYrLoss, TotOthSrcLossNoRaceHorse: 0 },
          TotalLossSetOff: { TotHPlossCurYrSetoff: curYrLoss, TotOthSrcLossNoRaceHorseSetoff: 0 },
          LossRemAftSetOff: { BalHPlossCurYrAftSetoff: 0, BalOthSrcLossNoRaceHorseAftSetoff: 0 },
        },
        ScheduleBFLA: {
          Salary: bflaNoBfRow(netSalary),
          STCG20Per: bflaRow(stcg20),
          STCG30Per: bflaRow(0),
          STCGAppRate: bflaRow(0),
          STCGDTAARate: bflaRow(0),
          LTCG12_5Per: bflaRow(ltcg125),
          LTCGDTAARate: bflaRow(0),
          IncomeOfCurrYrAftCYLABFLA: balAfterLoss,
          TotalBFLossSetOff: { TotBFLossSetoff: 0 },
        },
        'PartB-TI': {
          Salaries: netSalary,
          IncomeFromHP: Math.max(0, hpIncome),
          CapGain: {
            ShortTerm: {
              ShortTerm20Per: stcg20,
              ShortTerm30Per: 0,
              ShortTermAppRate: 0,
              ShortTermSplRateDTAA: 0,
              TotalShortTerm: stcg20,
            },
            LongTerm: {
              LongTerm12_5Per: ltcg125,
              LongTermSplRateDTAA: 0,
              TotalLongTerm: ltcg125,
            },
            ShortTermLongTermTotal: stcg20 + ltcg125,
            CapGains30Per115BBH: vdaGain,
            TotalCapGains: totalCG,
          },
          IncFromOS: {
            OtherSrcThanOwnRaceHorse: othSrc,
            IncChargblSplRate: 0,
            FromOwnRaceHorse: 0,
            TotIncFromOS: othSrc,
          },
          TotalTI: totalTI,
          CurrentYearLoss: curYrLoss,
          BalanceAfterSetoffLosses: balAfterLoss,
          BroughtFwdLossesSetoff: 0,
          GrossTotalIncome: balAfterLoss,
          IncChargeTaxSplRate111A112: totalCG,
          DeductionsUnderScheduleVIA: Math.round(rec.chapterVIADeductions),
          TotalIncome: Math.round(rec.totalTaxableIncome),
          IncChargeableTaxSplRates: totalCG,
          NetAgricultureIncomeOrOtherIncomeForRate: Math.round(Math.max(0, input.agriculturalIncome)),
          AggregateIncome: Math.round(rec.normalTaxableIncome),
          LossesOfCurrentYearCarriedFwd: 0,
          DeemedIncomeUs115JC: 0,
        },
        PartB_TTI: {
          TaxPayDeemedTotIncUs115JC: 0,
          Surcharge: 0,
          HealthEduCess: 0,
          TotalTaxPayablDeemedTotInc: 0,
          ComputationOfTaxLiability: {
            TaxPayableOnTI: {
              TaxAtNormalRatesOnAggrInc: Math.round(rec.normalSlabTax),
              TaxAtSpecialRates: Math.round(rec.specialRateTax),
              RebateOnAgriInc: 0,
              TaxPayableOnTotInc: Math.round(rec.normalSlabTax + rec.specialRateTax),
            },
            Rebate87A: Math.round(rec.rebate),
            TaxPayableOnRebate: Math.round(rec.taxAfterRebate),
            Surcharge25ofSI: 0,
            SurchargeOnAboveCrore: Math.round(rec.surcharge),
            Surcharge25ofSIBeforeMarginal: 0,
            SurchargeOnAboveCroreBeforeMarginal: Math.round(rec.surcharge),
            TotalSurcharge: Math.round(rec.surcharge),
            EducationCess: Math.round(rec.cess),
            GrossTaxLiability: Math.round(rec.totalTaxPayable),
            GrossTaxPayable: Math.round(rec.totalTaxPayable),
            CreditUS115JD: 0,
            TaxPayAfterCreditUs115JD: Math.round(rec.totalTaxPayable),
            NetTaxLiability: Math.round(rec.totalTaxPayable),
            IntrstPay: {
              IntrstPayUs234A: 0,
              IntrstPayUs234B: 0,
              IntrstPayUs234C: 0,
              LateFilingFee234F: 0,
              TotalIntrstPay: 0,
            },
            AggregateTaxInterestLiability: Math.round(rec.totalTaxPayable),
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
              BankDtlsFlag: 'Y',
              AddtnlBankDetails: [bank ? bankDetailRow(bank) : PLACEHOLDER_BANK_ROW],
            },
          },
          AssetOutIndiaFlag: input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange ? 'YES' : 'NO',
        },
        Verification: buildVerification(input, city),
      },
    },
  };
}
