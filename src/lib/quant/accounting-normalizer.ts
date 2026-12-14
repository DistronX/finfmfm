import type {
  AccountingNormalizationLedger,
  CompanySnapshot,
  FinancialLineItems,
  FinancialPeriod,
} from "@/lib/domain/schemas";

export interface AccountingNormalizationOptions {
  targetLeaseBasis: "LEASE_CAPITALIZED" | "ASC842_CASH_RENT";
  expenseSbc: boolean;
  capitalizeRd: boolean;
  rdAmortizationYears: number;
  stripExceptionalItems: boolean;
  pretaxCostOfDebt: number;
}

export interface NormalizedFinancialOutput {
  normalizedItems: FinancialLineItems;
  adjustedInvestedCapitalDelta: number;
  ledger: AccountingNormalizationLedger;
}

export function detectAccountingStandard(snapshot: CompanySnapshot): "US_GAAP" | "IND_AS" | "IFRS" {
  if (snapshot.accountingStandard) return snapshot.accountingStandard;
  const c = (snapshot.country || "").toUpperCase();
  if (c === "IN" || snapshot.symbol.endsWith(".NS") || snapshot.symbol.endsWith(".BO")) return "IND_AS";
  if (c === "US") return "US_GAAP";
  return "IFRS";
}

/**
 * Reconciles US GAAP (ASC 842) vs. Ind AS 116 / IFRS 16 lease accounting,
 * Damodaran multi-year R&D capitalization & amortization, SBC economic expensing,
 * and non-recurring / exceptional item stripping.
 */
export function normalizeAccountingMetrics(
  snapshot: CompanySnapshot,
  primaryItems: FinancialLineItems,
  historicalAnnuals: FinancialPeriod[],
  opts: AccountingNormalizationOptions
): NormalizedFinancialOutput {
  const sourceStandard = detectAccountingStandard(snapshot);
  const notes: string[] = [];
  const items: FinancialLineItems = { ...primaryItems };

  const rev = items.totalRevenue ?? items.netInterestIncome ?? 0;
  let ebit = items.operatingIncome ?? 0;
  let da = Math.abs(items.depreciationAmortization ?? rev * 0.035);
  let ebitda = items.ebitda ?? ebit + da;
  let debt = items.totalDebt ?? 0;

  const kd = opts.pretaxCostOfDebt > 0 ? opts.pretaxCostOfDebt : 0.055;
  const reportedLeaseLiab = Math.max(0, items.operatingLeaseLiability ?? 0);
  // Estimate operating lease cost if footnote tag missing (~18% of lease liability = ~6.5yr avg lease term + interest)
  const leaseCost =
    items.operatingLeaseCost != null && items.operatingLeaseCost > 0
      ? items.operatingLeaseCost
      : reportedLeaseLiab > 0
        ? reportedLeaseLiab * (kd + 1 / 6.5)
        : 0;

  let leaseEbitdaAdjustment = 0;
  let leaseInterestImputed = 0;
  let leaseDebtAdjustment = 0;

  // ─── 1. Ind AS 116 / IFRS 16 vs. US GAAP ASC 842 Lease Reconciliation ───
  if (opts.targetLeaseBasis === "LEASE_CAPITALIZED") {
    // Under LEASE_CAPITALIZED (Damodaran / Ind AS 116 / IFRS 16 comparable basis):
    // Ind AS 116 & IFRS 16 ALREADY add back ROU depreciation + lease interest in EBITDA and include lease liabilities in Total Debt.
    // US GAAP ASC 842 expenses full operating lease rent ABOVE EBITDA! So for US GAAP issuers with operating leases,
    // we add back Operating Lease Cost to EBITDA, add Imputed Lease Interest to EBIT, and ensure Lease Liability is in Total Debt.
    if (sourceStandard === "US_GAAP" && leaseCost > 0) {
      leaseInterestImputed = reportedLeaseLiab > 0 ? reportedLeaseLiab * kd : leaseCost * 0.25;
      const imputedRouDepr = Math.max(0, leaseCost - leaseInterestImputed);
      leaseEbitdaAdjustment = leaseCost;
      ebitda += leaseCost;
      da += imputedRouDepr;
      ebit += leaseInterestImputed;
      // Ensure operating lease liability is included in debt if TotalDebt only captured financial debt
      const capLiab = reportedLeaseLiab > 0 ? reportedLeaseLiab : leaseCost * 5.2;
      if (reportedLeaseLiab === 0) {
        leaseDebtAdjustment = capLiab;
        debt += capLiab;
      }
      notes.push(
        `US GAAP ASC 842 → Lease-Capitalized Basis: Added operating lease cost (${leaseCost.toFixed(0)}) to EBITDA and imputed interest (${leaseInterestImputed.toFixed(0)}) to EBIT for parity with Ind AS 116 / IFRS 16.`
      );
    } else if (sourceStandard !== "US_GAAP") {
      notes.push(
        `${sourceStandard} issuer already reports on lease-capitalized (Ind AS 116 / IFRS 16) EBITDA & debt basis.`
      );
    }
  } else {
    // Target = ASC 842 Cash-Rent Basis:
    // Strip ROU Depreciation + Lease Interest (cash lease rent) OUT of Ind AS 116 / IFRS 16 EBITDA, and remove Operating Lease Liability from Debt!
    if ((sourceStandard === "IND_AS" || sourceStandard === "IFRS") && (leaseCost > 0 || reportedLeaseLiab > 0)) {
      const cashRent = leaseCost;
      leaseInterestImputed = -(reportedLeaseLiab * kd);
      leaseEbitdaAdjustment = -cashRent;
      ebitda = Math.max(0, ebitda - cashRent);
      ebit = ebit - Math.abs(leaseInterestImputed);
      leaseDebtAdjustment = -reportedLeaseLiab;
      debt = Math.max(0, debt - reportedLeaseLiab);
      notes.push(
        `${sourceStandard} (Ind AS 116) → US GAAP ASC 842 Cash-Rent Basis: Deducted cash lease rent (${cashRent.toFixed(0)}) from EBITDA and removed lease liabilities (${reportedLeaseLiab.toFixed(0)}) from Total Debt.`
      );
    }
  }

  // ─── 2. Non-Recurring / Exceptional Items Stripping ───
  let exceptionalItemsStripped = 0;
  if (opts.stripExceptionalItems && items.exceptionalItems && items.exceptionalItems !== 0) {
    // Convention: negative exceptionalItems = one-time charge/loss; positive = one-time windfall gain.
    // Subtracting `items.exceptionalItems` adds back one-time losses and removes one-time gains!
    exceptionalItemsStripped = -items.exceptionalItems;
    ebit += exceptionalItemsStripped;
    ebitda += exceptionalItemsStripped;
    notes.push(
      `Stripped non-recurring exceptional item (${items.exceptionalItems.toFixed(0)}) from sustainable EBITDA & EBIT.`
    );
  }

  // ─── 3. Damodaran R&D Capitalization & Multi-Year Amortization ───
  let rdCapitalizedAsset = 0;
  let rdAmortizationAnnual = 0;
  let rdEbitAdjustment = 0;
  const currentRd = Math.max(0, items.researchAndDevelopment ?? 0);

  if (opts.capitalizeRd && currentRd > 0) {
    const life = Math.max(2, Math.min(12, opts.rdAmortizationYears || 4));
    const sortedAnn = [...historicalAnnuals].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd)); // newest -> oldest

    // Collect historical R&D [RD_0, RD_{-1}, ..., RD_{-life}] back-casting missing years via 8% growth decay
    const rdHistory: number[] = [currentRd];
    for (let k = 1; k <= life; k++) {
      const histVal = sortedAnn[k]?.items.researchAndDevelopment;
      if (typeof histVal === "number" && histVal > 0) {
        rdHistory.push(histVal);
      } else {
        rdHistory.push(rdHistory[rdHistory.length - 1] / 1.08);
      }
    }

    // Research Asset = sum_{k=0}^{L-1} RD_{-k} * (1 - k/L)
    for (let k = 0; k < life; k++) {
      rdCapitalizedAsset += rdHistory[k] * (1 - k / life);
    }
    // Current year R&D amortization = (1/L) * sum_{k=1}^{L} RD_{-k}
    for (let k = 1; k <= life; k++) {
      rdAmortizationAnnual += rdHistory[k] / life;
    }

    rdEbitAdjustment = currentRd - rdAmortizationAnnual;
    ebit += rdEbitAdjustment;
    // Under R&D capitalization, R&D expense is reclassified to CapEx, lifting EBITDA by currentRd and D&A by rdAmortizationAnnual
    ebitda += currentRd;
    da += rdAmortizationAnnual;
    notes.push(
      `Capitalized R&D (${life}-yr life): Created Research Asset (${rdCapitalizedAsset.toFixed(0)}), replaced R&D expense (${currentRd.toFixed(0)}) with amortization (${rdAmortizationAnnual.toFixed(0)}), lifting EBIT by ${rdEbitAdjustment >= 0 ? "+" : ""}${rdEbitAdjustment.toFixed(0)}.`
    );
  }

  // ─── 4. Stock-Based Compensation (SBC) as Real Economic Expense ───
  let sbcExpenseDeducted = 0;
  const sbc = Math.max(0, Math.abs(items.stockBasedCompensation ?? 0));
  if (opts.expenseSbc && sbc > 0) {
    // Note: GAAP EBIT already deducts SBC, whereas street "Adjusted EBITDA" & OCF add SBC back.
    // We ensure normalized Free Cash Flow deducts SBC as an ongoing cash-equivalent compensation cost.
    sbcExpenseDeducted = sbc;
    notes.push(`Treated Stock-Based Compensation (${sbc.toFixed(0)}) as a real cash operating expense in FCFF.`);
  }

  items.operatingIncome = ebit;
  items.depreciationAmortization = da;
  items.ebitda = ebitda;
  items.totalDebt = debt;

  return {
    normalizedItems: items,
    adjustedInvestedCapitalDelta: rdCapitalizedAsset + leaseDebtAdjustment,
    ledger: {
      sourceStandard,
      targetLeaseBasis: opts.targetLeaseBasis,
      leaseEbitdaAdjustment,
      leaseInterestImputed,
      leaseDebtAdjustment,
      rdCapitalizedAsset,
      rdAmortizationAnnual,
      rdEbitAdjustment,
      exceptionalItemsStripped,
      sbcExpenseDeducted,
      notes,
    },
  };
}
