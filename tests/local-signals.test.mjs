import test from "node:test";
import assert from "node:assert/strict";
import { parseLocalAnalysis, buildLocalSignals } from "../shared/local-signals.mjs";

const candles = Array.from({ length: 80 }, (_, index) => ({ t: 1000 + index * 300, o: 100, h: 101, l: 99, c: 100, v: 0 }));
const snapshot = { assets: [{ asset: "NVDA", name: "Nvidia", price: 100, currency: "USD", source: "Yahoo Finance", asOf: "2026-12-01T09:00:00Z", intradayIndicators: { sma20: 100, sma50: 99, rsi14Simple: 55 }, ohlcv: candles }] };
const signal = { asset: "NVDA", action: "BUY", confidence: 75, entryPrice: 100, stopLossPrice: 99, takeProfitPrice: 102, reasoning: "Price is above support.", entryNote: "Only above 100.", suggestedLeverage: 5, bullish: 60 };

test("structured local signals use observed quotes and candles, never model-generated chart data", () => {
  const [result] = buildLocalSignals({ signals: [{ ...signal, currentPrice: 900, ohlcv: [{ c: 999 }] }] }, snapshot, { leverage: 2 });
  assert.equal(result.currentPrice, 100);
  assert.equal(result.ohlcv, candles);
  assert.equal(result.action, "BUY");
  assert.equal(result.stopLossPct, 1);
  assert.equal(result.takeProfitPct, 2);
  assert.equal(result.suggestedLeverage, 2);
  assert.equal(result.rsi, 55);
  assert.equal(result.institutionalFlow, null);
});

test("SELL levels are validated in the correct direction", () => {
  const [result] = buildLocalSignals({ signals: [{ ...signal, action: "SELL", stopLossPrice: 101, takeProfitPrice: 98 }] }, snapshot);
  assert.equal(result.action, "SELL");
  assert.equal(result.stopLossPrice, 101);
  assert.equal(result.takeProfitPrice, 98);
});

for (const changes of [{ stopLossPrice: 110 }, { confidence: 40 }, { takeProfitPrice: 100.5 }, { stopLossPrice: 90 }, { entryPrice: null }]) {
  test(`invalid setup becomes HOLD without fabricated trade levels: ${JSON.stringify(changes)}`, () => {
    const [result] = buildLocalSignals({ signals: [{ ...signal, ...changes }] }, snapshot);
    assert.equal(result.action, "HOLD");
    assert.equal(result.stopLossPrice, null);
    assert.equal(result.stopLossPct, null);
    assert.ok(result.qualityNotes.length > 0);
  });
}

test("HOLD has a chart and reasoning without invented risk levels", () => {
  const [result] = buildLocalSignals({ signals: [{ ...signal, action: "HOLD", entryPrice: null, stopLossPrice: null, takeProfitPrice: null }] }, snapshot);
  assert.equal(result.ohlcv.length, 80);
  assert.equal(result.stopLossPct, null);
  assert.equal(result.takeProfitPct, null);
});

test("missing assets and invalid confidence are reported instead of silently manufacturing signals", () => {
  assert.throws(() => buildLocalSignals({ signals: [] }, snapshot), /incomplete signal/);
  assert.throws(() => buildLocalSignals({ signals: [{ ...signal, confidence: "75" }] }, snapshot), /Invalid confidence/);
  assert.equal(parseLocalAnalysis("Earlier plain text advisory"), null);
  assert.ok(parseLocalAnalysis('```json\n{"signals":[{"asset":"NVDA"}]}\n```'));
  assert.equal(parseLocalAnalysis('{"signals":['), null);
});
