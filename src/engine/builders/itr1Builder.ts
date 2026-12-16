import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';

export function buildITR1JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const optOutNew = comparison.recommended === 'old' ? 'Y' : 'N';
  const netSalary = Math.max(0, input.grossSalary - rec.hraExemption);
  const incomeFromSal = Math.max(0, netSalary - rec.standardDeduction);
  const othSrc = Math.max(0, input.otherSourcesInterest + input.dividends);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);
  const nameParts = (input.fullName || 'TAXPAYER').trim().split(/\s+/);
  const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : '';
  const lastName = nameParts[nameParts.length - 1] || 'TAXPAYER';

  return {
    ITR: {
      ITR1: {
        CreationInfo: {
          SWVersionNo: '1.0',
          SWCreatedBy: 'SW10000001',
          JSONCreatedBy: 'SW10000001',
          JSONCreationDate: today,
          IntermediaryCity: 'Bengaluru',
          Digest: '-',
        },
        Form_ITR1: {
          FormName: 'ITR-1',
          Description: 'For Indls having Income from Salary, House property and Other Sources',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PersonalInfo: {
          AssesseeName: {
            FirstName: firstName || undefined,
            SurNameOrOrgName: lastName,
          },
          PAN: (input.pan || 'ABCDE1234F').toUpperCase(),
          Address: {
            ResidenceNo: '1',
            RoadOrStreet: 'MAIN ROAD',
            LocalityOrArea: 'LOCALITY',
            CityOrTownOrDistrict: 'BENGALURU',
            StateCode: '15',
            CountryCode: '91',
            PinCode: 560001,
            CountryCodeMobile: 91,
            MobileNo: 9999999999,
            EmailAddress: 'taxpayer@example.com',
          },
          SecondaryAdd: 'N',
          DOB: '1990-01-01',
          EmployerCategory: 'OTH',
        },
        FilingStatus: {
          ReturnFileSec: 11,
          OptOutNewTaxRegime: optOutNew,
          AsseseeRepFlg: 'N',
          ItrFilingDueDate: '2026-07-31',
        },
        ITR1_IncomeDeductions: {
          GrossSalary: Math.round(input.grossSalary),
          NetSalary: Math.round(netSalary),
          DeductionUs16: Math.round(rec.standardDeduction),
          DeductionUs16ia: Math.round(rec.standardDeduction),
          IncomeFromSal: Math.round(incomeFromSal),
          IncomeOthSrc: Math.round(othSrc),
          GrossTotIncome: Math.round(rec.grossTotalIncome),
          GrossTotIncomeIncLTCG112A: Math.round(rec.grossTotalIncome),
          UsrDeductUndChapVIA: {
            Section80C: comparison.recommended === 'old' ? Math.round(Math.min(input.sec80C_123, 150_000)) : 0,
            Section80CCC: 0,
            Section80CCDEmployeeOrSE: 0,
            Section80CCD1B: comparison.recommended === 'old' ? Math.round(Math.min(input.sec80CCD1B_npsSelf, 50_000)) : 0,
            Section80CCDEmployer: Math.round(input.sec80CCD2_employerNps),
            Section80D: comparison.recommended === 'old' ? Math.round(input.sec80D_126_self + input.sec80D_126_parents) : 0,
            Section80DD: 0,
            Section80DDB: 0,
            Section80E: 0,
            Section80EE: 0,
            Section80EEA: 0,
            Section80EEB: 0,
            Section80G: comparison.recommended === 'old' ? Math.round(input.sec80G_donations) : 0,
            Section80GG: 0,
            Section80GGA: 0,
            Section80GGC: 0,
            Section80U: 0,
            Section80TTA: 0,
            Section80TTB: 0,
            AnyOthSec80CCH: 0,
            TotalChapVIADeductions: Math.round(rec.chapterVIADeductions),
          },
          DeductUndChapVIA: {
            Section80C: comparison.recommended === 'old' ? Math.round(Math.min(input.sec80C_123, 150_000)) : 0,
            Section80CCC: 0,
            Section80CCDEmployeeOrSE: 0,
            Section80CCD1B: comparison.recommended === 'old' ? Math.round(Math.min(input.sec80CCD1B_npsSelf, 50_000)) : 0,
            Section80CCDEmployer: Math.round(input.sec80CCD2_employerNps),
            Section80D: comparison.recommended === 'old' ? Math.round(input.sec80D_126_self + input.sec80D_126_parents) : 0,
            Section80DD: 0,
            Section80DDB: 0,
            Section80E: 0,
            Section80EE: 0,
            Section80EEA: 0,
            Section80EEB: 0,
            Section80G: comparison.recommended === 'old' ? Math.round(input.sec80G_donations) : 0,
            Section80GG: 0,
            Section80GGA: 0,
            Section80GGC: 0,
            Section80U: 0,
            Section80TTA: 0,
            Section80TTB: 0,
            AnyOthSec80CCH: 0,
            TotalChapVIADeductions: Math.round(rec.chapterVIADeductions),
          },
          TotalIncome: Math.round(rec.totalTaxableIncome),
        },
        ITR1_TaxComputation: {
          TotalTaxPayable: Math.round(rec.normalSlabTax + rec.specialRateTax),
          Rebate87A: Math.round(rec.rebate),
          TaxPayableOnRebate: Math.round(rec.taxAfterRebate),
          EducationCess: Math.round(rec.cess),
          GrossTaxLiability: Math.round(rec.totalTaxPayable),
          Section89: 0,
          NetTaxLiability: Math.round(rec.totalTaxPayable),
          TotalIntrstPay: 0,
          IntrstPay: {
            IntrstPayUs234A: 0,
            IntrstPayUs234B: 0,
            IntrstPayUs234C: 0,
            LateFilingFee234F: 0,
          },
          TotTaxPlusIntrstPay: Math.round(rec.totalTaxPayable),
        },
        TaxPaid: {
          TaxesPaid: {
            AdvanceTax: Math.round(input.advanceTaxPaid),
            TDS: Math.round(input.tdsTotal),
            TCS: 0,
            SelfAssessmentTax: Math.round(input.selfAssessmentTaxPaid),
            TotalTaxesPaid: Math.round(rec.taxesAlreadyPaid),
          },
          BalTaxPayable: Math.round(balTaxPayable),
        },
        Refund: {
          RefundDue: Math.round(refundDue),
          BankAccountDtls: {
            AddtnlBankDetails: [
              {
                IFSCCode: 'SBIN0000001',
                BankName: 'STATE BANK OF INDIA',
                BankAccountNo: '00000000001',
                AccountType: 'SB',
                UseForRefund: 'true',
              },
            ],
          },
        },
        Verification: {
          Declaration: {
            AssesseeVerName: (input.fullName || 'TAXPAYER').toUpperCase(),
            FatherName: 'FATHER NAME',
            AssesseeVerPAN: (input.pan || 'ABCDE1234F').toUpperCase(),
          },
          Capacity: 'S',
          Place: 'BENGALURU',
        },
      },
    },
  };
}
