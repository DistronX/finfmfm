import type { HamadaBetaBreakdown } from "@/lib/domain/schemas";
import { getMarketRateProfile } from "./wacc-country";

export interface SovereignMacroBreakdown {
  currency: string;
  country: string;
  nominal10YYield: number;
  sovereignDefaultSpread: number;
  cleanRiskFreeRate: number;
  matureMarketErp: number;
  countryRiskPremium: number;
  totalEquityRiskPremium: number;
}

const SOVEREIGN_DEFAULT_SPREADS: Record<string, number> = {
  USD: 0.0, // Aaa/Aa1 benchmark
  EUR: 0.0,
  GBP: 0.0,
  CHF: 0.0,
  CAD: 0.0,
  AUD: 0.0,
  SGD: 0.0,
  DKK: 0.0,
  SEK: 0.0,
  JPY: 0.0045,
  TWD: 0.0045,
  KRW: 0.005,
  HKD: 0.005,
  CNY: 0.0075,
  SAR: 0.0075,
  INR: 0.0195, // India Baa3 / BBB- Moody's/Damodaran Sovereign Default Spread (~195 bps)
  IDR: 0.0175,
  MXN: 0.0195,
  BRL: 0.0285,
  ZAR: 0.031,
};

/**
 * Computes institutional Sovereign Default-Spread Adjusted Risk-Free Rate & Total ERP.
 * For India (INR): subtracts India's ~1.95% sovereign default spread from the ~6.80% 10Y G-Sec yield
 * (`Rf_clean = 4.85%`) so sovereign default risk is NEVER double-counted in both Rf and Country Risk Premium!
 */
export function computeSovereignMacroProfile(
  reportingCurrency: string,
  liveUs10Y?: number | null,
  liveIndia10Y?: number | null
): SovereignMacroBreakdown {
  const cur = (reportingCurrency || "USD").toUpperCase();
  const base = getMarketRateProfile(cur, liveUs10Y);
  const spread = SOVEREIGN_DEFAULT_SPREADS[cur] ?? 0.015;
  const matureErp = 0.045;

  let nominal10Y = base.riskFreeRate;
  if (cur === "INR" && liveIndia10Y && liveIndia10Y > 0.03 && liveIndia10Y < 0.15) {
    nominal10Y = liveIndia10Y;
  }

  // Strip sovereign default spread from emerging-market nominal local bond yield
  const cleanRf = cur === "USD" ? nominal10Y : Math.max(0.0075, nominal10Y - spread);
  // Country risk premium = equity volatility multiplier (~1.25x) * sovereign default spread
  const crp = spread > 0 ? Number((spread * 1.25).toFixed(4)) : Math.max(0, base.equityRiskPremium - matureErp);
  const totalErp = Number((matureErp + crp).toFixed(4));

  return {
    currency: cur,
    country: base.country,
    nominal10YYield: Number(nominal10Y.toFixed(4)),
    sovereignDefaultSpread: spread,
    cleanRiskFreeRate: Number(cleanRf.toFixed(4)),
    matureMarketErp: matureErp,
    countryRiskPremium: crp,
    totalEquityRiskPremium: totalErp,
  };
}

/**
 * Synthetic credit-spread table mapping Interest Coverage Ratio (`EBIT / Interest`)
 * to corporate default spread over the sovereign yield (Damodaran large/mid-cap table).
 */
export function syntheticCorporateSpreadFromCoverage(interestCoverage: number | null): number {
  if (interestCoverage == null || !Number.isFinite(interestCoverage)) return 0.015;
  if (interestCoverage > 12.5) return 0.0065; // AAA
  if (interestCoverage > 9.5) return 0.008; // AA
  if (interestCoverage > 7.5) return 0.01; // A+
  if (interestCoverage > 6.0) return 0.0115; // A
  if (interestCoverage > 4.5) return 0.0135; // A-
  if (interestCoverage > 3.5) return 0.0165; // BBB
  if (interestCoverage > 2.5) return 0.024; // BB+
  if (interestCoverage > 2.0) return 0.0315; // BB
  if (interestCoverage > 1.5) return 0.042; // B+
  if (interestCoverage > 1.25) return 0.052; // B
  return 0.075; // CCC / Distressed
}

export interface PeerBetaSample {
  symbol: string;
  leveredBeta: number;
  debtToEquity: number;
  taxRate: number;
  cashToEv?: number;
}

function median(vals: number[]): number {
  const sorted = [...vals].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[m - 1] + sorted[m]) / 2 : sorted[m];
}

/**
 * Computes Bottom-Up Peer Hamada Beta:
 *   1. Unlevers each peer's levered beta:  β_U,i = β_L,i / [1 + (1 - t_i)*(D_i / E_i)]
 *   2. Takes the outlier-trimmed peer median β_U
 *   3. Re-levers to the target company's current (or target optimal) D/E and marginal tax rate:
 *      β_L,target = β_U,median * [1 + (1 - t_target)*(D_target / E_target)]
 */
export function computeBottomUpHamadaBeta(params: {
  peers: PeerBetaSample[];
  targetDebtToEquity: number;
  targetTaxRate: number;
  rawRegressionBeta: number | null;
}): HamadaBetaBreakdown {
  const { peers, targetDebtToEquity, targetTaxRate, rawRegressionBeta } = params;
  const validPeers = peers.filter(
    (p) => Number.isFinite(p.leveredBeta) && p.leveredBeta >= 0.25 && p.leveredBeta <= 3.2
  );

  const unleveredBetas: number[] = [];
  const usedSymbols: string[] = [];

  for (const p of validPeers) {
    const de = Math.max(0, Math.min(4.0, p.debtToEquity));
    const t = Math.max(0, Math.min(0.45, p.taxRate));
    const betaU = p.leveredBeta / (1 + (1 - t) * de);
    // Optional cash-adjustment cap so net-cash tech firms stay bounded
    const cashWeight = Math.max(0, Math.min(0.4, p.cashToEv ?? 0));
    const pureBusinessBeta = betaU / Math.max(0.6, 1 - cashWeight * 0.5);
    if (pureBusinessBeta >= 0.2 && pureBusinessBeta <= 2.6) {
      unleveredBetas.push(pureBusinessBeta);
      usedSymbols.push(p.symbol);
    }
  }

  const fallbackRaw = rawRegressionBeta && rawRegressionBeta >= 0.3 && rawRegressionBeta <= 3.0 ? rawRegressionBeta : 1.0;
  const fallbackUnlevered = fallbackRaw / (1 + (1 - targetTaxRate) * Math.max(0, targetDebtToEquity));

  const peerMedianU = unleveredBetas.length > 0 ? median(unleveredBetas) : fallbackUnlevered;
  const safeTargetDe = Math.max(0, Math.min(5.0, targetDebtToEquity));
  const relevered = peerMedianU * (1 + (1 - targetTaxRate) * safeTargetDe);

  return {
    peerSymbolsUsed: usedSymbols,
    peerMedianUnleveredBeta: Number(peerMedianU.toFixed(3)),
    targetDebtToEquity: Number(safeTargetDe.toFixed(3)),
    targetTaxRate: Number(targetTaxRate.toFixed(3)),
    releveredBeta: Number(Math.min(3.2, Math.max(0.3, relevered)).toFixed(3)),
    rawRegressionBeta: Number(fallbackRaw.toFixed(3)),
  };
}
