import {
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import type { CompanySnapshot } from "@/lib/domain/schemas";

export const stocksTable = pgTable(
  "stocks",
  {
    symbol: text("symbol").primaryKey(),
    name: text("name").notNull(),
    exchange: text("exchange").notNull(),
    country: text("country").notNull().default("US"),
    sector: text("sector"),
    industry: text("industry"),
    cik: text("cik"),
    isin: text("isin"),
    tradingCurrency: text("trading_currency").notNull().default("USD"),
    reportingCurrency: text("reporting_currency").notNull().default("USD"),
    adrRatio: doublePrecision("adr_ratio").notNull().default(1),
    price: doublePrecision("price"),
    marketCapUsd: doublePrecision("market_cap_usd"),
    peTtm: doublePrecision("pe_ttm"),
    roic: doublePrecision("roic"),
    fcfMargin: doublePrecision("fcf_margin"),
    revenueGrowth: doublePrecision("revenue_growth"),
    piotroskiF: integer("piotroski_f"),
    altmanZ: doublePrecision("altman_z"),
    beneishM: doublePrecision("beneish_m"),
    intrinsicUpside: doublePrecision("intrinsic_upside"),
    valuationModel: text("valuation_model"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("stocks_sector_idx").on(table.sector),
    index("stocks_country_idx").on(table.country),
    index("stocks_exchange_idx").on(table.exchange),
  ]
);

export const companySnapshotsTable = pgTable("company_snapshots", {
  symbol: text("symbol").primaryKey(),
  snapshot: jsonb("snapshot").$type<CompanySnapshot>().notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const filingChunksTable = pgTable(
  "filing_chunks",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    formType: text("form_type").notNull(),
    filingDate: text("filing_date").notNull(),
    section: text("section").notNull(),
    content: text("content").notNull(),
    sourceUrl: text("source_url"),
    embedding: jsonb("embedding").$type<number[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("filing_chunks_symbol_idx").on(table.symbol)]
);

export const watchlistsTable = pgTable("watchlists", {
  id: serial("id").primaryKey(),
  ownerKey: text("owner_key").notNull().unique(),
  name: text("name").notNull().default("Core Watchlist"),
  symbols: jsonb("symbols").$type<string[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
