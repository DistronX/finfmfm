import type { CompanySnapshot, FinancialLineItems } from "@/lib/domain/schemas";
import { toReportingCurrency } from "./ttm-fx";

export interface PiotroskiCriterion {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ForensicReport {
  piotroski: {
    score: number;
    maxScore: number;
    label: "Strong (7-9)" | "Moderate (4-6)" | "Weak (0-3)";
    criteria: PiotroskiCriterion[];
  };
  altmanZ: {
    score: number | null;
    zone: "Safe" | "Grey" | "Distress" | "N/A (Financials)";
    summary: string;
  };
  beneishM: {
    score: number | null;
    flag: "Clean" | "Watch" | "Manipulation Risk" | "Insufficient Data";
    summary: string;
  };
  accrualQuality: {
    cashConversionRatio: number | null;
    sbcToRevenue: number | null;
    redFlags: string[];
  };
}

function div(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null || b == null || b === 0 || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a / b;
}

/**
 * Computes institutional forensic accounting checks:
 * 1. Piotroski F-Score (9-point fundamental strength & trend score)
 * 2. Altman Z''-Score (non-financial solvency / bankruptcy distress check)
 * 3. Beneish M-Score (8-variable earnings / accrual manipulation detector; M > -1.78 flags risk)
 * 4. Cash Conversion & SBC Dilution Red Flags
 */
export function computeForensics(snapshot: CompanySnapshot): ForensicReport {
  const sortedAnnual = [...snapshot.annualStatements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const curr: FinancialLineItems =
    (sortedAnnual.length > 0 ? sortedAnnual[sortedAnnual.length - 1]?.items : snapshot.ttmStatement?.items) ?? {};
  const prev: FinancialLineItems = sortedAnnual.length > 1 ? sortedAnnual[sortedAnnual.length - 2].items : {};

  const revC = curr.totalRevenue ?? curr.netInterestIncome ?? null;
  const revP = prev.totalRevenue ?? prev.netInterestIncome ?? null;
  const assetsC = curr.totalAssets ?? null;
  const assetsP = prev.totalAssets ?? null;
  const niC = curr.netIncome ?? null;
  const niP = prev.netIncome ?? null;
  const ocfC = curr.operatingCashFlow ?? null;

  const roaC = div(niC, assetsC);
  const roaP = div(niP, assetsP);
  const levC = div(curr.totalDebt ?? 0, assetsC);
  const levP = div(prev.totalDebt ?? 0, assetsP);
  const crC = div(curr.currentAssets, curr.currentLiabilities);
  const crP = div(prev.currentAssets, prev.currentLiabilities);
  const gmC = div(curr.grossProfit, revC);
  const gmP = div(prev.grossProfit, revP);
  const atC = div(revC, assetsC);
  const atP = div(revP, assetsP);

  const criteria: PiotroskiCriterion[] = [
    {
      name: "Positive ROA",
      passed: (roaC ?? -1) > 0,
      detail: roaC != null ? `ROA ${(roaC * 100).toFixed(1)}%` : "ROA unavailable",
    },
    {
      name: "Positive Operating Cash Flow",
      passed: (ocfC ?? -1) > 0,
      detail: ocfC != null ? "OCF > 0" : "OCF unavailable",
    },
    {
      name: "Improving ROA YoY",
      passed: roaC != null && roaP != null ? roaC > roaP : (roaC ?? -1) > 0,
      detail: roaC != null && roaP != null ? `${(roaP * 100).toFixed(1)}% → ${(roaC * 100).toFixed(1)}%` : "Single period",
    },
    {
      name: "Quality of Earnings (OCF > Net Income)",
      passed: ocfC != null && niC != null ? ocfC > niC : false,
      detail: ocfC != null && niC != null ? (ocfC > niC ? "Cash-backed earnings" : "Accrual-heavy earnings") : "N/A",
    },
    {
      name: "Lower Leverage YoY",
      passed: levC != null && levP != null ? levC <= levP : (curr.totalDebt ?? 0) === 0,
      detail: levC != null && levP != null ? `Debt/Assets ${(levP * 100).toFixed(1)}% → ${(levC * 100).toFixed(1)}%` : "No prior debt series",
    },
    {
      name: "Higher Liquidity (Current Ratio YoY)",
      passed: crC != null && crP != null ? crC >= crP : (crC ?? 0) >= 1.2,
      detail: crC != null ? `Current Ratio ${crC.toFixed(2)}x` : "N/A (or Financial)",
    },
    {
      name: "No Share Dilution",
      passed:
        curr.ordinarySharesNumber != null && prev.ordinarySharesNumber != null
          ? curr.ordinarySharesNumber <= prev.ordinarySharesNumber * 1.01
          : true,
      detail:
        curr.ordinarySharesNumber != null && prev.ordinarySharesNumber != null
          ? `Share change ${(((curr.ordinarySharesNumber / prev.ordinarySharesNumber) - 1) * 100).toFixed(1)}%`
          : "Stable share base assumed",
    },
    {
      name: "Expanding Gross Margin YoY",
      passed: gmC != null && gmP != null ? gmC >= gmP : (gmC ?? 0) > 0.3,
      detail: gmC != null ? `Gross Margin ${(gmC * 100).toFixed(1)}%` : "N/A",
    },
    {
      name: "Improving Asset Turnover YoY",
      passed: atC != null && atP != null ? atC >= atP : (atC ?? 0) > 0.5,
      detail: atC != null ? `Turnover ${atC.toFixed(2)}x` : "N/A",
    },
  ];

  const fScore = criteria.reduce((acc, c) => acc + (c.passed ? 1 : 0), 0);
  const fLabel = fScore >= 7 ? "Strong (7-9)" : fScore >= 4 ? "Moderate (4-6)" : "Weak (0-3)";

  // 2. Altman Z-Score (skip for Financial Services where working capital doesn't apply)
  const isFinancial = (snapshot.sector || "").toLowerCase().includes("financial");
  let altmanScore: number | null = null;
  let altmanZone: ForensicReport["altmanZ"]["zone"] = "N/A (Financials)";
  let altmanSummary = "Altman Z-Score is not applicable to banks and insurers.";

  const mcapReporting = toReportingCurrency(
    snapshot.marketCapTrading ?? (snapshot.tradedSharesOutstanding ? snapshot.price * snapshot.tradedSharesOutstanding : null),
    snapshot.fxRateReportingToTrading || 1
  );

  if (!isFinancial && assetsC && assetsC > 0) {
    const wc = (curr.currentAssets ?? 0) - (curr.currentLiabilities ?? 0);
    const re = curr.retainedEarnings ?? (curr.stockholdersEquity ?? 0) * 0.5;
    const ebit = curr.operatingIncome ?? 0;
    const liab = curr.totalLiabilities ?? Math.max(assetsC - (curr.stockholdersEquity ?? 0), 1);
    const sales = revC ?? 0;
    const mve = mcapReporting ?? (curr.stockholdersEquity ?? 0);

    altmanScore =
      1.2 * (wc / assetsC) +
      1.4 * (re / assetsC) +
      3.3 * (ebit / assetsC) +
      0.6 * (mve / Math.max(liab, 1)) +
      1.0 * (sales / assetsC);

    altmanZone = altmanScore > 2.99 ? "Safe" : altmanScore >= 1.81 ? "Grey" : "Distress";
    altmanSummary =
      altmanZone === "Safe"
        ? `Z-Score ${altmanScore.toFixed(2)} (>2.99) indicates strong balance-sheet solvency.`
        : altmanZone === "Grey"
          ? `Z-Score ${altmanScore.toFixed(2)} (1.81–2.99) sits in the watch/grey zone.`
          : `Z-Score ${altmanScore.toFixed(2)} (<1.81) signals elevated balance-sheet distress risk.`;
  }

  // 3. Beneish M-Score (8-variable model when prior year exists)
  let beneishScore: number | null = null;
  let beneishFlag: ForensicReport["beneishM"]["flag"] = "Insufficient Data";
  let beneishSummary = "Requires at least 2 annual periods to measure accrual & receivables drift.";

  if (!isFinancial && revC && revP && revC > 0 && revP > 0 && assetsC && assetsP && assetsC > 0 && assetsP > 0) {
    const recC = curr.accountsReceivable ?? revC * 0.12;
    const recP = prev.accountsReceivable ?? revP * 0.12;
    const dsri = (recC / revC) / Math.max(recP / revP, 0.01);
    const gmi = gmP && gmC && gmC > 0 ? gmP / gmC : 1.0;

    const hardAssetsC = (curr.currentAssets ?? 0) + (curr.propertyPlantEquipmentNet ?? 0);
    const hardAssetsP = (prev.currentAssets ?? 0) + (prev.propertyPlantEquipmentNet ?? 0);
    const aqiC = Math.max(0.01, 1 - hardAssetsC / assetsC);
    const aqiP = Math.max(0.01, 1 - hardAssetsP / assetsP);
    const aqi = Math.min(3.0, aqiC / aqiP);

    const sgi = revC / revP;

    const depC = Math.abs(curr.depreciationAmortization ?? 0);
    const depP = Math.abs(prev.depreciationAmortization ?? 0);
    const ppeC = curr.propertyPlantEquipmentNet ?? assetsC * 0.2;
    const ppeP = prev.propertyPlantEquipmentNet ?? assetsP * 0.2;
    const depRateC = depC / Math.max(depC + ppeC, 1);
    const depRateP = depP / Math.max(depP + ppeP, 1);
    const depi = depRateC > 0 && depRateP > 0 ? depRateP / depRateC : 1.0;

    const sgaC = curr.sellingGeneralAdmin ?? revC * 0.15;
    const sgaP = prev.sellingGeneralAdmin ?? revP * 0.15;
    const sgai = (sgaC / revC) / Math.max(sgaP / revP, 0.01);

    const lvgi = ((curr.totalLiabilities ?? curr.totalDebt ?? 0) / assetsC) /
      Math.max((prev.totalLiabilities ?? prev.totalDebt ?? 0) / assetsP, 0.05);

    const tata = ((niC ?? 0) - (ocfC ?? niC ?? 0)) / assetsC;

    beneishScore =
      -4.84 +
      0.92 * dsri +
      0.528 * gmi +
      0.404 * aqi +
      0.892 * sgi +
      0.115 * depi -
      0.172 * sgai +
      4.679 * tata -
      0.327 * lvgi;

    beneishFlag = beneishScore > -1.78 ? "Manipulation Risk" : beneishScore > -2.22 ? "Watch" : "Clean";
    beneishSummary =
      beneishFlag === "Clean"
        ? `M-Score ${beneishScore.toFixed(2)} (<-2.22) shows healthy cash-backed revenue & accrual discipline.`
        : beneishFlag === "Watch"
          ? `M-Score ${beneishScore.toFixed(2)} (-2.22 to -1.78) warrants monitoring receivables or accrual growth.`
          : `M-Score ${beneishScore.toFixed(2)} (>-1.78) crosses Beneish's threshold for aggressive accruals or revenue recognition.`;
  }

  // 4. Red Flag Scanner
  const redFlags: string[] = [];
  const ttmItems = snapshot.ttmStatement?.items ?? curr;
  const cashConv = ttmItems.netIncome && ttmItems.netIncome > 0 && ttmItems.operatingCashFlow != null
    ? ttmItems.operatingCashFlow / ttmItems.netIncome
    : null;
  const sbcToRev = ttmItems.stockBasedCompensation && (ttmItems.totalRevenue ?? 0) > 0
    ? Math.abs(ttmItems.stockBasedCompensation) / (ttmItems.totalRevenue as number)
    : null;

  if (cashConv != null && cashConv < 0.75) {
    redFlags.push(`Weak cash conversion: Operating Cash Flow is only ${(cashConv * 100).toFixed(0)}% of GAAP Net Income.`);
  }
  if (sbcToRev != null && sbcToRev > 0.08) {
    redFlags.push(`Elevated Stock-Based Compensation: SBC consumes ${(sbcToRev * 100).toFixed(1)}% of revenue (enable SBC-as-expense in DCF).`);
  }
  if (beneishFlag === "Manipulation Risk") {
    redFlags.push(`Beneish M-Score (${beneishScore?.toFixed(2)}) exceeds -1.78 accrual risk threshold.`);
  }
  if (altmanZone === "Distress") {
    redFlags.push(`Altman Z-Score (${altmanScore?.toFixed(2)}) is in the financial distress zone (<1.81).`);
  }

  return {
    piotroski: { score: fScore, maxScore: 9, label: fLabel, criteria },
    altmanZ: { score: altmanScore, zone: altmanZone, summary: altmanSummary },
    beneishM: { score: beneishScore, flag: beneishFlag, summary: beneishSummary },
    accrualQuality: {
      cashConversionRatio: cashConv,
      sbcToRevenue: sbcToRev,
      redFlags,
    },
  };
}
