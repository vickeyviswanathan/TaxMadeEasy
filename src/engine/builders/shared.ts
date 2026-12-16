import type { BankAccountDetail, TaxpayerInput } from '../../rules/types';

const BANK_NAMES_BY_IFSC_PREFIX: Record<string, string> = {
  SBIN: 'STATE BANK OF INDIA',
  HDFC: 'HDFC BANK',
  ICIC: 'ICICI BANK',
  UTIB: 'AXIS BANK',
  PUNB: 'PUNJAB NATIONAL BANK',
  BARB: 'BANK OF BARODA',
  BKID: 'BANK OF INDIA',
  CNRB: 'CANARA BANK',
  UBIN: 'UNION BANK OF INDIA',
  IOBA: 'INDIAN OVERSEAS BANK',
  KKBK: 'KOTAK MAHINDRA BANK',
  YESB: 'YES BANK',
  IDFB: 'IDFC FIRST BANK',
  FDRL: 'FEDERAL BANK',
  INDB: 'INDUSIND BANK',
  SCBL: 'STANDARD CHARTERED BANK',
  HSBC: 'HSBC BANK',
  CITI: 'CITIBANK',
};

export function bankNameFromIfsc(ifsc: string): string {
  const prefix = ifsc.trim().slice(0, 4).toUpperCase();
  return BANK_NAMES_BY_IFSC_PREFIX[prefix] || `${prefix || 'UNKNOWN'} BANK`;
}

export function digitsOnly(v: string | undefined, fallback: number): number {
  const n = Number((v || '').replace(/\D/g, ''));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function bankDetailRow(bank: BankAccountDetail): Record<string, string> {
  return {
    IFSCCode: bank.ifsc.trim().toUpperCase(),
    BankName: bankNameFromIfsc(bank.ifsc),
    BankAccountNo: bank.accountNumber.trim(),
    AccountType: bank.accountType || 'SB',
    UseForRefund: 'true',
  };
}

export const PLACEHOLDER_BANK_ROW: Record<string, string> = {
  IFSCCode: 'SBIN0000001',
  BankName: 'STATE BANK OF INDIA',
  BankAccountNo: '00000000001',
  AccountType: 'SB',
  UseForRefund: 'true',
};

/** Refund-preferred account, else first fully-filled account, else undefined. */
export function selectRefundBank(input: TaxpayerInput): BankAccountDetail | undefined {
  const accounts = input.addressProfile?.bankAccounts;
  return (
    accounts?.find(b => b.refundPreferred && b.ifsc?.trim() && b.accountNumber?.trim()) ??
    accounts?.find(b => b.ifsc?.trim() && b.accountNumber?.trim())
  );
}

export function splitAssesseeName(fullName: string | undefined): { firstName?: string; lastName: string } {
  const nameParts = (fullName || 'TAXPAYER').trim().split(/\s+/);
  return {
    firstName: nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : undefined,
    lastName: nameParts[nameParts.length - 1] || 'TAXPAYER',
  };
}

export function creationInfo(city: string | undefined, today: string): Record<string, unknown> {
  return {
    SWVersionNo: '1.0',
    SWCreatedBy: 'SW10000001',
    JSONCreatedBy: 'SW10000001',
    JSONCreationDate: today,
    IntermediaryCity: city ? city.toUpperCase() : 'Bengaluru',
    Digest: '-',
  };
}

/**
 * PersonalInfo block shared by ITR-2/ITR-3 (ITR-4 adds EmployerCategory separately).
 * Uses addressProfile particulars when filled in, placeholder conventions otherwise.
 */
export function buildPersonalInfo(input: TaxpayerInput): Record<string, unknown> {
  const ap = input.addressProfile;
  const { firstName, lastName } = splitAssesseeName(input.fullName);
  const doorNo = ap?.doorNo?.trim();
  const street = ap?.street?.trim();
  const locality = ap?.locality?.trim();
  const city = ap?.city?.trim();
  return {
    AssesseeName: {
      ...(firstName ? { FirstName: firstName } : {}),
      SurNameOrOrgName: lastName,
    },
    PAN: (input.pan || 'ABCPA1234F').toUpperCase(),
    Address: {
      ResidenceNo: (doorNo || '1').slice(0, 50),
      ...(street ? { RoadOrStreet: street.slice(0, 50) } : {}),
      LocalityOrArea: (locality || 'LOCALITY').slice(0, 50),
      CityOrTownOrDistrict: (city || 'BENGALURU').slice(0, 50),
      StateCode: ap?.state || '15',
      CountryCode: '91',
      PinCode: digitsOnly(ap?.pincode, 560001),
      CountryCodeMobile: 91,
      MobileNo: digitsOnly(ap?.mobile, 9999999999),
      EmailAddress: (ap?.email?.trim() || 'taxpayer@example.com').slice(0, 125),
    },
    SecondaryAdd: 'N',
    DOB: ap?.dob || '1990-01-01',
    Status: input.taxpayerType === 'huf' ? 'H' : 'I',
  };
}

export function buildVerification(input: TaxpayerInput, place: string | undefined, date?: string): Record<string, unknown> {
  return {
    Declaration: {
      AssesseeVerName: (input.fullName || 'TAXPAYER').toUpperCase(),
      FatherName: (input.addressProfile?.fatherName?.trim() || 'FATHER NAME').toUpperCase(),
      AssesseeVerPAN: (input.pan || 'ABCPA1234F').toUpperCase(),
    },
    Capacity: 'S',
    ...(date ? { Date: date } : {}),
    Place: place ? place.toUpperCase() : 'BENGALURU',
  };
}

/** ScheduleCYLA income row (loss set-off fields zero-filled). */
export function incCylaRow(amt: number): Record<string, unknown> {
  return {
    IncCYLA: {
      IncOfCurYrUnderThatHead: amt,
      OthSrcLossNoRaceHorseSetoff: 0,
      IncOfCurYrAfterSetOff: amt,
    },
  };
}

/** ScheduleBFLA row without brought-forward-loss set-off (Salary). */
export function bflaNoBfRow(amt: number): Record<string, unknown> {
  return {
    IncBFLA: {
      IncOfCurYrUndHeadFromCYLA: amt,
      IncOfCurYrAfterSetOffBFLosses: amt,
    },
  };
}

/** ScheduleBFLA row with brought-forward-loss set-off zero-filled. */
export function bflaRow(amt: number): Record<string, unknown> {
  return {
    IncBFLA: {
      IncOfCurYrUndHeadFromCYLA: amt,
      BFlossPrevYrUndSameHeadSetoff: 0,
      IncOfCurYrAfterSetOffBFLosses: amt,
    },
  };
}
