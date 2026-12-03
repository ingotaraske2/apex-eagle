const number = value => typeof value === "number" && Number.isFinite(value) ? value : null;
const text = value => typeof value === "string" ? value.trim().slice(0, 1200) : "";
const positive = value => number(value) > 0 ? value : null;

export function parseLocalAnalysis(answer) {
  const clean = answer.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed;
  try { parsed = JSON.parse(clean); } catch { return null; }
  if (!Array.isArray(parsed.signals) || !parsed.signals.length) return null;
  return parsed;
}

export function buildLocalSignals(analysis, snapshot, { leverage = 1, slCaps = {} } = {}) {
  if (!analysis?.signals || !snapshot?.assets) throw new Error("The structured analysis has no matching market snapshot. Run Analyze to refresh it.");
  const byAsset = new Map();
  for (const signal of analysis.signals) {
    const asset = text(signal?.asset).toUpperCase();
    if (!asset || byAsset.has(asset)) throw new Error("The worker returned duplicate or invalid asset signals.");
    byAsset.set(asset, signal);
  }
  return snapshot.assets.map(quote => {
    const raw = byAsset.get(quote.asset.toUpperCase());
    if (!raw || !["BUY", "SELL", "HOLD"].includes(raw.action) || !text(raw.reasoning)) throw new Error(`The worker returned an incomplete signal for ${quote.asset}. Try fewer assets.`);
    const confidence = number(raw.confidence);
    if (confidence === null || confidence < 0 || confidence > 100) throw new Error(`Invalid confidence for ${quote.asset}.`);
    const entry = positive(raw.entryPrice), stop = positive(raw.stopLossPrice), target = positive(raw.takeProfitPrice);
    const direction = raw.action === "SELL" ? -1 : 1;
    const hasLevels = entry && stop && target && (entry - stop) * direction > 0 && (target - entry) * direction > 0;
    const slPct = hasLevels ? Math.abs(entry - stop) / entry * 100 : null;
    const tpPct = hasLevels ? Math.abs(target - entry) / entry * 100 : null;
    const cap = slCaps[quote.asset] ?? slCaps[quote.asset.toUpperCase()] ?? slCaps.DEFAULT ?? 2.5;
    const failures = [];
    if (raw.action !== "HOLD") {
      if (!hasLevels) failures.push("Entry, stop and target prices are missing or inconsistent.");
      if (hasLevels && (slPct > cap || tpPct < slPct * 1.5)) failures.push(`Setup does not meet the ${cap}% stop cap and 1.5:1 minimum reward/risk.`);
      if (confidence < 65) failures.push("Model confidence is below 65%.");
      if (!positive(quote.price)) failures.push("No source quote is available.");
      if (quote.currency !== "USD") failures.push("Position sizing requires a USD quote.");
    }
    const action = failures.length ? "HOLD" : raw.action;
    const activeLevels = action !== "HOLD" && hasLevels;
    const indicators = quote.intradayIndicators || {};
    const sma20 = indicators.sma20, sma50 = indicators.sma50;
    const trend = number(sma20) !== null && number(sma50) !== null ? sma20 > sma50 ? "UPTREND" : sma20 < sma50 ? "DOWNTREND" : "SIDEWAYS" : "SIDEWAYS";
    return {
      provider: "local", asset: quote.asset, assetFull: quote.name || quote.asset, action, confidence,
      currentPrice: positive(quote.price), currency: quote.currency || "Unknown", quoteSource: quote.source, quoteAsOf: quote.asOf,
      quoteMarketSession: quote.session, suggestedLeverage: Math.max(1, Math.min(leverage, number(raw.suggestedLeverage) || 1)),
      entryPrice: activeLevels ? entry : null, stopLossPrice: activeLevels ? stop : null, takeProfitPrice: activeLevels ? target : null,
      stopLossPct: activeLevels ? +slPct.toFixed(3) : null, takeProfitPct: activeLevels ? +tpPct.toFixed(3) : null,
      stopLossNote: activeLevels ? `${stop} ${quote.currency} · model stop level` : "No actionable stop level.",
      takeProfitNote: activeLevels ? `${target} ${quote.currency} · model target` : "No actionable target.",
      entryNote: text(raw.entryNote) || "Wait for a supported entry condition.",
      reasoning: [text(raw.reasoning), ...failures].join(" "), keyLevel: entry ? `${entry} ${quote.currency}` : "Unavailable",
      rsi: number(indicators.rsi14Simple), trend, patterns: text(raw.patterns) || "Not specified",
      bullish: number(raw.bullish) !== null ? Math.min(100, Math.max(0, raw.bullish)) : null,
      ohlcv: Array.isArray(quote.ohlcv) ? quote.ohlcv : quote.recentCandles || [], chartInterval: "5m · observed candles",
      institutionalFlow: null,
      sentimentSummary: {
        headline: text(raw.headline) || text(raw.reasoning),
        bullPoints: text(raw.bullCase) ? [text(raw.bullCase)] : [], bearPoints: text(raw.bearCase) ? [text(raw.bearCase)] : [],
        catalysts: text(raw.catalyst) ? [text(raw.catalyst)] : [], analystConsensus: "Unavailable",
      },
      qualityNotes: failures,
    };
  });
}
