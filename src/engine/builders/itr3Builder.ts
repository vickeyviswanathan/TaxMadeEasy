import type { TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import {
  PLACEHOLDER_BANK_ROW,
  bankDetailRow,
  bflaNoBfRow,
  buildPersonalInfo,
  buildVerification,
  creationInfo,
  incCylaRow,
  selectRefundBank,
} from './shared';

/** ITR-3 ScheduleBFLA non-salary rows also require the unabsorbed-depreciation / 35(4) set-off fields. */
function bflaRow3(amt: number): Record<string, unknown> {
  return {
    IncBFLA: {
      IncOfCurYrUndHeadFromCYLA: amt,
      BFlossPrevYrUndSameHeadSetoff: 0,
      BFUnabsorbedDeprSetoff: 0,
      BFAllUs35Cl4Setoff: 0,
      IncOfCurYrAfterSetOffBFLosses: amt,
    },
  };
}

export function buildITR3JsonDraft(
  input: TaxpayerInput,
  comparison: TaxComparisonResult
): Record<string, unknown> {
  const rec = comparison[comparison.recommended];
  const optOld = comparison.recommended === 'old';
  const netSalary = Math.max(0, Math.round(input.grossSalary - rec.standardDeduction - rec.hraExemption));
  const hpIncome = Math.round(
    optOld ? Math.max(-200_000, input.netHousePropertyIncome) : Math.max(0, input.netHousePropertyIncome)
  );
  const stcg20 = Math.round(Math.max(0, input.stcg111A));
  const ltcg125 = Math.round(Math.max(0, input.ltcg112A + input.otherCapitalGains));
  const vdaGain = Math.round(Math.max(0, input.vdaNetGain));
  const totalCG = stcg20 + ltcg125 + vdaGain;
  const othSrc = Math.round(Math.max(0, input.otherSourcesInterest + input.dividends + input.foreignIncome));

  // Business & profession buckets: F&O is non-speculative business (Sec 43(5)),
  // intraday equity is speculative business.
  const books = input.businessBooks;
  const netProfitPerBooks = Math.round(books?.netProfitPerBooks ?? input.businessNetProfit);
  const bpNonSpec = Math.round(input.businessNetProfit + input.foNetProfit);
  const specInc = Math.max(0, Math.round(input.intradayProfit));
  const specLossCF = Math.max(0, -Math.round(input.intradayProfit));
  const busLoss = Math.max(0, -bpNonSpec);
  const hpLoss = hpIncome < 0 ? Math.abs(hpIncome) : 0;
  const curYrLoss = hpLoss + busLoss;

  const busPos = Math.max(0, bpNonSpec) + specInc;
  const totalTI = netSalary + Math.max(0, hpIncome) + busPos + totalCG + othSrc;
  const balAfterLoss = Math.max(0, totalTI - curYrLoss);
  const refundDue = Math.max(0, -rec.netPayableOrRefund);
  const balTaxPayable = Math.max(0, rec.netPayableOrRefund);
  const today = new Date().toISOString().slice(0, 10);

  const city = input.addressProfile?.city?.trim();
  const bank = selectRefundBank(input);
  const resStatus = input.residency === 'NRI' ? 'NRI' : 'RES';

  // ----- PartA_BS (balance sheet; heads we do not model are zero-filled) -----
  const bs = books?.balanceSheet;
  const capital = Math.round(bs?.capital ?? 0);
  const loans = Math.round(bs?.loans ?? 0);
  const fixedAssets = Math.round(bs?.fixedAssets ?? 0);
  const inv = Math.round(bs?.investments ?? 0);
  const debtors = Math.round(bs?.debtors ?? 0);
  const creditors = Math.round(bs?.creditors ?? 0);
  const cashBank = Math.round(bs?.cashBank ?? 0);
  const totCurrAsset = debtors + cashBank;

  const partA_BS = {
    FundSrc: {
      PropFund: {
        PropCap: capital,
        ResrNSurp: { RevResr: 0, CapResr: 0, StatResr: 0, OthResr: 0, TotResrNSurp: 0 },
        TotPropFund: capital,
      },
      LoanFunds: {
        SecrLoan: {
          ForeignCurrLoan: 0,
          RupeeLoan: { FrmBank: 0, FrmOthrs: 0, TotRupeeLoan: 0 },
          TotSecrLoan: 0,
        },
        UnsecrLoan: { FrmBank: loans, FrmOthrs: 0, TotUnSecrLoan: loans },
        TotLoanFund: loans,
      },
      DeferredTax: 0,
      Advances: { FromPrsn: 0, FromOthers: 0, TotalAdvances: 0 },
      TotFundSrc: capital + loans,
    },
    FundApply: {
      FixedAsset: {
        GrossBlock: fixedAssets,
        Depreciation: 0,
        NetBlock: fixedAssets,
        CapWrkProg: 0,
        TotFixedAsset: fixedAssets,
      },
      Investments: {
        LongTermInv: { GovtOthSecQuoted: 0, GovOthSecUnQoted: 0, TotLongTermInv: 0 },
        TradeInv: { EquityShares: inv, PreferShares: 0, Debenture: 0, TotTradeInv: inv },
        TotInvestments: inv,
      },
      CurrAssetLoanAdv: {
        CurrAsset: {
          Inventories: {
            StoresConsumables: 0,
            RawMatl: 0,
            StkInProcess: 0,
            FinOrTradGood: 0,
            TotInventries: 0,
          },
          SndryDebtors: debtors,
          CashOrBankBal: { CashinHand: 0, BankBal: cashBank, TotCashOrBankBal: cashBank },
          OthCurrAsset: 0,
          TotCurrAsset: totCurrAsset,
        },
        LoanAdv: { AdvRecoverable: 0, Deposits: 0, BalWithRevAuth: 0, TotLoanAdv: 0 },
        TotCurrAssetLoanAdv: totCurrAsset,
        CurrLiabilitiesProv: {
          CurrLiabilities: {
            SundryCred: creditors,
            LiabForLeasedAsset: 0,
            AccrIntonLeasedAsset: 0,
            AccrIntNotDue: 0,
            TotCurrLiabilities: creditors,
          },
          Provisions: { ITProvision: 0, ELSuperAnnGratProvision: 0, OthProvision: 0, TotProvisions: 0 },
          TotCurrLiabilitiesProvision: creditors,
        },
        NetCurrAsset: totCurrAsset - creditors,
      },
      MiscAdjust: { MiscExpndr: 0, DefTaxAsset: 0, AccumaltedLosses: 0, TotMiscAdjust: 0 },
      TotFundApply: fixedAssets + inv + totCurrAsset - creditors,
    },
  };

  // ----- PartA_PL (P&L; expense lines beyond a residual OtherExpenses are zero-filled) -----
  const turnover = Math.round(books?.turnover ?? input.businessTurnover);
  const purchases = Math.round(books?.purchases ?? 0);
  const grossProfit = turnover - purchases;
  const npb = netProfitPerBooks;
  const otherExp = Math.max(0, grossProfit - npb);
  const pbt = grossProfit - otherExp;

  const partA_PL = {
    CreditsToPL: {
      GrossProfitTrnsfFrmTrdAcc: grossProfit,
      OthIncome: {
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
      },
      TotCreditsToPL: grossProfit,
    },
    DebitsToPL: {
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
      OtherExpenses: otherExp,
      BadDebtDtls: { BadDebtAmtDtlsTotal: 0, OthersPANNotAvlblDtlTotal: 0, OthersAmtLt1Lakh: 0, BadDebt: 0 },
      ProvForBadDoubtDebt: 0,
      OthProvisionsExpdr: 0,
      PBIDTA: pbt,
      InterestExpdrtDtls: { NonResOtherCompany: 0, Others: 0, InterestExpdr: 0 },
      DepreciationAmort: 0,
      PBT: pbt,
    },
    TaxProvAppr: {
      ProvForCurrTax: 0,
      ProvDefTax: 0,
      ProfitAfterTax: pbt,
      BalBFPrevYr: 0,
      AmtAvlAppr: pbt,
      TrfToReserves: 0,
      ProprietorAccBalTrf: pbt,
    },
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
    NetIncomeFrmSpecActivity: Math.round(input.intradayProfit),
  };

  // ----- ScheduleBP (computation of business income) -----
  const profBfrTax = npb + Math.round(input.foNetProfit) + Math.round(input.intradayProfit);
  const nonSpecChain = profBfrTax - Math.round(input.intradayProfit); // = npb + F&O

  const scheduleBP = {
    BusinessIncOthThanSpec: {
      ProfBfrTaxPL: profBfrTax,
      NetPLFromSpecBus: Math.round(input.intradayProfit),
      NetPLFromSpecifiedBus: 0,
      IncRecCredPLOthHeadDtls: {
        Salary: 0,
        HouseProperty: 0,
        CapitalGains: 0,
        OtherSources: 0,
        Dividend: 0,
        OtherThanDividend: 0,
        Us115BBF: 0,
        Us115BBG: 0,
        '115BBH': 0,
      },
      PLUs44sChapXIIG: 0,
      ProfitLossInclRefrdSec: {
        ProfitLossUs44AD: 0,
        ProfitLossUs44ADA: 0,
        ProfitLossUs44AE: 0,
        ProfitLossUs44B: 0,
        ProfitLossUs44BB: 0,
        ProfitLossUs44BBA: 0,
        ProfitLossUs44BBC: 0,
        ProfitLossUs44BBD: 0,
        ProfitLossUs44DA: 0,
      },
      TotalProfitFrmActCvrd: 0,
      ProfitFrmActCvrd: {
        ProfitFrmActCvrdUndrRule7: 0,
        ProfitFrmActCvrdUndrRule7A: 0,
        ProfitFrmActCvrdUndrRule7B1: 0,
        ProfitFrmActCvrdUndrRule7B1A: 0,
        ProfitFrmActCvrdUndrRule8: 0,
      },
      IncCredPL: { FirmShareInc: 0, AOPBOISharInc: 0, OthExempInc: 0, TotExempIncPL: 0 },
      BalancePLOthThanSpecBus: nonSpecChain,
      ExpDebToPLOthHeadDtls: {
        Salary: 0,
        HouseProperty: 0,
        CapitalGains: 0,
        OtherSources: 0,
        Us115BBF: 0,
        Us115BBG: 0,
        '115BBH': 0,
      },
      ExpDebToPLExemptInc: 0,
      ExpDebToPLExemptIncDisAllwUs14A: 0,
      TotExpDebPL: 0,
      AdjustedPLOthThanSpecBus: nonSpecChain,
      DepreciationDebPLCosAct: 0,
      DepreciationAllowITAct32: { DepreciationAllowUs32_1_ii: 0, DepreciationAllowUs32_1_i: 0, TotDeprAllowITAct: 0 },
      AdjustPLAfterDeprOthSpecInc: nonSpecChain,
      AmtDebPLDisallowUs36: 0,
      AmtDebPLDisallowUs37: 0,
      AmtDebPLDisallowUs40: 0,
      AmtDebPLDisallowUs40A: 0,
      AmtDebPLDisallowUs43B: 0,
      InterestDisAllowUs23SMEAct: 0,
      DeemIncUs41: 0,
      DeemIncUs3380HHD80IA: 0,
      DeemIncUs43CA: 0,
      OthItemDisallowUs28To44DA: 0,
      AnyOthIncNotInclInExpDisallowPL: 0,
      AnyOthIncNotInclInSalary: 0,
      AnyOthIncNotInclInBonus: 0,
      AnyOthIncNotInclInCommission: 0,
      AnyOthIncNotInclInInterest: 0,
      AnyOthIncNotInclInOthers: 0,
      IncProfDecLossAccICDSAdj: 0,
      TotAfterAddToPLDeprOthSpecInc: nonSpecChain,
      DeductUs32_1_iii: 0,
      DebPLUs35ExcessAmt: 0,
      AmtDisallUs40NowAllow: 0,
      AmtDisallUs43BNowAllow: 0,
      AnyOthAmtAllDeduct: 0,
      DecProfIncLossAccICDSAdj: 0,
      TotDeductionAmts: 0,
      PLAftAdjDedBusOthThanSpec: nonSpecChain,
      DeemedProfitBusUs: {
        Section44AD: 0,
        Section44ADA: 0,
        Section44AE: 0,
        Section44B: 0,
        Section44BB: 0,
        Section44BBA: 0,
        Section44BBC: 0,
        Section44BBD: 0,
        Section44DA: 0,
        TotDeemedProfitBusUs: 0,
      },
      NetPLAftAdjBusOthThanSpec: nonSpecChain,
      NetPLBusOthThanSpec7A7B7C: nonSpecChain,
      ChrgblIncUndrRule7: 0,
      DeemedChrgblIncUndrRule7A: 0,
      DeemedChrgblIncUndrRule7B1: 0,
      DeemedChrgblIncUndrRule7B1A: 0,
      DeemedChrgblIncUndrRule8: 0,
      IncomeOtherThanRule: nonSpecChain,
      BalIncDeemedFrmAgri: 0,
    },
    SpecBusinessInc: {
      NetPLFrmSpecBus: Math.round(input.intradayProfit),
      AdditionUs28to44DA: 0,
      DeductUs28to44DA: 0,
      AdjustedPLFrmSpecuBus: Math.round(input.intradayProfit),
    },
    SpecifiedBusinessInc: {
      NetPLFrmSpecifiedBus: 0,
      AddSec28to44DA: 0,
      DedSec28to44DAOTDedSec35AD: 0,
      ProfitLossSpecifiedBusiness: 0,
      PLFrmSpecifiedBus: 0,
    },
    IncChrgUnHdProftGain: nonSpecChain + Math.round(input.intradayProfit),
    BusSetoffCurrYr: { LossSetOffOnBusLoss: 0, TotLossSetOffOnBus: 0, LossRemainSetOffOnBus: 0 },
  };

  const capGainBlock = {
    ShortTerm: {
      ShortTerm20Per: stcg20,
      ShortTerm30Per: 0,
      ShortTermAppRate: 0,
      ShortTermSplRateDTAA: 0,
      TotalShortTerm: stcg20,
    },
    LongTerm: { LongTerm12_5Per: ltcg125, LongTermSplRateDTAA: 0, TotalLongTerm: ltcg125 },
    ShortTermLongTermTotal: stcg20 + ltcg125,
    CapGains30Per115BBH: vdaGain,
    TotalCapGains: totalCG,
  };

  return {
    ITR: {
      ITR3: {
        CreationInfo: creationInfo(city, today),
        Form_ITR3: {
          FormName: 'ITR-3',
          Description: 'For Individuals and HUFs having income from business or profession',
          AssessmentYear: '2026',
          SchemaVer: 'Ver1.0',
          FormVer: 'Ver1.0',
        },
        PartA_GEN1: {
          PersonalInfo: buildPersonalInfo(input),
          FilingStatus: {
            ReturnFileSec: 11,
            IncFrmBusOrProf: 'Y',
            OptOldRegimeCurrAY: optOld ? 'Y' : 'N',
            F10IEACurrAYOldRegime: optOld ? 'Y' : 'N',
            SeventhProvisio139: 'N',
            ResidentialStatus: resStatus,
            HeldUnlistedEqShrPrYrFlg: input.hasUnlistedShares ? 'Y' : 'N',
            ForeignExchangeFlag: 'N',
            FiiFpiFlag: 'N',
            ItrFilingDueDate: comparison.taxAuditRequired ? '2026-10-31' : '2026-08-31',
          },
        },
        PartA_GEN2: {
          AuditInfo: {
            LiableSec44AAflg: 'Y',
            IncDclrdUs: 'N',
            LiableSec44ABflg: comparison.taxAuditRequired ? 'Y' : 'N',
            LiableSec92Eflg: 'N',
            AccountAuditFlag: comparison.taxAuditRequired ? 'Y' : 'N',
          },
          NatOfBus: {
            NatureOfBusiness: [{ Code: '21001', TradeName1: 'BUSINESS', Description: 'Business or profession' }],
          },
        },
        PARTA_BS: partA_BS,
        PARTA_PL: partA_PL,
        ITR3ScheduleBP: scheduleBP,
        ScheduleCYLA: {
          BusProfExclSpecProf: incCylaRow(Math.max(0, bpNonSpec)),
          SpeculativeInc: incCylaRow(specInc),
          STCG20Per: incCylaRow(stcg20),
          STCG30Per: incCylaRow(0),
          STCGAppRate: incCylaRow(0),
          STCGDTAARate: incCylaRow(0),
          LTCG12_5Per: incCylaRow(ltcg125),
          LTCGDTAARate: incCylaRow(0),
          TotalCurYr: { TotHPlossCurYr: hpLoss, TotBusLoss: busLoss, TotOthSrcLossNoRaceHorse: 0 },
          TotalLossSetOff: { TotHPlossCurYrSetoff: hpLoss, TotBusLossSetoff: busLoss, TotOthSrcLossNoRaceHorseSetoff: 0 },
          LossRemAftSetOff: { BalHPlossCurYrAftSetoff: 0, BalBusLossAftSetoff: 0, BalOthSrcLossNoRaceHorseAftSetoff: 0 },
        },
        ScheduleBFLA: {
          Salary: bflaNoBfRow(netSalary),
          BusProfExclSpecProf: bflaRow3(Math.max(0, bpNonSpec)),
          SpeculativeInc: bflaRow3(specInc),
          STCG20Per: bflaRow3(stcg20),
          STCG30Per: bflaRow3(0),
          STCGAppRate: bflaRow3(0),
          STCGDTAARate: bflaRow3(0),
          LTCG12_5Per: bflaRow3(ltcg125),
          LTCGDTAARate: bflaRow3(0),
          IncomeOfCurrYrAftCYLABFLA: balAfterLoss,
          TotalBFLossSetOff: { TotBFLossSetoff: 0, TotUnabsorbedDeprSetoff: 0, TotAllUs35cl4Setoff: 0 },
        },
        'PartB-TI': {
          Salaries: netSalary,
          IncomeFromHP: Math.max(0, hpIncome),
          ProfBusGain: {
            ProfGainNoSpecBus: Math.max(0, bpNonSpec),
            ProfGainSpecBus: specInc,
            ProfGainSpecifiedBus: 0,
            ProfIncome115BBF: 0,
            TotProfBusGain: busPos,
          },
          CapGain: capGainBlock,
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
          DeductionsUndSchVIADtl: {
            PartBchapterVIA: Math.round(rec.chapterVIADeductions),
            PartCchapterVIA: 0,
            TotDeductUndSchVIA: Math.round(rec.chapterVIADeductions),
          },
          DeductionsUnder10Aor10AA: 0,
          TotalIncome: Math.round(rec.totalTaxableIncome),
          IncChargeableTaxSplRates: totalCG,
          NetAgricultureIncomeOrOtherIncomeForRate: Math.round(Math.max(0, input.agriculturalIncome)),
          AggregateIncome: Math.round(rec.normalTaxableIncome),
          LossesOfCurrentYearCarriedFwd: specLossCF,
          DeemedIncomeUs115JC: 0,
        },
        PartB_TTI: {
          ComputationOfTaxLiability: {
            TaxPayableOnDeemedTI: {
              TaxDeemedTISec115JC: 0,
              SurchargeOnAboveCrore: 0,
              EducationCess: 0,
              TotalTax: 0,
            },
            TaxPayableOnTI: {
              TaxAtNormalRatesOnAggrInc: Math.round(rec.normalSlabTax),
              TaxAtSpecialRates: Math.round(rec.specialRateTax),
              RebateOnAgriInc: 0,
              TaxPayableOnTotInc: Math.round(rec.normalSlabTax + rec.specialRateTax),
              Rebate87A: Math.round(rec.rebate),
              TaxPayableOnRebate: Math.round(rec.taxAfterRebate),
              Surcharge25ofSI: 0,
              Surcharge25ofSIBeforeMarginal: 0,
              SurchargeOnAboveCroreBeforeMarginal: Math.round(rec.surcharge),
              SurchargeOnAboveCrore: Math.round(rec.surcharge),
              TotalSurcharge: Math.round(rec.surcharge),
              EducationCess: Math.round(rec.cess),
              GrossTaxLiability: Math.round(rec.totalTaxPayable),
            },
            GrossTaxPayable: Math.round(rec.totalTaxPayable),
            CreditUS115JD: 0,
            TaxPayAfterCreditUs115JD: Math.round(rec.totalTaxPayable),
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
          AssetOutIndiaFlag: input.hasForeignAssetsOrIncome || input.usesForeignCryptoExchange ? 'YES' : 'NO',
        },
        Verification: buildVerification(input, city, today),
      },
    },
  };
}
