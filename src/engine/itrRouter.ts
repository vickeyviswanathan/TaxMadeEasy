import type { ITRForm, TaxpayerInput } from '../rules/types';

export interface ITRRoutingDecision {
  form: ITRForm;
  reasons: string[];
  requiredSchedules: string[];
  disqualifiedFromSimpleForms: string[];
}

export function routeITRForm(input: TaxpayerInput, grossTotalIncome: number): ITRRoutingDecision {
  const reasons: string[] = [];
  const schedules = new Set<string>(['PersonalInfo / PartA_GEN1', 'Verification']);
  const disqualified: string[] = [];

  // Entity short-circuits (ITR-5 / ITR-6 / ITR-7)
  if (input.taxpayerType === 'company') {
    schedules.add('PARTA_BSFor6FrmAY13 / PARTA_BSIndAS');
    schedules.add('CorpScheduleBP');
    schedules.add('ScheduleMAT');
    schedules.add('ScheduleSH');
    return {
      form: 'ITR-6',
      reasons: ['Company entity (not claiming exemption u/s 11) must file ITR-6.'],
      requiredSchedules: [...schedules],
      disqualifiedFromSimpleForms: ['Companies cannot use ITR-1 through ITR-5.'],
    };
  }
  if (input.taxpayerType === 'firm_llp') {
    schedules.add('PARTA_BS');
    schedules.add('CorpScheduleBP');
    return {
      form: 'ITR-5',
      reasons: ['Partnership Firm / LLP / AOP / BOI must file ITR-5.'],
      requiredSchedules: [...schedules],
      disqualifiedFromSimpleForms: ['Firms/LLPs cannot use ITR-1 through ITR-4.'],
    };
  }
  if (input.taxpayerType === 'trust_aop') {
    schedules.add('ScheduleVC');
    schedules.add('ScheduleAI');
    schedules.add('ITRScheduleI');
    return {
      form: 'ITR-7',
      reasons: ['Charitable Trust / Institution / Political Party (u/s 139(4A)-(4D)) must file ITR-7 and reconcile Form 10B/10BB.'],
      requiredSchedules: [...schedules],
      disqualifiedFromSimpleForms: ['Trusts/Institutions claiming exemption must use ITR-7.'],
    };
  }

  // Schedule detection for Individuals & HUFs
  if (input.grossSalary > 0) schedules.add('ScheduleS');
  if (input.housePropertyCount > 0 || input.netHousePropertyIncome !== 0) schedules.add('ScheduleHP');
  if (input.otherSourcesInterest > 0 || input.dividends > 0) schedules.add('ScheduleOS');
  if (input.stcg111A > 0 || input.otherCapitalGains > 0) schedules.add('ScheduleCGFor23');
  if (input.ltcg112A > 0) schedules.add(input.ltcg112A <= 125_000 ? 'LTCG112A' : 'Schedule112A');
  if (input.vdaNetGain > 0 || input.vdaLoss > 0 || input.vdaTds194S > 0) schedules.add('ScheduleVDA');
  if (input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange) {
    if (input.residency === 'ROR') schedules.add('ScheduleFA');
    if (input.foreignIncome > 0) schedules.add('ScheduleFSI');
    if (input.foreignTaxPaid > 0) schedules.add('ScheduleTR1');
  }
  if (grossTotalIncome > 5_000_000) schedules.add('ScheduleAL');

  // Check disqualifiers from ITR-1 / ITR-4
  if (input.residency !== 'ROR') disqualified.push('NRI/RNOR residency disqualifies ITR-1 and ITR-4.');
  if (grossTotalIncome > 5_000_000) disqualified.push('Total income exceeds ₹50 lakh cap for ITR-1 / ITR-4.');
  if (input.housePropertyCount > 2) disqualified.push('More than 2 house properties disqualifies ITR-1 (AY 2026-27 allows up to 2).');
  if (input.stcg111A > 0 || input.otherCapitalGains > 0) disqualified.push('STCG (111A) or non-112A capital gains require Schedule CG (ITR-2/3).');
  if (input.ltcg112A > 125_000) disqualified.push('Section 112A LTCG exceeds ₹1.25 lakh ITR-1/ITR-4 ceiling.');
  if (input.vdaNetGain > 0 || input.vdaLoss > 0 || input.vdaTds194S > 0) disqualified.push('Crypto / VDA transactions require Schedule VDA (ITR-2/3).');
  if (input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange) disqualified.push('Foreign assets / foreign income / foreign crypto exchange require ITR-2/3.');
  if (input.isDirectorInCompany) disqualified.push('Company directorship requires ITR-2/3.');
  if (input.hasUnlistedShares) disqualified.push('Holding unlisted equity shares requires ITR-2/3.');
  if (input.agriculturalIncome > 5_000) disqualified.push('Agricultural income > ₹5,000 disqualifies ITR-1/4.');

  const hasTradingOrRegularBusiness =
    input.businessMode === 'regular_books' ||
    input.foTurnover > 0 ||
    input.foNetProfit !== 0 ||
    input.intradayProfit !== 0;

  if (hasTradingOrRegularBusiness) {
    schedules.add('PARTA_BS');
    schedules.add('PARTA_PL');
    schedules.add('ITR3ScheduleBP');
    reasons.push('Regular business/profession or F&O/Intraday trading income requires ITR-3.');
    return {
      form: 'ITR-3',
      reasons,
      requiredSchedules: [...schedules],
      disqualifiedFromSimpleForms: disqualified,
    };
  }

  const isPresumptive = input.businessMode === 'presumptive_44ad' || input.businessMode === 'presumptive_44ada';
  if (isPresumptive) {
    schedules.add('ScheduleBP');
    if (disqualified.length > 0) {
      reasons.push('Presumptive business with ITR-4 disqualifier(s) escalates to ITR-3.');
      return {
        form: 'ITR-3',
        reasons: [...reasons, ...disqualified],
        requiredSchedules: [...schedules],
        disqualifiedFromSimpleForms: disqualified,
      };
    }
    reasons.push('Resident with presumptive 44AD/44ADA (Sec 58) income within ₹50L total income qualifies for ITR-4 (Sugam).');
    return {
      form: 'ITR-4',
      reasons,
      requiredSchedules: [...schedules],
      disqualifiedFromSimpleForms: disqualified,
    };
  }

  if (disqualified.length > 0 || input.taxpayerType === 'huf') {
    if (input.taxpayerType === 'huf') reasons.push('HUF without business income files ITR-2.');
    reasons.push(...disqualified);
    return {
      form: 'ITR-2',
      reasons,
      requiredSchedules: [...schedules],
      disqualifiedFromSimpleForms: disqualified,
    };
  }

  reasons.push('Resident Individual with income ≤ ₹50L (Salary, ≤2 HP, Other Sources, and/or Sec 112A LTCG ≤ ₹1.25L) qualifies for ITR-1 (Sahaj).');
  return {
    form: 'ITR-1',
    reasons,
    requiredSchedules: [...schedules],
    disqualifiedFromSimpleForms: [],
  };
}
