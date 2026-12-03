import test from "node:test";
import assert from "node:assert/strict";
import { marketSymbol, parseChart, technicals, summarizeMarket, fetchMarketSnapshot } from "../shared/market-data.mjs";

const chart = (overrides = {}) => ({ chart: { result: [{ meta: { symbol: "NVDA", currency: "USD", regularMarketPrice: 100, regularMarketTime: 1000, ...overrides }, timestamp: [900, 1100], indicators: { quote: [{ open: [99, 100], high: [101, 103], low: [98, 99], close: [100, 102], volume: [1000, 2000] }] } }] } });
const news = () => [{ title: "Stock markets today", url: "https://example.com/market", publishedAt: new Date().toISOString() }];

test("market symbol aliases preserve commodities and custom tickers", () => {
  assert.equal(marketSymbol("Gold"), "GC=F");
  assert.equal(marketSymbol("CRUDEOIL"), "CL=F");
  assert.equal(marketSymbol("brk-b"), "BRK-B");
  assert.throws(() => marketSymbol("NVDA?foo=bar"), /Unsupported/);
});

test("chart parsing drops missing and invalid candles rather than inventing OHLC", () => {
  const data = chart();
  data.chart.result[0].indicators.quote[0].open[1] = null;
  assert.equal(parseChart(data).candles.length, 1);
  assert.throws(() => parseChart({ chart: { error: { code: "Not Found" } } }), /No chart/);
});

test("price selection uses a newer extended-hours candle with its timestamp", () => {
  const snapshot = summarizeMarket("NVDA", parseChart(chart()), null);
  assert.equal(snapshot.price, 102);
  assert.equal(snapshot.asOf, new Date(1100000).toISOString());
  assert.equal(snapshot.priceType, "latest 5-minute candle close");
  assert.equal(snapshot.dailyIndicators, null);
});

test("a newer regular-session quote outranks older candles", () => {
  const snapshot = summarizeMarket("NVDA", parseChart(chart({ regularMarketTime: 1200 })), null);
  assert.equal(snapshot.price, 100);
  assert.equal(snapshot.asOf, new Date(1200000).toISOString());
  assert.equal(snapshot.session, "regular");
});

test("commodity futures accept Yahoo's unnamed nested trading periods", () => {
  const data = chart({ symbol: "CL=F", instrumentType: "FUTURE", tradingPeriods: [[{ start: 800, end: 1200 }], [{ start: 2000, end: 3000 }]] });
  const snapshot = summarizeMarket("CrudeOil", parseChart(data), null);
  assert.equal(snapshot.symbol, "CL=F");
  assert.equal(snapshot.price, 102);
  assert.equal(snapshot.session, "regular");
  assert.equal(snapshot.ohlcv.length, 2);
});

test("equity named session groups still distinguish pre-market observations", () => {
  const data = chart({ tradingPeriods: { pre: [[{ start: 800, end: 1200 }]], regular: [[{ start: 1200, end: 2000 }]] } });
  assert.equal(summarizeMarket("NVDA", parseChart(data), null).session, "pre");
});

test("missing or malformed optional session metadata never discards usable prices", () => {
  for (const tradingPeriods of [undefined, [null, "invalid", {}], { regular: [null, {}, { start: "800", end: 1200 }] }]) {
    const snapshot = summarizeMarket("Gold", parseChart(chart({ tradingPeriods, currentTradingPeriod: { regular: { start: 800, end: 1200 } } })), null);
    assert.equal(snapshot.price, 102);
    assert.equal(snapshot.session, "regular");
  }
  assert.equal(summarizeMarket("Gold", parseChart(chart({ tradingPeriods: [null, {}] })), null).session, "unknown");
});

test("technical indicators require enough source data and handle flat prices", () => {
  const flat = Array.from({ length: 50 }, () => ({ c: 100, v: 20 }));
  assert.deepEqual(technicals(flat), { sma20: 100, sma50: 100, rsi14Simple: 50, latestCandleVolume: 20, candleCount: 50 });
  assert.equal(technicals(flat.slice(0, 10)).rsi14Simple, null);
  assert.equal(technicals(flat.map((candle, index) => ({ ...candle, c: index + 100 }))).rsi14Simple, 100);
});

test("market snapshots retain partial failures and news with no worker/Claude credentials", async () => {
  const snapshot = await fetchMarketSnapshot(["NVDA", "BAD"], {
    parseNewsImpl: news,
    fetchImpl: async (url, options) => {
      assert.equal(options.credentials, "omit");
      assert.equal(options.headers, undefined);
      assert.ok(url.startsWith("/__market_"));
      if (url.includes("BAD")) return new Response("unavailable", { status: 404 });
      if (!url.startsWith("/__market_chart")) return new Response("xml");
      return Response.json(chart());
    },
  });
  assert.equal(snapshot.assets[0].price, 102);
  assert.equal(snapshot.assets[0].headlines[0].title, "Stock markets today");
  assert.match(snapshot.assets[1].error, /404/);
  assert.deepEqual(snapshot.sources.map(source => source.source), ["Yahoo Finance", "CNBC", "MarketWatch"]);
  assert.ok(snapshot.sources.every(source => source.available));
});

test("complete market failure blocks analysis rather than providing fabricated data", async () => {
  await assert.rejects(fetchMarketSnapshot(["NVDA"], { fetchImpl: async () => new Response("", { status: 429 }) }), /No worker job was submitted/);
});

test("news and daily feed failures leave a quote usable with explicit gaps", async () => {
  const snapshot = await fetchMarketSnapshot(["NVDA"], {
    parseNewsImpl: news,
    fetchImpl: async url => url.includes("interval=5m") ? Response.json(chart()) : url === "/__market_cnbc" || url === "/__market_marketwatch" ? new Response("xml") : new Response("", { status: 503 }),
  });
  assert.equal(snapshot.assets[0].price, 102);
  assert.deepEqual(snapshot.assets[0].warnings, ["Daily indicators unavailable.", "News feed unavailable."]);
  assert.deepEqual(snapshot.assets[0].headlines, []);
});

test("missing an independent news source blocks inference and preserves the visible source gaps", async () => {
  await assert.rejects(fetchMarketSnapshot(["NVDA"], {
    parseNewsImpl: news,
    fetchImpl: async url => url === "/__market_cnbc" ? new Response("", { status: 503 }) : url.startsWith("/__market_chart") ? Response.json(chart()) : new Response("xml"),
  }), error => /Three independent/.test(error.message) && error.marketSnapshot.sources.filter(source => source.available).length === 2);
});

test("old archived news cannot count as an available market source", async () => {
  await assert.rejects(fetchMarketSnapshot(["NVDA"], {
    parseNewsImpl: () => [{ ...news()[0], publishedAt: "2020-01-01T00:00:00Z" }],
    fetchImpl: async url => url.startsWith("/__market_chart") ? Response.json(chart()) : new Response("xml"),
  }), /Three independent/);
});

test("setup candidates sit beyond the recent swing and pass the local signal gate", async () => {
  const { setupCandidates, marketContext } = await import("../shared/market-data.mjs");
  const { buildLocalSignals } = await import("../shared/local-signals.mjs");
  const candles = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 100, h: 100.6 + (i % 3) * 0.1, l: 99.4 - (i % 3) * 0.1, c: 100, v: 1 }));
  const setup = setupCandidates(100, candles, 2.5);
  assert.ok(setup.long.stopLossPrice < 99.2 && setup.long.withinStopCap);
  assert.ok(setup.short.stopLossPrice > 100.8 && setup.short.withinStopCap);
  assert.equal(setupCandidates(100, candles, 0.5).long.withinStopCap, false);
  assert.equal(setupCandidates(100, candles.slice(0, 3)), null);
  const quote = { asset: "OXY", price: 100, currency: "USD", ohlcv: candles };
  const context = JSON.parse(marketContext({ assets: [quote, { asset: "BAD", error: "x" }] }, { slCaps: { OXY: 2.0 } }));
  assert.equal(context.assets[0].setupCandidates.stopCapPct, 2.0);
  assert.equal(context.assets[0].ohlcv, undefined);
  assert.equal(context.assets[1].setupCandidates, undefined);
  for (const [action, levels] of [["BUY", setup.long], ["SELL", setup.short]]) {
    const [signal] = buildLocalSignals({ signals: [{ asset: "OXY", action, confidence: 70, reasoning: "test", ...levels }] }, { assets: [quote] }, { slCaps: { OXY: 2.0 } });
    assert.equal(signal.action, action, signal.reasoning);
  }
});
