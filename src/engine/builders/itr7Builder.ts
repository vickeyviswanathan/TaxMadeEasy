import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import { PLACEHOLDER_BANK_ROW, bankDetailRow, creationInfo, selectRefundBank } from './shared';
import { orgAddress } from './entityCommon';

/** Verification signatory PAN must be an individual PAN (4th char 'P'). */
const SIGNATORY_PAN_PLACEHOLDER = 'AAAPA1234A';

/** ITR-7 SubStatus codes (from the schema's own description annotations). */
function trustSubStatus(trustType: string | undefined): string {
  const t = (trustType || '').toLowerCase();
  if (t.includes('society')) return '5i';
  if (t.includes('aop') || t.includes('boi')) return '5vii';
  return '5v'; // Public Charitable Trust (default)
}

export function buildITR7JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);

  const city = input.addressProfile?.city?.trim();
  const bank = selectRefundBank(input);
  const bs = input.businessBooks?.balanceSheet;
  const capital = Math.round(bs?.capital ?? 0);
  const loans = Math.round(bs?.loans ?? 0);
  const fixedAssets = Math.round(bs?.fixedAssets ?? 0);
  const inv = Math.round(bs?.investments ?? 0);
  const debtors = Math.round(bs?.debtors ?? 0);
  const creditors = Math.round(bs?.creditors ?? 0);
  const cashBank = Math.round(bs?.cashBank ?? 0);
  const totCurrAssets = debtors + cashBank;

  const interestInc = Math.round(Math.max(0, input.otherSourcesInterest));
  const dividendInc = Math.round(Math.max(0, input.dividends));
  const totOtherIncomes = interestInc + dividendInc;

  return {
    ITR: {
      ITR7: {
        CreationInfo: creationInfo(city, today),
        Form_ITR7: {
          FormName: 'ITR-7',
          Description: 'For persons incl. companies required to furnish return u/s 139(4A)-(4D)',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PartA_GEN1: {
          OrgFirmInfo: {
            AssesseeName: { SurNameOrOrgName: (input.fullName || 'TRUST').slice(0, 125) },
            PAN: (input.pan || 'AAATT1234E').toUpperCase(),
            Address: orgAddress(input),
            DateOFFormOrIncorp: input.entityProfile?.dateOfIncorporation || '0001-01-01',
            StatusOrCompanyType: '5',
            SubStatus: trustSubStatus(input.entityProfile?.trustType),
            ReturnFurnishedSec: '139-4A',
            SecExemptionClaimed: '11',
          },
          FilingStatus: {
            ReturnFileSec: { IncomeTaxSec: 11 },
            ResidentialStatus: 'RES',
            AsseseeRepFlg: 'N',
            PartnerInFirmFlg: 'N',
            HeldUnlistedEqShrPrYrFlg: 'N',
          },
        },
        PartA_GEN2: {
          LiableSec44ABflg: 'N',
          LiableAnyOthThnINTActflg: 'N',
        },
        PARTA_BS: {
          SourcesOfFund: {
            OwnFund: {
              Corpus80G: 0,
              OtherCorpus: capital,
              AccumulatedInc: 0,
              AccumulatedIncUS10_11: 0,
              BalDeemedInc: 0,
              TotalOtherReserve: 0,
              TotalFund: capital,
            },
            LongTermBorrowings: { SecuredLoan: 0, UnSecuredLoan: loans, TotalLoanFund: loans },
            Advances: 0,
            TotSourceFund: capital + loans,
          },
          ApplicationOfFunds: {
            FixedAsset: { GrossBlock: fixedAssets, Depreciation: 0, NetBlock: fixedAssets },
            Investements: inv,
            CurrentAssetsLoanAdv: {
              CurrentAssets: {
                Inventory: 0,
                SundryDebtor: debtors,
                CashNCashEquivalents: { BalWithBanks: cashBank, CashInHand: 0, Others: 0, TotCashNCashEquivalents: cashBank },
                OtherCurrAssets: 0,
                TotCurrAssets: totCurrAssets,
              },
              LoansandAdvances: 0,
              Total: totCurrAssets,
              CurrLiabilitiesProviosions: {
                CurrLiability: { SundryCreditor: creditors, OtherPayable: 0, TotalCurrLiabilitiesProviosions: creditors },
                Provisions: 0,
                TotCurrLiabilitiesandprovisions: creditors,
              },
              NetCurrAssets: totCurrAssets - creditors,
            },
            TotalApplicationOfFunds: fixedAssets + inv + totCurrAssets - creditors,
          },
        },
        ScheduleVC: {
          Local: {
            CorpusFundDonation: 0,
            CorpusFundDonationUS80G2b: 0,
            CorpusFundDonationOther80G2b: 0,
            GrantsReceivedFormGovt: 0,
            GrantsReceivedFromCompanie: 0,
            OtherSpecificGrants: 0,
            OtherDonation: 0,
            TotalOtherThanCorpusFund: 0,
            VoluntaryContribution: 0,
          },
          Foreign: {
            CorpusFundDonation: 0,
            CorpusFundDonationUS80G2b: 0,
            CorpusFundDonationOther80G2b: 0,
            OtherThanCorpusFund: 0,
            ForeignContribution: 0,
          },
          TotalContribution: 0,
          AnonymousDonations: {
            AggregateAnonymousDonations: 0,
            TotalDonationsReceived: 0,
            AnonymousDonations115BBC: 0,
            AnonymousDonationsOthr115BBC: 0,
          },
        },
        ScheduleAI: {
          RecptMainObj: 0,
          RecptsIncidentalObj: 0,
          Rent: 0,
          Commission: 0,
          DividendIncome: dividendInc,
          InterestIncome: interestInc,
          AgricultureIncome: 0,
          NetConsdrnTrnsfrCapAsst: 0,
          PassThroughIncome: 0,
          TotalofOtherIncomes: totOtherIncomes,
          TotalofAggregateIncomes: totOtherIncomes,
        },
        PartB_TTI: {
          ComputationOfTaxLiability: {
            TaxPayableOnTI: {
              TaxAtNormalRates: Math.round(rec.normalSlabTax),
              TaxAtSpecialRates: Math.round(rec.specialRateTax),
              DonationUs115BC: 0,
              TaxIncChargUs115BBI: 0,
              TaxAtMarginalRate: 0,
              RebateOnAgricultureInc: 0,
              TaxPayableOnTotInc: Math.round(rec.normalSlabTax + rec.specialRateTax),
            },
            Surcharge25ofSI: 0,
            SurchargeOnTaxPayable: Math.round(rec.surcharge),
            TotalSurcharge: Math.round(rec.surcharge),
            EducationCess: Math.round(rec.cess),
            GrossTaxLiability: Math.round(rec.totalTaxPayable),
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
            NetTaxPyblOn115TDInc: 0,
            BankAccountDtls: {
              BankDtlsFlag: 'Y',
              AddtnlBankDetails: [bank ? bankDetailRow(bank) : PLACEHOLDER_BANK_ROW],
            },
          },
          AssetOutsideIndiaFlg: input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange ? 'YES' : 'NO',
        },
        Verification: {
          Declaration: {
            AssesseeVerName: (input.fullName || 'TRUSTEE').toUpperCase().slice(0, 127),
            FatherName: (input.addressProfile?.fatherName?.trim() || 'FATHER NAME').toUpperCase(),
            AssesseeVerPAN: SIGNATORY_PAN_PLACEHOLDER,
            Capacity: 'OT',
          },
          Date: today,
          Place: city ? city.toUpperCase() : 'BENGALURU',
        },
      },
    },
  };
}
