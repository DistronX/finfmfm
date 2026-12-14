/**
 * Dynamic Global Country Risk, Inflation & Sovereign Yield Table (Damodaran ERP + Sovereign 10Y Benchmarks).
 * Supports Fisher-equation local currency nominal discount rate calibration across developed & emerging markets.
 */

export interface MarketRateProfile {
  currency: string;
  country: string;
  riskFreeRate: number; // 10Y local sovereign yield (decimal)
  equityRiskPremium: number; // Total ERP = Mature Market ERP + Country Risk Spread (decimal)
  expectedInflation: number; // Expected long-run CPI inflation (decimal)
  corporateTaxDefault: number; // Statutory marginal corporate tax rate (decimal)
}

const US_MATURE_RF = 0.0425;
const US_MATURE_INFLATION = 0.023;

export const CURRENCY_MARKET_PROFILES: Record<string, MarketRateProfile> = {
  USD: { currency: "USD", country: "United States", riskFreeRate: 0.042, equityRiskPremium: 0.045, expectedInflation: 0.023, corporateTaxDefault: 0.21 },
  INR: { currency: "INR", country: "India", riskFreeRate: 0.068, equityRiskPremium: 0.072, expectedInflation: 0.045, corporateTaxDefault: 0.252 },
  EUR: { currency: "EUR", country: "Eurozone", riskFreeRate: 0.027, equityRiskPremium: 0.054, expectedInflation: 0.020, corporateTaxDefault: 0.25 },
  GBP: { currency: "GBP", country: "United Kingdom", riskFreeRate: 0.044, equityRiskPremium: 0.052, expectedInflation: 0.022, corporateTaxDefault: 0.25 },
  JPY: { currency: "JPY", country: "Japan", riskFreeRate: 0.014, equityRiskPremium: 0.053, expectedInflation: 0.015, corporateTaxDefault: 0.306 },
  TWD: { currency: "TWD", country: "Taiwan", riskFreeRate: 0.017, equityRiskPremium: 0.053, expectedInflation: 0.017, corporateTaxDefault: 0.20 },
  CNY: { currency: "CNY", country: "China", riskFreeRate: 0.021, equityRiskPremium: 0.058, expectedInflation: 0.018, corporateTaxDefault: 0.25 },
  HKD: { currency: "HKD", country: "Hong Kong", riskFreeRate: 0.038, equityRiskPremium: 0.053, expectedInflation: 0.021, corporateTaxDefault: 0.165 },
  KRW: { currency: "KRW", country: "South Korea", riskFreeRate: 0.031, equityRiskPremium: 0.052, expectedInflation: 0.021, corporateTaxDefault: 0.24 },
  CAD: { currency: "CAD", country: "Canada", riskFreeRate: 0.034, equityRiskPremium: 0.046, expectedInflation: 0.021, corporateTaxDefault: 0.265 },
  AUD: { currency: "AUD", country: "Australia", riskFreeRate: 0.043, equityRiskPremium: 0.045, expectedInflation: 0.025, corporateTaxDefault: 0.30 },
  CHF: { currency: "CHF", country: "Switzerland", riskFreeRate: 0.009, equityRiskPremium: 0.045, expectedInflation: 0.012, corporateTaxDefault: 0.197 },
  SEK: { currency: "SEK", country: "Sweden", riskFreeRate: 0.024, equityRiskPremium: 0.045, expectedInflation: 0.020, corporateTaxDefault: 0.206 },
  DKK: { currency: "DKK", country: "Denmark", riskFreeRate: 0.025, equityRiskPremium: 0.045, expectedInflation: 0.020, corporateTaxDefault: 0.22 },
  SGD: { currency: "SGD", country: "Singapore", riskFreeRate: 0.029, equityRiskPremium: 0.045, expectedInflation: 0.020, corporateTaxDefault: 0.17 },
  BRL: { currency: "BRL", country: "Brazil", riskFreeRate: 0.125, equityRiskPremium: 0.082, expectedInflation: 0.048, corporateTaxDefault: 0.34 },
  MXN: { currency: "MXN", country: "Mexico", riskFreeRate: 0.098, equityRiskPremium: 0.068, expectedInflation: 0.041, corporateTaxDefault: 0.30 },
  ZAR: { currency: "ZAR", country: "South Africa", riskFreeRate: 0.104, equityRiskPremium: 0.084, expectedInflation: 0.046, corporateTaxDefault: 0.27 },
  IDR: { currency: "IDR", country: "Indonesia", riskFreeRate: 0.069, equityRiskPremium: 0.068, expectedInflation: 0.032, corporateTaxDefault: 0.22 },
  SAR: { currency: "SAR", country: "Saudi Arabia", riskFreeRate: 0.049, equityRiskPremium: 0.054, expectedInflation: 0.022, corporateTaxDefault: 0.20 },
};

/**
 * Fisher equation conversion: translates a USD nominal rate into local-currency nominal terms
 * when cash flows are projected in a foreign reporting currency.
 */
export function fisherLocalRate(usdNominalRate: number, localInflation: number, usdInflation = US_MATURE_INFLATION): number {
  return (1 + usdNominalRate) * ((1 + localInflation) / (1 + usdInflation)) - 1;
}

export function getMarketRateProfile(
  reportingCurrency: string,
  liveUs10YOverride?: number | null
): MarketRateProfile {
  const code = (reportingCurrency || "USD").toUpperCase();
  const base = CURRENCY_MARKET_PROFILES[code] ?? {
    currency: code,
    country: "Global Market",
    riskFreeRate: fisherLocalRate(US_MATURE_RF, 0.03),
    equityRiskPremium: 0.058,
    expectedInflation: 0.03,
    corporateTaxDefault: 0.25,
  };

  if (liveUs10YOverride != null && liveUs10YOverride > 0 && liveUs10YOverride < 0.2) {
    if (code === "USD") {
      return { ...base, riskFreeRate: liveUs10YOverride };
    }
    // Shift non-USD risk-free gently by half of USD yield drift or Fisher parity floor
    const delta = liveUs10YOverride - US_MATURE_RF;
    const adjusted = Math.max(0.005, base.riskFreeRate + delta * 0.5);
    return { ...base, riskFreeRate: Number(adjusted.toFixed(4)) };
  }

  return base;
}

/** Static baseline FX rates (1 unit of FROM currency -> USD) used only when live FX quote is unavailable. */
export const FALLBACK_FX_TO_USD: Record<string, number> = {
  USD: 1.0,
  EUR: 1.08,
  GBP: 1.27,
  INR: 0.0118,
  JPY: 0.0066,
  CNY: 0.138,
  HKD: 0.1285,
  TWD: 0.031,
  KRW: 0.00072,
  CAD: 0.72,
  AUD: 0.65,
  CHF: 1.13,
  SEK: 0.094,
  DKK: 0.145,
  SGD: 0.745,
  BRL: 0.175,
  MXN: 0.05,
  ZAR: 0.055,
  IDR: 0.000063,
  SAR: 0.2666,
};

export function fallbackCrossFxRate(fromCurrency: string, toCurrency: string): number {
  const f = (fromCurrency || "USD").toUpperCase();
  const t = (toCurrency || "USD").toUpperCase();
  if (f === t) return 1.0;
  const fromUsd = FALLBACK_FX_TO_USD[f];
  const toUsd = FALLBACK_FX_TO_USD[t];
  if (!fromUsd || !toUsd) return 1.0;
  return fromUsd / toUsd;
}
