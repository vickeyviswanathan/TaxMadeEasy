import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import { digitsOnly } from './shared';

/** Registered-office style address block used by ITR-5/6/7 OrgFirmInfo. */
export function orgAddress(input: TaxpayerInput): Record<string, unknown> {
  const ap = input.addressProfile;
  const street = ap?.street?.trim();
  return {
    ResidenceNo: (ap?.doorNo?.trim() || '1').slice(0, 50),
    ...(street ? { RoadOrStreet: street.slice(0, 50) } : {}),
    LocalityOrArea: (ap?.locality?.trim() || 'LOCALITY').slice(0, 50),
    CityOrTownOrDistrict: (ap?.city?.trim() || 'BENGALURU').slice(0, 50),
    StateCode: ap?.state || '15',
    CountryCode: '91',
    PinCode: digitsOnly(ap?.pincode, 560001),
    CountryCodeMobile: 91,
    MobileNo: digitsOnly(ap?.mobile, 9999999999),
    EmailAddress: (ap?.email?.trim() || 'taxpayer@example.com').slice(0, 125),
  };
}

export interface EntityBookFigures {
  turnover: number;
  purchases: number;
  grossProfit: number;
  npb: number;
  partnerRemuneration: number;
  partnerInterest: number;
  otherExp: number;
  pbidta: number;
  pbt: number;
  intraday: number;
  foNetProfit: number;
}

export function entityBookFigures(input: TaxpayerInput): EntityBookFigures {
  const books = input.businessBooks;
  const partners = books?.partners ?? [];
  const turnover = Math.round(books?.turnover ?? input.businessTurnover);
  const purchases = Math.round(books?.purchases ?? 0);
  const grossProfit = turnover - purchases;
  const npb = Math.round(books?.netProfitPerBooks ?? input.businessNetProfit);
  const partnerRemuneration = Math.round(partners.reduce((s, p) => s + p.remuneration, 0));
  const partnerInterest = Math.round(partners.reduce((s, p) => s + p.interestOnCapital, 0));
  // Residual expense line so the P&L ties out to net profit per books.
  const otherExp = Math.max(0, grossProfit - npb - partnerRemuneration - partnerInterest);
  const pbidta = grossProfit - otherExp - partnerRemuneration;
  const pbt = pbidta - partnerInterest;
  return {
    turnover,
    purchases,
    grossProfit,
    npb,
    partnerRemuneration,
    partnerInterest,
    otherExp,
    pbidta,
    pbt,
    intraday: Math.round(input.intradayProfit),
    foNetProfit: Math.round(input.foNetProfit),
  };
}

const zeroOthIncome = () => ({
  RentInc: 0,
  Comissions: 0,
  Dividends: 0,
  InterestInc: 0,
  ProfitOnSaleFixedAsset: 0,
  ProfitOnInvChrSTT: 0,
  ProfitOnOthInv: 0,
  ProfitOnCurrFluct: 0,
  ProfitOnCnvInvntryToCapAsst: 0,
  ProfitOnAgriIncome: 0,
  MiscOthIncome: 0,
  TotOthIncome: 0,
});

function entityDebitPlAcnt(fig: EntityBookFigures, kind: 'firm' | 'company'): Record<string, unknown> {
  return {
    Freight: 0,
    ConsumptionOfStores: 0,
    PowerFuel: 0,
    RentExpdr: 0,
    RepairsBldg: 0,
    RepairMach: 0,
    EmployeeComp: {
      SalsWages: 0,
      Bonus: 0,
      MedExpReimb: 0,
      LeaveEncash: 0,
      LeaveTravelBenft: 0,
      ContToSuperAnnFund: 0,
      ContToPF: 0,
      ContToGratFund: 0,
      ContToOthFund: 0,
      OthEmpBenftExpdr: 0,
      TotEmployeeComp: 0,
    },
    Insurances: { MedInsur: 0, LifeInsur: 0, KeyManInsur: 0, OthInsur: 0, TotInsurances: 0 },
    StaffWelfareExp: 0,
    Entertainment: 0,
    Hospitality: 0,
    Conference: 0,
    SalePromoExp: 0,
    Advertisement: 0,
    CommissionExpdrDtls: { NonResOtherCompany: 0, Others: 0, Total: 0 },
    RoyalityDtls: { NonResOtherCompany: 0, Others: 0, Total: 0 },
    ProfessionalConstDtls: { NonResOtherCompany: 0, Others: 0, Total: 0 },
    HotelBoardLodge: 0,
    TravelExp: 0,
    ForeignTravelExp: 0,
    ConveyanceExp: 0,
    TelephoneExp: 0,
    GuestHouseExp: 0,
    ClubExp: 0,
    FestivalCelebExp: 0,
    Scholarship: 0,
    Gift: 0,
    Donation: 0,
    RatesTaxesPays: {
      ExciseCustomsVAT: {
        UnionExciseDuty: 0,
        ServiceTax: 0,
        VATorSaleTax: 0,
        CentralGoodServiceTax: 0,
        StateGoodServiceTax: 0,
        IntegratedGoodServiceTax: 0,
        UnionTerrGoodServiceTax: 0,
        OthDutyTaxCess: 0,
        TotExciseCustomsVAT: 0,
      },
    },
    AuditFee: 0,
    ...(kind === 'firm' ? { SalRemuneration: fig.partnerRemuneration } : {}),
    OtherExpenses: fig.otherExp,
    BadDebtDtls: { BadDebtAmtDtlsTotal: 0, OthersPANNotAvlblDtlTotal: 0, OthersAmtLt1Lakh: 0, BadDebt: 0 },
    ProvForBadDoubtDebt: 0,
    OthProvisionsExpdr: 0,
    PBIDTA: fig.pbidta,
    InterestExpdrtDtls: {
      NonResOtherCompany: 0,
      Others: 0,
      ...(kind === 'firm' ? { ResPartners: fig.partnerInterest, ResOthers: 0 } : {}),
      InterestExpdr: kind === 'firm' ? fig.partnerInterest : 0,
    },
    DepreciationAmort: 0,
    PBT: fig.pbt,
  };
}

/** ITR-5 PARTA_PL (partnership firm variant). */
export function buildFirmPL(fig: EntityBookFigures): Record<string, unknown> {
  return {
    CreditsToPL: {
      GrossProfitTrnsfFrmTrdAcc: fig.grossProfit,
      OthIncome: zeroOthIncome(),
      TotCreditsToPL: fig.grossProfit,
    },
    DebitsToPL: {
      DebitPlAcnt: entityDebitPlAcnt(fig, 'firm'),
      TaxProvAppr: {
        ProvForCurrTax: 0,
        ProvDefTax: 0,
        ProfitAfterTax: fig.pbt,
        BalBFPrevYr: 0,
        AmtAvlAppr: fig.pbt,
        Appropriations: { TrfToReserves: 0 },
        PartnerAccBalTrf: fig.pbt,
      },
    },
    PersumptiveInc44AD: { GrsTrnOverOrReceipt: 0, TotPersumptiveInc44AD: 0 },
    PersumptiveInc44ADA: { GrsReceipt: 0 },
    TotalPrsumptvIncUs44E: 0,
    NoBooksOfAccPL: {
      GrossReceipt: 0,
      GrsRcptAccPayeeOrBankMode: 0,
      GrsRcptOtherMode: 0,
      GrossProfit: 0,
      Expenses: 0,
      NetProfit: 0,
      GrossReceiptPrf: 0,
      GrsRcptAccPayeeOrBankModePrf: 0,
      GrsRcptOtherModePrf: 0,
      GrossProfitPrf: 0,
      ExpensesPrf: 0,
      NetProfitPrf: 0,
      TotBusinessProfession: 0,
    },
    TurnverFrmSpecActivity: 0,
    NetIncomeFrmSpecActivity: fig.intraday,
  };
}

/** ITR-6 PARTA_PL (company variant; TotalNumOfMonths is the schema-required 44AE counter). */
export function buildCompanyPL(fig: EntityBookFigures): Record<string, unknown> {
  return {
    CreditsToPL: {
      GrossProfitTrnsfFrmTrdAcc: fig.grossProfit,
      OthIncome: zeroOthIncome(),
      TotCreditsToPL: fig.grossProfit,
    },
    DebitsToPL: {
      DebitPlAcnt: entityDebitPlAcnt(fig, 'company'),
      TaxProvAppr: {
        ProvForCurrTax: 0,
        ProvDefTax: 0,
        ProfitAfterTax: fig.pbt,
        BalBFPrevYr: 0,
        AmtAvlAppr: fig.pbt,
        Appropriations: { TrfToReserves: 0, TotAppropriations: 0 },
        PartnerAccBalTrf: fig.pbt,
      },
    },
    TotalNumOfMonths: 0,
  };
}

/** ITR-6 PARTA_PLIndAS — schema-required even for non-IndAS companies; zero-filled. */
export function buildCompanyPLIndAS(): Record<string, unknown> {
  const zero: EntityBookFigures = {
    turnover: 0,
    purchases: 0,
    grossProfit: 0,
    npb: 0,
    partnerRemuneration: 0,
    partnerInterest: 0,
    otherExp: 0,
    pbidta: 0,
    pbt: 0,
    intraday: 0,
    foNetProfit: 0,
  };
  return {
    CreditsToPL: { GrossProfitTrnsfFrmTrdAcc: 0, OthIncome: zeroOthIncome(), TotCreditsToPL: 0 },
    DebitsToPL: {
      DebitPlAcnt: entityDebitPlAcnt(zero, 'company'),
      TaxProvAppr: {
        ProvForCurrTax: 0,
        ProvDefTax: 0,
        ProfitAfterTax: 0,
        BalBFPrevYr: 0,
        AmtAvlAppr: 0,
        Appropriations: { TrfToReserves: 0, TotAppropriations: 0 },
        PartnerAccBalTrf: 0,
      },
    },
    OtherComprnsvInc: { TotalComprIncome: 0 },
  };
}

/** ITR-5 PARTA_BS (partnership firm variant). */
export function buildFirmBS(input: TaxpayerInput): Record<string, unknown> {
  const bs = input.businessBooks?.balanceSheet;
  const capital = Math.round(bs?.capital ?? 0);
  const loans = Math.round(bs?.loans ?? 0);
  const fixedAssets = Math.round(bs?.fixedAssets ?? 0);
  const inv = Math.round(bs?.investments ?? 0);
  const debtors = Math.round(bs?.debtors ?? 0);
  const creditors = Math.round(bs?.creditors ?? 0);
  const cashBank = Math.round(bs?.cashBank ?? 0);
  const totCurrAsset = debtors + cashBank;
  const equityInstr = () => ({ ListedEquities: 0, UnListedEquities: 0, Total: 0 });
  return {
    FundSrc: {
      PartnerOrMemberFund: {
        PartnerOrMemberCap: capital,
        ResrNSurp: { RevResr: 0, CapResr: 0, StatResr: 0, OthResr: 0, CreditBalOfPLAccount: 0, TotResrNSurp: 0 },
        TotPartnerOrMemberFund: capital,
      },
      LoanFunds: {
        SecrLoan: {
          ForeignCurrLoan: 0,
          RupeeLoan: { FrmBank: 0, FrmOthrs: 0, TotRupeeLoan: 0 },
          TotSecrLoan: 0,
        },
        UnsecrLoan: {
          ForeignCurrencyLoans: 0,
          RupeeLoan: { FrmBank: loans, FrmPersonSpcfdUs40A2b: 0, FrmOthrs: 0, TotRupeeLoan: loans },
          TotUnSecrLoan: loans,
        },
        TotLoanFund: loans,
      },
      DeferredTax: 0,
      Advances: { FrmPersonSpcfdUs40A2b: 0, FrmOthers: 0, TotalAdvances: 0 },
      TotFundSrc: capital + loans,
    },
    FundApply: {
      FixedAsset: { GrossBlock: fixedAssets, Depreciation: 0, NetBlock: fixedAssets, CapWrkProg: 0, TotFixedAsset: fixedAssets },
      Investments: {
        LongTermInv: {
          InvInProperty: 0,
          EquityInstruments: equityInstr(),
          PreferenceShares: 0,
          GovtOrTrustSecurities: 0,
          DebenturesOrBonds: 0,
          MutualFunds: 0,
          Others: inv,
          TotLongTermInv: inv,
        },
        ShortTermInv: {
          EquityInstruments: equityInstr(),
          PreferenceShares: 0,
          GovtOrTrustSecurities: 0,
          DebenturesOrBonds: 0,
          MutualFunds: 0,
          Others: 0,
          TotShortTermInv: 0,
        },
        TotInvestments: inv,
      },
      CurrAssetLoanAdv: {
        CurrAsset: {
          Inventories: {
            RawMatl: 0,
            WorkInProgress: 0,
            FinOrTradGood: 0,
            StkInTrade: 0,
            StoresConsumables: 0,
            LooseTools: 0,
            Others: 0,
            TotInventries: 0,
          },
          SundryDebtorDtls: { OutstandindMorethanOneYr: 0, Others: debtors, TotalSundryDebtors: debtors },
          CashOrBankBal: { BankBal: cashBank, CashinHand: 0, Others: 0, TotCashOrBankBal: cashBank },
          OthCurrAsset: 0,
          TotCurrAsset: totCurrAsset,
        },
        LoanAdv: {
          AdvRecoverable: 0,
          Deposits: 0,
          BalWithRevAuth: 0,
          TotLoanAdv: 0,
          LoanAdvIncluded: { PurposeOFBusOrProf: 0, NotForPurposeOFBusOrProf: 0 },
        },
        TotCurrAssetLoanAdv: totCurrAsset,
        CurrLiabilitiesProv: {
          CurrLiabilities: {
            SundryCreditorDtls: { OutstandindMorethanOneYr: 0, Others: creditors, TotalSundryCreditors: creditors },
            LiabForLeasedAsset: 0,
            AccrIntonLeasedAsset: 0,
            AccrIntNotDue: 0,
            IncRecvdInAdv: 0,
            OtherPayables: 0,
            TotCurrLiabilities: creditors,
          },
          Provisions: { ITProvision: 0, ELSuperAnnGratProvision: 0, OthProvision: 0, TotProvisions: 0 },
          TotCurrLiabilitiesProvision: creditors,
        },
        NetCurrAsset: totCurrAsset - creditors,
      },
      MiscAdjust: { MiscExpndr: 0, DefTaxAsset: 0, AccumultedLosses: 0, TotMiscAdjust: 0 },
      TotFundApply: fixedAssets + inv + totCurrAsset - creditors,
    },
  };
}

/** ITR-6 PARTA_BSFor6FrmAY13 (Schedule VI company balance sheet). */
export function buildCompanyBS(input: TaxpayerInput): Record<string, unknown> {
  const bs = input.businessBooks?.balanceSheet;
  const capital = Math.round(bs?.capital ?? 0);
  const loans = Math.round(bs?.loans ?? 0);
  const fixedAssets = Math.round(bs?.fixedAssets ?? 0);
  const inv = Math.round(bs?.investments ?? 0);
  const debtors = Math.round(bs?.debtors ?? 0);
  const creditors = Math.round(bs?.creditors ?? 0);
  const cashBank = Math.round(bs?.cashBank ?? 0);
  const totNonCurrAssets = fixedAssets + inv;
  const totCurrAssets = debtors + cashBank;
  const totNonCurrLiab = loans;
  const totCurrLiab = creditors;
  return {
    EquityAndLiablities: {
      ShareHolderFund: {
        ShareCapital: { Authorised: 0, IssuedSubsPaidUp: capital, SubscribedNotFullyPaid: 0, TotShareCapital: capital },
        ResrNSurp: {
          CapResr: 0,
          CapRedempResr: 0,
          SecurPremResr: 0,
          DebunRedResr: 0,
          RevResr: 0,
          ShareOptOSAmount: 0,
          OtherResrvTotal: 0,
          PLAccount: 0,
          TotResrNSurp: 0,
        },
        MoneyRecvdAgainstShares: 0,
        TotShareHolderFund: capital,
      },
      ShareAppMoneyAllot: { PendingLtOneYr: 0, PendingMtOneYr: 0, Total: 0 },
      NonCurrLiabilities: {
        LongTermBorrowings: {
          BondsDebentures: { ForeignCurrency: 0, Rupee: 0, Total: 0 },
          TermLoans: {
            ForeignCurrency: 0,
            RupeeLoans: { FromBanks: loans, FromOthers: 0, Total: loans },
            TotalTermLoans: loans,
          },
          DeferredPymtLiabilities: 0,
          DepositsFrmRelatedParties: 0,
          OtherDeposits: 0,
          LoansAndAdv: 0,
          OthersLoanAdv: 0,
          LongTermMaturities: 0,
          TotalLTBorrowings: loans,
        },
        NetDefferedTaxLiability: 0,
        OthLongTermLiablities: { TradePayables: 0, Others: 0, TotalOthLtLiabilities: 0 },
        LongTermProvisions: { ProvEmpBenefits: 0, Others: 0, Total: 0 },
        TotalNonCurrLiabilites: totNonCurrLiab,
      },
      CurrentLiabilities: {
        ShortTrmBorrowings: {
          LoansRepaybleOnDemand: { FromBanks: 0, FrmNonBanking: 0, OthFinanceInst: 0, Others: 0, TotLoansRepaybleOnDemand: 0 },
          DepositsFrmRelatedParties: 0,
          LoansAndAdv: 0,
          OthLoansAndAdv: 0,
          OthDeposits: 0,
          TotShortTrmBorrowings: 0,
        },
        TradePayables: { OSMoreThanOneYr: 0, Others: creditors, TotalTradePayables: creditors },
        OthCurrLiabilities: {
          CurrMatOnLTDebt: 0,
          CurrMatFinanceOblg: 0,
          AccrInterestNotDue: 0,
          AccrInterest: 0,
          IncRecvdAdvance: 0,
          UnpaidDividend: 0,
          AppMonyRecvdAllotSecurities: 0,
          UnpaidMatDeposits: 0,
          UnpaidMatureDebenture: 0,
          OthPayables: 0,
          TotOthCurrLiabilities: 0,
        },
        ShortTermProv: { EmpBenefitProv: 0, ITProvision: 0, ProposedDividend: 0, TaxOnDividend: 0, OthProvision: 0, TotShortTermProvisions: 0 },
        TotCurrLiabilitiesProvision: totCurrLiab,
      },
      TotEquityAndLiabilities: capital + totNonCurrLiab + totCurrLiab,
    },
    Assets: {
      NonCurrAssets: {
        FixedAsset: {
          Tangible: { GrossBlock: fixedAssets, Depreciation: 0, ImpairmentLosses: 0, NetBlock: fixedAssets },
          InTangible: { GrossBlock: 0, Amortization: 0, ImpairmentLosses: 0, NetBlock: 0 },
          CapWrkProg: 0,
          IntangibleAssetUnDev: 0,
          TotFixedAsset: fixedAssets,
        },
        NonCurrInvstmnts: {
          InvInProperty: 0,
          EquityInstruments: { ListedEquities: 0, UnListedEquities: 0, Total: 0 },
          PreferenceShares: 0,
          GovtOrTrustSecurities: 0,
          DebenturesOrBonds: 0,
          MutualFunds: 0,
          InvstmntInPrtnrShipFirm: 0,
          OtherInvstmnts: inv,
          TotNonCurrInvstmnts: inv,
        },
        NetDeferredTaxAssets: 0,
        LongTrmLoanAdv: {
          CapitalAdv: 0,
          SecurityDeposits: 0,
          LoanAdvRelatedParties: 0,
          OthLoanAdv: 0,
          TotLTLoanAdv: 0,
          LTLoanAdvDtls: { BusOrProf: 0, NotForBusOrProf: 0, ShareHolderUs2_22: 0 },
        },
        OthNonCurrAssets: {
          LTTradeReceivables: { Secured: 0, Unsecured: 0, Doubtful: 0, TotOthNonCurrAssets: 0 },
          Others: 0,
          Total: 0,
          NonCurrAssetUs2_22: 0,
        },
        TotNonCurrAssets: totNonCurrAssets,
      },
      CurrentAssets: {
        CurrInvstmnts: {
          EquityInstruments: { ListedEquities: 0, UnListedEquities: 0, Total: 0 },
          PreferenceShares: 0,
          GovtOrTrustSecurities: 0,
          DebenturesOrBonds: 0,
          MutualFunds: 0,
          InvstmntInPrtnrShipFirm: 0,
          OtherInvstmnts: 0,
          TotCurrInvstmnts: 0,
        },
        Inventories: {
          RawMatl: 0,
          WorkInProgress: 0,
          FinOrTradGood: 0,
          StkInTrade: 0,
          StoresConsumables: 0,
          LooseTools: 0,
          Others: 0,
          TotInventries: 0,
        },
        TradeReceivables: { OSMoreThanSixMonths: 0, Others: debtors, TotalTradeReceivables: debtors },
        CashNCashEquivalents: { BalWithBanks: cashBank, ChequesDrafts: 0, CashInHand: 0, Others: 0, TotCashNCashEquivalents: cashBank },
        TotShortTermLoanAdv: {
          LoanAdv: 0,
          Others: 0,
          TotShrtTermLoans: 0,
          STLoanAdvDtls: { BusOrProf: 0, NotForBusOrProf: 0, ShareHolderUs2_22: 0 },
        },
        OtherCurrAssets: 0,
        TotCurrAssets: totCurrAssets,
      },
    },
    TotalAssets: totNonCurrAssets + totCurrAssets,
  };
}

/** ITR-6 PARTA_BSIndAS — schema-required even for non-IndAS companies; zero-filled. */
export function buildCompanyBSIndAS(): Record<string, unknown> {
  return {
    EquityAndLiablities: {
      Equity: {
        EquityShareCapital: { Authorised: 0, IssuedSubsPaidUp: 0, SubscribedNotFullyPaid: 0, TotShareCapital: 0 },
        OtherEquityReserv: {
          CapRedempResr: 0,
          DebunRedResr: 0,
          ShareOptOSAmount: 0,
          TotalOtherResrv: 0,
          RetainedEarngs: 0,
          TotResrNRetEar: 0,
          TotalEquity: 0,
        },
      },
      Liabilities: {
        NonCurrLiabilities: {
          FinancialLiabilities: {
            BondsDebentures: { ForeignCurrency: 0, Rupee: 0, Total: 0 },
            TermLoans: { ForeignCurrency: 0, RupeeLoans: { FromBanks: 0, FromOthers: 0, Total: 0 }, TotalTermLoans: 0 },
            DeferredPymtLiabilities: 0,
            Deposits: 0,
            LoansReltdParties: 0,
            LongTermMaturities: 0,
            LiabilityComp: 0,
            OtherLoans: 0,
            TotalLTBorrowings: 0,
            TradePayables: 0,
            OtherFinancialLiab: 0,
          },
          Provisions: { ProvEmpBenefits: 0, TotalProvisions: 0 },
          DefrdTaxCurrLiabilites: 0,
          OtherNonCurLiabilites: { Advances: 0, TotalOthNonCurrLiab: 0 },
          TotalNonCurrLiab: 0,
        },
        CurrentLiabilities: {
          FinancialLiabBorrowings: {
            LoansRepaybleOnDemand: { FromBanks: 0, FrmOtherParties: 0, TotLoansRepaybleOnDemand: 0 },
            LoansFrmRelatedParties: 0,
            Deposits: 0,
            TotalBorrowings: 0,
            TradePayables: 0,
          },
          OthFinancialLiabilities: {
            CurrMatOnLTDebt: 0,
            CurrMatFinanceOblg: 0,
            AccrInterest: 0,
            UnpaidDividend: 0,
            AppMonyRecvdAllotSecurities: 0,
            UnpaidMatDeposits: 0,
            UnpaidMatureDebenture: 0,
            TotOthFinancialLiab: 0,
          },
          TottalFinancialLiab: 0,
          OtherCuurLiabilities: { RevenueRecvdAdvance: 0, OthersAdvTotal: 0, TotalOthCurrLiab: 0 },
          Provosions: { ProvosionEmpBenft: 0, TotalProvosions: 0 },
          CurrTaxLiabilities: 0,
          TotalCurrentLiab: 0,
          TotalEquityLiab: 0,
        },
      },
    },
    Assets: {
      NonCurrAssets: {
        PropertyPlantEquip: {
          GrossBlock: 0,
          Depreciation: 0,
          ImpairmentLosses: 0,
          NetBlock: 0,
          CapWrkProg: 0,
          InvstPropGrossBlock: 0,
          InvstPropDepreciation: 0,
          InvstPropImprLosses: 0,
          InvstPropNetBlock: 0,
          GoodWlGrossBlock: 0,
          GoodWlImprLosses: 0,
          GoodWlNetBlock: 0,
          OthIntAstGrossBlock: 0,
          OthIntAstAmortisation: 0,
          OthIntAstImprLosses: 0,
          OthIntAstNetBlock: 0,
          IntAstUndrDevlpmnt: 0,
          BioAstGrossBlock: 0,
          BioAstImprLosses: 0,
          BioAstNetBlock: 0,
          FinancialAssets: {
            Investments: {
              ListedEquities: 0,
              UnListedEquities: 0,
              Total: 0,
              InvstPrfShares: 0,
              InvstGovtTrust: 0,
              InvstInDebenture: 0,
              InvstInMutualFunds: 0,
              InvstInPartnershpFirm: 0,
              TotalNonCurrentInvst: 0,
            },
            TradeReceivables: { SecuredConsGoods: 0, UnSecuredConsGoods: 0, Doubtful: 0, TotalTradeReceivbls: 0 },
            Loans: {
              SecurityDepsts: 0,
              LoansRltdParties: 0,
              TotalLoans: 0,
              LoansBPPurpose: 0,
              LoansNotBPPurpose: 0,
              LoansToShrHolders: 0,
            },
            OtherFinacialAssets: { BankDeposits: 0, OtherDeposits: 0, TotalOthFinancialAsst: 0, DefrdTaxAsst: 0 },
            OtherNonCurrentAssets: { CapitalAdvanc: 0, AdvancOthCapital: 0, TotalNonCurrAsst: 0, NonCurrAsstDueShrHldr: 0 },
            TotalNonCurrntAsst: 0,
          },
        },
      },
      CurrentAssets: {
        Inventories: {
          RawMaterials: 0,
          WorkInProgress: 0,
          FinishedGoods: 0,
          StockInTrade: 0,
          StoresSpares: 0,
          LooseTools: 0,
          Others: 0,
          TotalInventories: 0,
        },
        FinancialAssets: {
          Investments: {
            ListedEquities: 0,
            UnListedEquities: 0,
            Total: 0,
            InvstPrfShares: 0,
            InvstGovtTrust: 0,
            InvstInDebenture: 0,
            InvstInMutualFunds: 0,
            InvstInPartnershpFirm: 0,
            OtherInvestment: 0,
            TotalCurrentInvst: 0,
          },
          TradeReceivables: { SecuredConsGoods: 0, UnSecuredConsGoods: 0, Doubtful: 0, TotalTradeReceivbls: 0 },
          CashEquivalents: { BalancesWithBanks: 0, ChequeDraftsInHand: 0, CashOnHand: 0, TotalCashEquivalents: 0, BankBalanceOther: 0 },
          Loans: {
            SecurityDepsts: 0,
            LoansRltdParties: 0,
            TotalLoans: 0,
            LoansBPPurpose: 0,
            LoansNotBPPurpose: 0,
            LoansToShrHolders: 0,
          },
          OtherFinancialAsst: 0,
          TotalFinancialAsst: 0,
          CurrentTaxAsst: 0,
          OtherCurrentAssets: { AdvancOthCapital: 0, TotalOthCurrentAsst: 0, TotalCurrAsst: 0 },
        },
      },
    },
    TotalAssets: 0,
  };
}

/** CorpScheduleBP for ITR-5 ('firm') and ITR-6 ('company'). */
export function buildCorpScheduleBP(fig: EntityBookFigures, variant: 'firm' | 'company'): Record<string, unknown> {
  const profBfrTax = fig.npb + fig.foNetProfit + fig.intraday;
  const nonSpec = fig.npb + fig.foNetProfit;
  const isFirm = variant === 'firm';

  const profitLossInclRefrdSec = isFirm
    ? {
        ProfitLossUs44AD: 0,
        ProfitLossUs44ADA: 0,
        ProfitLossUs44AE: 0,
        ProfitLossUs44B: 0,
        ProfitLossUs44BB: 0,
        ProfitLossUs44BBA: 0,
        ProfitLossUs44BBC: 0,
        ProfitLossUs44BBD: 0,
        ProfitLossUs44DA: 0,
        FirstSchITActOthr115B: 0,
      }
    : {
        ProfitLossUs44AE: 0,
        ProfitLossUs44B: 0,
        ProfitLossUs44BB: 0,
        ProfitLossUs44BBA: 0,
        ProfitLossUs44BBB: 0,
        ProfitLossUs44BBC: 0,
        ProfitLossUs44BBD: 0,
        ProfitLossUs44D: 0,
        ProfitLossUs44DA: 0,
        ProfitChapterXIIG: 0,
        FirstSchITActOthr115B: 0,
      };

  const deemedProfitBusUs = isFirm
    ? {
        Section44AD: 0,
        Section44ADA: 0,
        Section44AE: 0,
        Section44B: 0,
        Section44BB: 0,
        Section44BBA: 0,
        Section44BBC: 0,
        Section44BBD: 0,
        Section44DA: 0,
        FirstSchTActOther: 0,
        TotDeemedProfitBusUs: 0,
      }
    : {
        Section44AE: 0,
        Section44B: 0,
        Section44BB: 0,
        Section44BBA: 0,
        Section44BBC: 0,
        Section44BBD: 0,
        Section44BBB: 0,
        Section44D: 0,
        Section44DA: 0,
        ChapterXIIG: 0,
        FirstSchTActOther: 0,
        TotDeemedProfitBusUs: 0,
      };

  return {
    BusinessIncOthThanSpec: {
      ProfBfrTaxPL: profBfrTax,
      NetPLFromSpecBus: fig.intraday,
      NetProfLossSpecifiedBus: 0,
      IncRecCredPLOthHeadDtls: {
        HouseProperty: 0,
        CapitalGains: 0,
        OtherSources: 0,
        Dividend: 0,
        OtherThanDividend: 0,
        UnderSec115BBF: 0,
        UnderSec115BBG: 0,
      },
      PLUs44sChapXIIGOthrUs115B: 0,
      ProfitLossInclRefrdSec: profitLossInclRefrdSec,
      ...(!isFirm ? { PLUs44sChapXIIGUs115B: 0 } : {}),
      TotalProfitFrmActCvrd: 0,
      ...(!isFirm ? { ProfitFrmEligBus10TIA: 0 } : {}),
      ProfitFrmActCvrd: {
        ProfitFrmActCvrdUndrRule7: 0,
        ProfitFrmActCvrdUndrRule7A: 0,
        ProfitFrmActCvrdUndrRule7B1: 0,
        ProfitFrmActCvrdUndrRule7B1A: 0,
        ProfitFrmActCvrdUndrRule8: 0,
      },
      IncCredPL: { FirmShareInc: 0, AOPBOISharInc: 0, OthExempInc: 0, TotExempInc: 0 },
      BalancePLOthThanSpecBus: nonSpec,
      ExpDebToPLOthHeadDtls: { HouseProperty: 0, CapitalGains: 0, OtherSources: 0, UnderSec115BBF: 0, UnderSec115BBG: 0 },
      ExpDebToPLExemptInc: 0,
      ExpDebToPLExemptIncDisAllwUs14A: 0,
      TotExpDebPL: 0,
      AdjustedPLOthThanSpecBus: nonSpec,
      DepreciationDebPLCosAct: 0,
      DepreciationAllowITAct32: { DepreciationAllowUs32_1_ii: 0, DepreciationAllowUs32_1_i: 0, TotDeprAllowITAct: 0 },
      AdjustPLAfterDeprOthSpecInc: nonSpec,
      AmtDebPLDisallowUs36: 0,
      AmtDebPLDisallowUs37: 0,
      AmtDebPLDisallowUs40: 0,
      AmtDebPLDisallowUs40A: 0,
      AmtDebPLDisallowUs43B: 0,
      InterestDisAllowUs23SMEAct: 0,
      DeemIncUs41: 0,
      DeemIncUs3380HHD80IA: 0,
      DeemIncUs43CA: 0,
      ...(isFirm ? { OthItemDisallowUs28To44DB: 0 } : { OthItemDisallowUs28To44DA: 0 }),
      AnyOthIncNotInclInExpDisallowPL: 0,
      ...(isFirm ? { SalaryExpDisallowPL: 0, BonusExpDisallowPL: 0 } : {}),
      CommissionExpDisallowPL: 0,
      InterestExpDisallowPL: 0,
      OthersExpDisallowPL: 0,
      IncProfDecLossAccICDSAdj: 0,
      TotAfterAddToPLDeprOthSpecInc: nonSpec,
      DeductUs32_1_iii: 0,
      ...(!isFirm ? { Amt32AC: 0 } : {}),
      DebPLUs35ExcessAmt: 0,
      AmtDisallUs40NowAllow: 0,
      AmtDisallUs43BNowAllow: 0,
      AnyOthAmtAllDeduct: 0,
      DecProfIncLossAccICDSAdj: 0,
      TotDeductionAmts: 0,
      PLAftAdjDedBusOthThanSpec: nonSpec,
      DeemedProfitBusUs: deemedProfitBusUs,
      NetPLAftAdjBusOthThanSpec: nonSpec,
      NetPLBusOthThanSpec7A7B7C: nonSpec,
      ChrgblIncUndrRule7: 0,
      DeemedChrgblIncUndrRule7A: 0,
      DeemedChrgblIncUndrRule7B1: 0,
      DeemedChrgblIncUndrRule7B1A: 0,
      DeemedChrgblIncUndrRule8: 0,
      IncomeOtherThanRule: nonSpec,
      BalIncDeemedFrmAgri: 0,
    },
    SpecBusinessInc: {
      NetPLFrmSpecBus: fig.intraday,
      ...(isFirm ? { AdditionUs28to44DB: 0, DeductUs28to44DB: 0 } : { AdditionUs28to44DA: 0, DeductUs28to44DA: 0 }),
      AdjustedPLFrmSpecuBus: fig.intraday,
    },
    IncSpecifiedBusiness: {
      NetPLFrmSpecifiedBus: 0,
      ...(isFirm ? { AddSec28to44DB: 0, DedSec28to44DBOTDedSec35AD: 0 } : { AddSec28to44DA: 0, DedSec28to44DAOTDedSec35AD: 0 }),
      ProfitLossSpecifiedBusiness: 0,
      ...(!isFirm ? { DedSec35AD1: 0 } : {}),
      ProfitLossSpecifiedBusFinal: 0,
    },
    IncChrgUnHdProftGain: nonSpec + fig.intraday,
    BusSetoffCurrYr: { LossSetOffOnBusLoss: 0, TotLossSetOffOnBus: 0, LossRemainSetOffOnBus: 0 },
  };
}

export interface EntityIncomeHeads {
  hpIncome: number;
  bpNonSpec: number;
  specInc: number;
  specLossCF: number;
  busLoss: number;
  hpLoss: number;
  stcg20: number;
  ltcg125: number;
  vdaGain: number;
  totalCG: number;
  othSrc: number;
  busPos: number;
  totalTI: number;
  curYrLoss: number;
  balAfterLoss: number;
}

export function entityIncomeHeads(input: TaxpayerInput, _comparison: TaxComparisonResult): EntityIncomeHeads {
  // Entities have no regime; HP loss up to ₹2L set-off applies (matches computeEntityTax).
  const hpIncome = Math.round(Math.max(-200_000, input.netHousePropertyIncome));
  const bpNonSpec = Math.round(input.businessNetProfit + input.foNetProfit);
  const specInc = Math.max(0, Math.round(input.intradayProfit));
  const specLossCF = Math.max(0, -Math.round(input.intradayProfit));
  const busLoss = Math.max(0, -bpNonSpec);
  const hpLoss = hpIncome < 0 ? Math.abs(hpIncome) : 0;
  const stcg20 = Math.round(Math.max(0, input.stcg111A));
  const ltcg125 = Math.round(Math.max(0, input.ltcg112A + input.otherCapitalGains));
  const vdaGain = Math.round(Math.max(0, input.vdaNetGain));
  const totalCG = stcg20 + ltcg125 + vdaGain;
  const othSrc = Math.round(Math.max(0, input.otherSourcesInterest + input.dividends + input.foreignIncome));
  const busPos = Math.max(0, bpNonSpec) + specInc;
  const totalTI = Math.max(0, hpIncome) + busPos + totalCG + othSrc;
  const curYrLoss = hpLoss + busLoss;
  const balAfterLoss = Math.max(0, totalTI - curYrLoss);
  return { hpIncome, bpNonSpec, specInc, specLossCF, busLoss, hpLoss, stcg20, ltcg125, vdaGain, totalCG, othSrc, busPos, totalTI, curYrLoss, balAfterLoss };
}

export function buildCapGainBlock(h: EntityIncomeHeads): Record<string, unknown> {
  return {
    ShortTerm: {
      ShortTerm20Per: h.stcg20,
      ShortTerm30Per: 0,
      ShortTermAppRate: 0,
      ShortTermSplRateDTAA: 0,
      TotalShortTerm: h.stcg20,
    },
    LongTerm: { LongTerm12_5Per: h.ltcg125, LongTermSplRateDTAA: 0, TotalLongTerm: h.ltcg125 },
    ShortTermLongTermTotal: h.stcg20 + h.ltcg125,
    CapGains30Per115BBH: h.vdaGain,
    TotalCapGains: h.totalCG,
  };
}

/** PartB-TI for ITR-5 ('firm') / ITR-6 ('company'); no Salaries head for entities. */
export function buildEntityPartBTI(
  input: TaxpayerInput,
  comparison: TaxComparisonResult,
  h: EntityIncomeHeads,
  variant: 'firm' | 'company'
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const chapterVIA = Math.round(rec.chapterVIADeductions);
  return {
    IncomeFromHP: Math.max(0, h.hpIncome),
    ProfBusGain: {
      ProfGainNoSpecBus: Math.max(0, h.bpNonSpec),
      ...(variant === 'company' ? { IncmForeignCompRule10TIA: 0 } : {}),
      ProfGainSpecBus: h.specInc,
      ProfGainSpecifiedBus: 0,
      IncChrgblTaxSplRate: 0,
      TotProfBusGain: h.busPos,
    },
    CapGain: buildCapGainBlock(h),
    IncFromOS: { OtherSrcThanOwnRaceHorse: h.othSrc, IncChargblSplRate: 0, FromOwnRaceHorse: 0, TotIncFromOS: h.othSrc },
    TotalTI: h.totalTI,
    CurrentYearLoss: h.curYrLoss,
    BalanceAfterSetoffLosses: h.balAfterLoss,
    BroughtFwdLossesSetoff: 0,
    GrossTotalIncome: h.balAfterLoss,
    IncChargeTaxSplRate111A112: h.totalCG,
    DeductionsUndSchVIADtl: { PartBchapterVIA: chapterVIA, PartCchapterVIA: 0, TotDeductUndSchVIA: chapterVIA },
    DeductionsUnder10Aor10AA: 0,
    TotalIncome: Math.round(rec.totalTaxableIncome),
    IncChargeableTaxSplRates: h.totalCG,
    ...(variant === 'company' ? { IncChargeableTaxNormalRates: Math.round(rec.normalTaxableIncome) } : {}),
    NetAgricultureIncomeOrOtherIncomeForRate: Math.round(Math.max(0, input.agriculturalIncome)),
    ...(variant === 'firm' ? { AggregateIncome: Math.round(rec.normalTaxableIncome) } : {}),
    LossesOfCurrentYearCarriedFwd: h.specLossCF,
  };
}
