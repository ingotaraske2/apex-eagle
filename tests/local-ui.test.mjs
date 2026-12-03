import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { build } from "esbuild";

test("the shared signal card renders charts and full structured sections for local BUY and HOLD results", async () => {
  const source = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8") + "\nexport { SignalCard };";
  const result = await build({
    jsx: "automatic", bundle: true, platform: "node", format: "cjs", write: false,
    loader: { ".css": "empty" }, define: { "import.meta.env": "{}" }, logLevel: "silent",
    stdin: { resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx", contents: `
      import React from "react";
      import {renderToStaticMarkup} from "react-dom/server";
      import {SignalCard} from "./src/App.jsx";
      const base={provider:"local",asset:"NVDA",assetFull:"Nvidia",confidence:70,currentPrice:100,currency:"USD",suggestedLeverage:2,bullish:60,entryNote:"Only after confirmation",reasoning:"Observed price support",quoteSource:"Yahoo Finance",quoteAsOf:"2026-12-01T09:00:00Z",rsi:50,ohlcv:[],sentimentSummary:{headline:"Observed evidence",bullPoints:["Support"],bearPoints:["Resistance"],catalysts:["CNBC market headline"]}};
      globalThis.buyMarkup=renderToStaticMarkup(<SignalCard signal={{...base,action:"BUY",stopLossPct:1,takeProfitPct:2}} budget={10000} riskPct={2} leverage={2}/>);
      globalThis.holdMarkup=renderToStaticMarkup(<SignalCard signal={{...base,action:"HOLD",stopLossPct:null,takeProfitPct:null}} budget={10000} riskPct={2} leverage={2}/>);
    ` },
    plugins: [{ name: "export-tested-card", setup(builder) { builder.onLoad({ filter: /\/src\/App\.jsx$/ }, () => ({ contents: source, loader: "jsx" })); } }],
  });
  const context = vm.createContext({ console, process, require: createRequire(import.meta.url), module: { exports: {} }, exports: {}, TextEncoder, TextDecoder, Buffer });
  vm.runInContext(result.outputFiles[0].text, context);
  for (const markup of [context.buyMarkup, context.holdMarkup]) {
    for (const section of ["candlestick chart with SMA20 and SMA50", "RSI chart", "Confidence", "Stop Loss", "Take Profit", "Position Sizing", "Bull Case", "Bear Case", "AI Chart Analysis"]) assert.ok(markup.includes(section), `Missing ${section}`);
    assert.ok(!markup.includes("NaN"));
  }
  assert.ok(context.buyMarkup.includes("Execution Checklist"));
  assert.ok(!context.holdMarkup.includes("Execution Checklist"));
  assert.ok(context.holdMarkup.includes("No actionable entry, stop or target"));
});
