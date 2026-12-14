import { NextResponse, type NextRequest } from "next/server";
import { parseNaturalLanguageScreenerQuery, runInvestmentCommittee } from "@/lib/ai/committee-and-scenarios";
import { guardApiRequest } from "@/lib/api-helpers";
import { getCompanySnapshot, runGlobalScreener, searchGlobalStocks } from "@/lib/providers/composite";
import { fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import {
  buildHeuristicAssumptions,
  computeForensics,
  computeRatios,
  extractValuationBaseline,
  runMonteCarloValuation,
  runValuationCore,
} from "@/lib/quant";

const MCP_TOOLS = [
  {
    name: "search_global_stocks",
    description: "Search across 60,000+ global stocks (US, India NSE/BSE, Europe, APAC, ADRs) by ticker or company name.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Ticker symbol or company name (e.g. 'NVDA', 'Reliance', 'TSMC')" },
      },
      required: ["query"],
    },
  },
  {
    name: "analyze_stock_valuation_and_forensics",
    description:
      "Fetch live TTM financials, FX/ADR-normalized ratios, Piotroski/Altman/Beneish forensic scores, sector-adaptive valuation (FCFF DCF, Bank Excess Return, REIT AFFO, S-Curve, Cyclical), Reverse DCF, and 10,000-trial Monte Carlo.",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Yahoo/Exchange ticker symbol (e.g. 'AAPL', 'RELIANCE.NS', 'HDFCBANK.NS', 'TSM')" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "run_ai_investment_committee",
    description:
      "Convene the Adversarial Bull Analyst, Forensic Short-Seller, and Lead Portfolio Manager grounded in SEC/exchange filings & deterministic DCF models.",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Ticker symbol" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "screen_global_stocks",
    description: "Screen global equities using natural-language criteria (e.g. 'Undervalued Indian banks or high ROIC US tech with Piotroski >= 7').",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Natural-language screening query" },
      },
      required: ["prompt"],
    },
  },
];

export async function GET() {
  return NextResponse.json({
    protocol: "Model Context Protocol (Streamable HTTP)",
    server: "finsight-ai-mcp",
    version: "2.0.0",
    tools: MCP_TOOLS,
  });
}

export async function POST(req: NextRequest) {
  const blocked = await guardApiRequest(req, 60);
  if (blocked) return blocked;

  let rpcId: string | number | null = null;
  try {
    const body = (await req.json()) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    rpcId = body.id ?? null;

    if (body.method === "initialize") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "finsight-ai-mcp", version: "2.0.0" },
        },
      });
    }

    if (body.method === "tools/list") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id: rpcId,
        result: { tools: MCP_TOOLS },
      });
    }

    if (body.method === "tools/call") {
      const name = String(body.params?.name ?? "");
      const args = (body.params?.arguments as Record<string, unknown> | undefined) ?? {};

      if (name === "search_global_stocks") {
        const hits = await searchGlobalStocks(String(args.query ?? ""), 10);
        return NextResponse.json({
          jsonrpc: "2.0",
          id: rpcId,
          result: { content: [{ type: "text", text: JSON.stringify(hits, null, 2) }] },
        });
      }

      if (name === "analyze_stock_valuation_and_forensics") {
        const symbol = String(args.symbol ?? "AAPL");
        const [snapshot, liveUs10Y] = await Promise.all([
          getCompanySnapshot(symbol),
          fetchLiveUs10YYield(),
        ]);
        const ratios = computeRatios(snapshot);
        const forensics = computeForensics(snapshot);
        const base = extractValuationBaseline(snapshot, liveUs10Y);
        const assump = buildHeuristicAssumptions(base, undefined, liveUs10Y);
        const valuation = runValuationCore(base, assump);
        const monteCarlo = runMonteCarloValuation(base, assump, 10000);

        return NextResponse.json({
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    symbol: snapshot.symbol,
                    name: snapshot.name,
                    price: snapshot.price,
                    tradingCurrency: snapshot.tradingCurrency,
                    reportingCurrency: snapshot.reportingCurrency,
                    dataHealth: snapshot.dataHealth,
                    valuation: {
                      model: valuation.modelLabel,
                      intrinsicValuePerShare: valuation.intrinsicValuePerShare,
                      upside: valuation.upside,
                      verdict: valuation.verdict,
                      wacc: valuation.wacc,
                      reverseDcfImpliedGrowth: valuation.reverseDcfImpliedGrowth,
                    },
                    monteCarlo: {
                      p10: monteCarlo.p10,
                      p50: monteCarlo.p50,
                      p90: monteCarlo.p90,
                      probabilityAboveCurrentPrice: monteCarlo.probabilityAboveCurrentPrice,
                    },
                    forensics,
                    ratios,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        });
      }

      if (name === "run_ai_investment_committee") {
        const symbol = String(args.symbol ?? "AAPL");
        const [snapshot, liveUs10Y] = await Promise.all([
          getCompanySnapshot(symbol),
          fetchLiveUs10YYield(),
        ]);
        const base = extractValuationBaseline(snapshot, liveUs10Y);
        const ratios = computeRatios(snapshot);
        const forensics = computeForensics(snapshot);
        const report = await runInvestmentCommittee({ snapshot, base, ratios, forensics });

        return NextResponse.json({
          jsonrpc: "2.0",
          id: rpcId,
          result: { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] },
        });
      }

      if (name === "screen_global_stocks") {
        const nl = parseNaturalLanguageScreenerQuery(String(args.prompt ?? ""));
        const items = runGlobalScreener(nl.filter);
        return NextResponse.json({
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [{ type: "text", text: JSON.stringify({ interpretedAs: nl.interpretedAs, items }, null, 2) }],
          },
        });
      }

      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32601, message: `Method not supported: ${body.method}` },
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32603, message: err instanceof Error ? err.message : "Internal MCP error" },
      },
      { status: 500 }
    );
  }
}
