import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import { PLACEHOLDER_BANK_ROW, bankDetailRow, creationInfo, selectRefundBank } from './shared';
import {
  buildCorpScheduleBP,
  buildEntityPartBTI,
  buildFirmBS,
  buildFirmPL,
  entityBookFigures,
  entityIncomeHeads,
  orgAddress,
} from './entityCommon';

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
/** Verification signatory PAN must be an individual PAN (4th char 'P'). */
const SIGNATORY_PAN_PLACEHOLDER = 'AAAPA1234A';

export function buildITR5JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const fig = entityBookFigures(input);
  const h = entityIncomeHeads(input, comparison);
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);

  const ap = input.addressProfile;
  const city = ap?.city?.trim();
  const bank = selectRefundBank(input);
  const resStatus = input.residency === 'NRI' ? 'NRI' : 'RES';
  const partners = input.businessBooks?.partners ?? [];
  const signatory = partners[0];
  const signatoryPan = signatory && PAN_RE.test(signatory.pan.trim().toUpperCase()) && signatory.pan.trim().toUpperCase()[3] === 'P'
    ? signatory.pan.trim().toUpperCase()
    : SIGNATORY_PAN_PLACEHOLDER;

  const partnerRows = partners.map(p => {
    const pan = p.pan.trim().toUpperCase();
    return {
      PartnerOrMemberName: (p.name || 'PARTNER').slice(0, 125),
      AddressDetailWithZipCode: {
        AddrDetail: (ap?.locality?.trim() || 'ADDRESS').slice(0, 200),
        CityOrTownOrDistrict: (city || 'BENGALURU').slice(0, 50),
        StateCode: ap?.state || '15',
        CountryCode: '91',
      },
      SharePercentage: Math.min(100, Math.max(0, p.sharePercent)),
      ...(PAN_RE.test(pan) ? { PAN: pan } : {}),
      Status: 'IND_WORKING',
      RateOfInterest: 0,
      RemunerationPaid: Math.round(Math.max(0, p.remuneration)),
    };
  });

  return {
    ITR: {
      ITR5: {
        CreationInfo: creationInfo(city, today),
        Form_ITR5: {
          FormName: 'ITR-5',
          Description: 'For Firms, LLPs, AOPs, BOIs and other artificial juridical persons',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PartA_GEN1: {
          OrgFirmInfo: {
            AssesseeName: { SurNameOrOrgName: (input.fullName || 'FIRM').slice(0, 125) },
            PAN: (input.pan || 'AAEFP1234F').toUpperCase(),
            Address: orgAddress(input),
            DateOFFormOrIncorp: input.entityProfile?.dateOfIncorporation || '2020-01-01',
            StatusOrCompanyType: '1',
          },
          FilingStatus: {
            ReturnFileSec: { IncomeTaxSec: 11 },
            BusinessTrustFlag: 'N',
            InvstmntFundRefrdSec115UB: 'N',
            ResidentialStatus: resStatus,
            ForeignExchangeFlag: 'N',
            StartUpDPIITFlag: 'N',
            InterMinisterialCertFlag: 'N',
            ifMSME: 'N',
            FiiFpiFlag: 'N',
            AsseseeRepFlg: 'N',
            PartnerInFirmFlg: 'N',
            HeldUnlistedEqShrPrYrFlg: 'N',
            ItrFilingDueDate: comparison.taxAuditRequired ? '2026-10-31' : '2026-08-31',
          },
        },
        PartA_GEN2: {
          LiableSec44AAflg: 'Y',
          IncDclrdUs: 'N',
          LiableSec44ABflg: comparison.taxAuditRequired ? 'Y' : 'N',
          LiableSec92Eflg: 'N',
          PrevYrMemPartChange: 'N',
          ...(partnerRows.length > 0 ? { PartnerOrMemberInfo: partnerRows } : {}),
          NatOfBus: {
            NatureOfBusiness: [{ Code: '21001', TradeName1: 'BUSINESS', Description: 'Business or profession' }],
          },
        },
        PARTA_BS: buildFirmBS(input),
        PARTA_PL: buildFirmPL(fig),
        CorpScheduleBP: buildCorpScheduleBP(fig, 'firm'),
        'PartB-TI': buildEntityPartBTI(input, comparison, h, 'firm'),
        PartB_TTI: {
          ComputationOfTaxLiability: {
            TaxPayableOnDeemedTI: { TaxDeemedTISec115JC: 0, Surcharge: 0, EducationCess: 0, TotalTax: 0 },
            TaxPayableOnTI: {
              TaxAtNormalRates: Math.round(rec.normalSlabTax),
              TaxAtSpecialRates: Math.round(rec.specialRateTax),
              RebateOnAgriInc: 0,
              TaxPayableOnTotInc: Math.round(rec.normalSlabTax + rec.specialRateTax),
              Surcharge25ofSI: 0,
              SurchargeOnTaxPayable: Math.round(rec.surcharge),
              Surcharge25ofSIBeforeMarginal: 0,
              SurchargeOnTaxPayableBeforeMarginal: Math.round(rec.surcharge),
              TotalSurcharge: Math.round(rec.surcharge),
              EducationCess: Math.round(rec.cess),
              GrossTaxLiability: Math.round(rec.totalTaxPayable),
            },
            GrossTaxPayable: Math.round(rec.totalTaxPayable),
            CreditUS115JD: 0,
            TaxPaidUnderCredit: Math.round(rec.totalTaxPayable),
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
              AddtnlBankDetails: [bank ? bankDetailRow(bank) : PLACEHOLDER_BANK_ROW],
            },
          },
        },
        Verification: {
          Declaration: {
            AssesseeVerName: (signatory?.name || input.fullName || 'PARTNER').toUpperCase().slice(0, 125),
            FatherName: (ap?.fatherName?.trim() || 'FATHER NAME').toUpperCase(),
            AssesseeVerPAN: signatoryPan,
            Capacity: 'MP',
            Place: city ? city.toUpperCase() : 'BENGALURU',
            Date: today,
          },
        },
      },
    },
  };
}
