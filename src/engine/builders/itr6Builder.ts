import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import { PLACEHOLDER_BANK_ROW, bankDetailRow, creationInfo, selectRefundBank } from './shared';
import {
  buildCompanyBS,
  buildCompanyBSIndAS,
  buildCompanyPL,
  buildCompanyPLIndAS,
  buildCorpScheduleBP,
  buildEntityPartBTI,
  entityBookFigures,
  entityIncomeHeads,
  orgAddress,
} from './entityCommon';

/** Verification signatory PAN must be an individual PAN (4th char 'P'). */
const SIGNATORY_PAN_PLACEHOLDER = 'AAAPA1234A';
const MAT_RATE = 0.15;

export function buildITR6JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const fig = entityBookFigures(input);
  const h = entityIncomeHeads(input, comparison);
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);

  const city = input.addressProfile?.city?.trim();
  const bank = selectRefundBank(input);
  const cin = input.entityProfile?.cin?.trim().toUpperCase();
  const matBookProfit = Math.round(input.entityProfile?.matBookProfit ?? 0);
  const matTax = matBookProfit > 0 ? Math.round(matBookProfit * MAT_RATE) : 0;
  const matCess = Math.round(matTax * 0.04);

  // ITR-6's BankAccountDtls AccountType enum has no SB; companies hold current accounts.
  const bankRow = () => {
    const row = bank ? bankDetailRow(bank) : { ...PLACEHOLDER_BANK_ROW };
    if (row.AccountType === 'SB') row.AccountType = 'CA';
    return row;
  };

  return {
    ITR: {
      ITR6: {
        CreationInfo: creationInfo(city, today),
        Form_ITR6: {
          FormName: 'ITR-6',
          Description: 'For Companies other than those claiming exemption u/s 11',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PartA_GEN1: {
          OrgFirmInfo: {
            AssesseeName: { SurNameOrOrgName: (input.fullName || 'COMPANY').slice(0, 125) },
            PAN: (input.pan || 'AAACS1234C').toUpperCase(),
            ...(cin && /^[A-Z0-9]{21}$/.test(cin) ? { CINissuedByMCA: cin } : {}),
            Address: orgAddress(input),
            DateOFFormOrIncorp: input.entityProfile?.dateOfIncorporation || '2020-01-01',
            StatusOrCompanyType: '7',
            DomesticCompFlg: 'Y',
          },
          FilingStatus: {
            ReturnFileSec: { IncomeTaxSec: 11 },
            ResidentialStatus: 'RES',
            FinancialStmtFlag: 'Y',
            UnderLiquidation: 'N',
            FiiFpiFlag: 'N',
            Sec581AFlag: 'N',
            AsseseeRepFlg: 'N',
            StartUpDPIITFlag: 'N',
            ItrFilingDueDate: '2026-10-31',
            ifMSME: 'N',
          },
        },
        PartA_GEN2For6: {
          LiableSec44AAflg: 'Y',
          IncDclrdUs: 'N',
          LiableSec44ABflg: comparison.taxAuditRequired ? 'Y' : 'N',
          LiableSec92Eflg: 'N',
          HoldingStatus: { NatOfCompFlg: '4' },
          NatureOfComp: {
            PubSectCompUs2_36AFlg: 'N',
            RBICompFlg: 'N',
            CompLes40PercSharGovRBIFlg: 'N',
            BankCompUs5Flg: 'N',
            SchedBankOfRBIActFlg: 'N',
            CompWithIRDARegisterFlg: 'N',
            NonBankFIICompFlg: 'N',
            CompanyUnlistedFlag: 'Y',
          },
          NatOfBus: {
            NatureOfBusiness: [{ Code: '21001', TradeName1: 'BUSINESS', Description: 'Business or profession' }],
          },
        },
        PARTA_BSFor6FrmAY13: buildCompanyBS(input),
        PARTA_BSIndAS: buildCompanyBSIndAS(),
        PARTA_PL: buildCompanyPL(fig),
        PARTA_PLIndAS: buildCompanyPLIndAS(),
        CorpScheduleBP: buildCorpScheduleBP(fig, 'company'),
        ...(matBookProfit > 0
          ? {
              ScheduleMAT: {
                PLAcntPrepSchedVICompAct: '1',
                PLAcntPrepAsperAGM: '1',
                ProfAfterTaxPLAcnt: matBookProfit,
                Additions: {
                  ITPaidInclDefTax: 0,
                  ResvrNo33AC: 0,
                  ProvUncertainLiab: 0,
                  ProvLossOfSubsComp: 0,
                  DividendPaidOrProposed: 0,
                  ExpendExempIncUs10s: 0,
                  ExpAopBoi: 0,
                  ExpClauseFb: 0,
                  NotLossClauseFc: 0,
                  NotLossUs115bbf: 0,
                  DepreciatAttribToRevalAsset: 0,
                  GainClauseK: 0,
                  Others: 0,
                  TotAdditions: 0,
                },
                Deducts: {
                  AmtWithdrawFromResvrIfCredPL: 0,
                  IncExempIncUs10s: 0,
                  AmtWithdrawFromResvrIfCredPLNoAttrib: 0,
                  ShareIncAopBoi: 0,
                  IncClauseiid: 0,
                  NotGainClauseiie: 0,
                  LossTrnsClauseiif: 0,
                  UnAbsorbedDepreciat: 0,
                  ProSickIndustryOrExcedAccumLos: 0,
                  Others: 0,
                  TotDeducts: 0,
                },
                BookProfUs115JB: matBookProfit,
                DeemedTotalIncUs115JB: matBookProfit,
                DeemedTotalIncUs115JBIFSC: 0,
                DeemedTotalIncUs115JBOther: matBookProfit,
                TaxPayableUs115JB: matTax + matCess,
              },
            }
          : {}),
        'PartB-TI': buildEntityPartBTI(input, comparison, h, 'company'),
        PartB_TTI: {
          ComputationOfTaxLiability: {
            TaxPayableOnDeemedTI: {
              TaxDeemedTISec115JB: matTax,
              Surcharge: 0,
              EducationCess: matCess,
              TotalTax: matTax + matCess,
            },
            TaxPayableOnTI: {
              TaxAtNormalRates: Math.round(rec.normalSlabTax),
              TaxAtSpecialRates: Math.round(rec.specialRateTax),
              TaxPayableOnTotInc: Math.round(rec.normalSlabTax + rec.specialRateTax),
              Surcharge25ofSI: 0,
              SurchargeOnTaxPayable: Math.round(rec.surcharge),
              TotalSurcharge: Math.round(rec.surcharge),
              EducationCess: Math.round(rec.cess),
              GrossTaxLiability: Math.round(rec.totalTaxPayable),
            },
            GrossTaxPayable: Math.round(rec.totalTaxPayable),
            TaxRelief: { Section90: 0, Section91: 0, TotTaxRelief: 0 },
            NetTaxLiability: Math.round(rec.totalTaxPayable),
            IntrstPay: { IntrstPayUs234A: 0, IntrstPayUs234B: 0, IntrstPayUs234C: 0, LateFilingFee234F: 0, TotalIntrstPay: 0 },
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
              AddtnlBankDetails: [bankRow()],
            },
          },
          AssetOutsideIndiaFlg: input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange ? 'YES' : 'NO',
        },
        Verification: {
          Declaration: {
            AssesseeVerName: (input.fullName || 'DIRECTOR').toUpperCase().slice(0, 125),
            FatherName: (input.addressProfile?.fatherName?.trim() || 'FATHER NAME').toUpperCase(),
            AssesseeVerPAN: SIGNATORY_PAN_PLACEHOLDER,
            Capacity: 'PO',
            Place: city ? city.toUpperCase() : 'BENGALURU',
            Date: today,
          },
        },
      },
    },
  };
}
