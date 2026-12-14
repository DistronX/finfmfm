import type {
  EquityBridgeBreakdown,
  OptionTranche,
  TsmDilutionBreakdown,
} from "@/lib/domain/schemas";

/**
 * Full Institutional Enterprise-Value-to-Equity-Value Bridge:
 *   Implied Equity = EV - Reported Debt - Lease Liability Adjustment - Preferred Stock - Minority Interest (NCI)
 *                    + Cash & Marketable Securities + Non-Operating Investments + If-Converted Debt Add-Back
 */
export function computeFullEquityBridge(params: {
  enterpriseValueReporting: number;
  reportedDebtReporting: number;
  leaseDebtAdjustmentReporting?: number;
  preferredStockReporting?: number;
  minorityInterestReporting?: number;
  cashAndMarketableReporting: number;
  nonOperatingInvestmentsReporting?: number;
  convertibleDebtAddBackReporting?: number;
}): EquityBridgeBreakdown {
  const reportedDebt = Math.max(0, params.reportedDebtReporting);
  const leaseAdj = params.leaseDebtAdjustmentReporting ?? 0;
  const totalDebtInclLeases = Math.max(0, reportedDebt + leaseAdj);
  const preferred = Math.max(0, params.preferredStockReporting ?? 0);
  const minority = Math.max(0, params.minorityInterestReporting ?? 0);
  const cash = Math.max(0, params.cashAndMarketableReporting);
  const nonOpInv = Math.max(0, params.nonOperatingInvestmentsReporting ?? 0);
  const convAddBack = Math.max(0, params.convertibleDebtAddBackReporting ?? 0);

  const impliedEquity =
    params.enterpriseValueReporting -
    totalDebtInclLeases -
    preferred -
    minority +
    cash +
    nonOpInv +
    convAddBack;

  return {
    enterpriseValueReporting: params.enterpriseValueReporting,
    reportedDebtReporting: reportedDebt,
    capitalizedLeaseLiabilityReporting: Math.max(0, leaseAdj),
    totalDebtInclLeasesReporting: totalDebtInclLeases,
    preferredStockReporting: preferred,
    minorityInterestReporting: minority,
    cashAndMarketableReporting: cash,
    nonOperatingInvestmentsReporting: nonOpInv,
    convertibleDebtAddedBackReporting: convAddBack,
    impliedEquityValueReporting: impliedEquity,
  };
}

/**
 * Computes Diluted Share Count via the institutional Treasury Stock Method (TSM) + If-Converted Convertible Check:
 *   - In-the-money Option/Warrant tranches (`strike < referencePrice`): `count * (1 - strike / referencePrice)`
 *   - Unvested RSUs / ESOP overhang
 *   - In-the-money Convertible Debt (`conversionStrike < referencePrice`)
 *   - Converts total diluted ordinary shares to traded ADR/Share units (`dilutedOrdinary / adrRatio`)
 */
export function computeTreasuryStockDilution(params: {
  basicTradedShares: number;
  adrRatio: number;
  referenceSharePriceTrading: number;
  reportedDilutedOverhangOrdinary?: number; // From XBRL `DilutedShares - BasicShares` when tranches not itemized
  optionTranches?: OptionTranche[]; // Strikes denominated in tradingCurrency per traded share
  unvestedRsusOrdinary?: number;
  convertibleDebtPrincipalReporting?: number;
  convertibleStrikeTrading?: number;
  fxRateReportingToTrading: number;
}): { dilution: TsmDilutionBreakdown; convertibleDebtAddBackReporting: number } {
  const adr = params.adrRatio > 0 ? params.adrRatio : 1;
  const basicOrdinary = Math.max(1, params.basicTradedShares * adr);
  const refPrice = Math.max(0.01, params.referenceSharePriceTrading);

  let netOptionOrdinary = 0;
  if (params.optionTranches && params.optionTranches.length > 0) {
    for (const tr of params.optionTranches) {
      if (tr.count > 0 && tr.strike >= 0 && tr.strike < refPrice) {
        const netSharesTradedUnits = tr.count * (1 - tr.strike / refPrice);
        netOptionOrdinary += netSharesTradedUnits * adr;
      }
    }
  }

  let rsuOrdinary = Math.max(0, params.unvestedRsusOrdinary ?? 0);

  // If neither explicit option tranches nor explicit RSUs were supplied, use reported XBRL diluted share overhang!
  if (
    (!params.optionTranches || params.optionTranches.length === 0) &&
    rsuOrdinary === 0 &&
    params.reportedDilutedOverhangOrdinary &&
    params.reportedDilutedOverhangOrdinary > 0
  ) {
    rsuOrdinary = params.reportedDilutedOverhangOrdinary;
  }

  let ifConvertedOrdinary = 0;
  let convertibleDebtAddBackReporting = 0;
  if (
    params.convertibleDebtPrincipalReporting &&
    params.convertibleDebtPrincipalReporting > 0 &&
    params.convertibleStrikeTrading &&
    params.convertibleStrikeTrading > 0 &&
    params.convertibleStrikeTrading < refPrice
  ) {
    const principalTrading = params.convertibleDebtPrincipalReporting * (params.fxRateReportingToTrading || 1);
    const convertedTradedShares = principalTrading / params.convertibleStrikeTrading;
    ifConvertedOrdinary = convertedTradedShares * adr;
    convertibleDebtAddBackReporting = params.convertibleDebtPrincipalReporting;
  }

  const dilutedOrdinary = basicOrdinary + netOptionOrdinary + rsuOrdinary + ifConvertedOrdinary;
  const dilutedTradedShares = dilutedOrdinary / adr;
  const dilutionPct = basicOrdinary > 0 ? dilutedOrdinary / basicOrdinary - 1 : 0;

  return {
    dilution: {
      basicOrdinaryShares: basicOrdinary,
      netInTheMoneyOptionShares: netOptionOrdinary,
      unvestedRsuShares: rsuOrdinary,
      ifConvertedDebtShares: ifConvertedOrdinary,
      dilutedOrdinaryShares: dilutedOrdinary,
      adrRatio: adr,
      dilutedTradedShares,
      dilutionPct,
    },
    convertibleDebtAddBackReporting,
  };
}
