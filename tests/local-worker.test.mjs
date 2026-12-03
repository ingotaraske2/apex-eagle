import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getWorkerConfig, signInWorker, runWorkerAdvisory, resumeWorkerAdvisory, findRecentWorkerAdvisory, readPendingWorkerJob, savePendingWorkerJob, clearPendingWorkerJob } from "../shared/local-worker.mjs";

const config = { url: "https://example.supabase.co", key: "sb_publishable_test", provider: "turnstile", sitekey: "public-site-key" };
const connection = { token: "worker-user-token" };
const input = { assets: ["NVDA"], budget: 10000, riskPct: 2, leverage: 2, notes: "Dated user context: café €" };
const jobId = "e6d7aa40-0000-4000-8000-000000000001";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
// Match the actual gateway lifecycle and decision fields, rather than using the
// decision's "calculated" value as a fictional lifecycle state.
const completedResults = () => ({ state: "completed", decision: { status: "calculated", write_allowed: false }, items: [{ ordinal: 1, result: { status: "found", advisory_only: true, mock_only: true, answer: "Conditional analysis of supplied prices.", model: "gpt-oss-20b" } }] });

test("worker config accepts only public gateway auth configuration", async () => {
  assert.deepEqual(await getWorkerConfig({ fetchImpl: async () => json(config) }), config);
  await assert.rejects(getWorkerConfig({ fetchImpl: async () => json({ ...config, url: "http://evil.test" }) }), /not a configured/);
  await assert.rejects(getWorkerConfig({ fetchImpl: async () => json({ ...config, key: "service_role" }) }), /not a configured/);
});

test("worker login sends CAPTCHA to Auth and checks gateway permissions with the user token", async () => {
  const requests = [];
  const session = await signInWorker(config, { email: " test@example.com ", password: "test-password", captchaToken: "captcha-proof" }, {
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return url.startsWith(config.url) ? json({ access_token: "user-token", refresh_token: "not-retained", user: { email: "test@example.com" } }) : json({ target: "S4-MOCK" });
    },
  });
  assert.equal(requests[0].url, `${config.url}/auth/v1/token?grant_type=password`);
  assert.deepEqual(JSON.parse(requests[0].options.body), { email: "test@example.com", password: "test-password", gotrue_meta_security: { captcha_token: "captcha-proof" } });
  assert.equal(requests[1].url, "/__yunit_worker/test/me");
  assert.equal(requests[1].options.headers.Authorization, "Bearer user-token");
  assert.equal(session.provider, "local");
  assert.equal(session.user.authProvider, "worker");
  assert.ok(!JSON.stringify(session).includes("not-retained"));
});

test("worker login refuses missing CAPTCHA before making a request", async () => {
  await assert.rejects(signInWorker(config, { email: "a", password: "b" }, { fetchImpl: () => assert.fail("No fetch expected") }), /CAPTCHA/);
});

test("local advisory submits once, polls and returns only a successful advisory answer", async () => {
  const requests = [], statuses = [];
  let polls = 0;
  const result = await runWorkerAdvisory(connection, { ...input, marketSnapshot: {}, marketContext: '{"price":100,"asOf":"2026-12-01T09:00:00Z"}' }, {
    wait: async () => {}, onStatus: text => statuses.push(text),
    fetchImpl: async (url, options) => {
      assert.ok(url.startsWith("/__yunit_worker/"), "No Claude or model-server requests");
      assert.equal(options.headers.Authorization, "Bearer worker-user-token");
      requests.push({ url, options });
      if (options.method === "POST") return json({ id: jobId }, 202);
      if (url.endsWith("/results")) {
        const result = completedResults();
        result.items[0].result.answer = '{"signals":[{"asset":"NVDA","action":"HOLD"}]}';
        return json(result);
      }
      return json({ state: ++polls < 3 ? "running" : "completed" });
    },
  });
  assert.equal(result.jobId, jobId);
  assert.equal(result.model, "gpt-oss-20b");
  assert.equal(result.state, "completed");
  assert.equal(requests.filter(request => request.options.method === "POST").length, 1);
  const submitted = JSON.parse(requests[0].options.body);
  assert.equal(submitted.target, "S4-MOCK");
  assert.equal(submitted.execution_mode, "simulate");
  assert.deepEqual(submitted.items, []);
  assert.equal(submitted.attachments[0].name, "apex-market-data.txt");
  assert.equal(Buffer.from(submitted.attachments[1].content_base64, "base64").toString("utf8"), input.notes);
  assert.match(requests[0].options.headers["Idempotency-Key"], /^[0-9a-f-]{36}$/);
  assert.ok(statuses.some(status => status.includes("running")));
});

for (const reason of ["model_not_configured", "analysis_unavailable_or_authorization_revoked"]) {
  test(`worker ${reason} surfaces a useful failure instead of falling back to Claude`, async () => {
    await assert.rejects(runWorkerAdvisory(connection, input, {
      fetchImpl: async (url, options) => options.method === "POST" ? json({ id: jobId }) : url.endsWith("/results") ? json({ state: "review", items: [{ result: { status: "review", reason } }] }) : json({ state: "review" }),
    }), reason === "model_not_configured" ? /no model configured/ : /could not complete/);
  });
}

test("lost submission responses are not retried", async () => {
  let requests = 0;
  await assert.rejects(runWorkerAdvisory(connection, input, { fetchImpl: async () => { requests++; throw Error("network failed"); } }), /Cannot reach/);
  assert.equal(requests, 1);
});

test("expired or denied worker sessions ask for reconnection", async () => {
  await assert.rejects(runWorkerAdvisory(connection, input, { fetchImpl: async () => json({}, 403) }), /Reconnect/);
});

test("oversized context fails before submitting a job", async () => {
  await assert.rejects(runWorkerAdvisory(connection, { ...input, marketContext: "x".repeat(16000) }, { fetchImpl: () => assert.fail("No job expected") }), /context limit/);
});

test("timeout after submission retains the job ID for recovery", async () => {
  await assert.rejects(runWorkerAdvisory(connection, input, {
    timeoutMs: 5,
    fetchImpl: async (_url, options) => options.method === "POST" ? json({ id: jobId }) : json({ state: "running" }),
  }), error => error.message.includes("timed out") && error.message.includes(jobId));
});

test("a completed existing job is recovered using GET requests only", async () => {
  const requests = [];
  const result = await resumeWorkerAdvisory(connection, jobId, ["NVDA"], {
    fetchImpl: async (url, options) => {
      requests.push(url);
      assert.equal(options.method, "GET");
      return json(url.endsWith("/results") ? completedResults() : { state: "completed" });
    },
  });
  assert.equal(result.answer, completedResults().items[0].result.answer);
  assert.equal(requests.length, 2);
});

test("recent-job recovery skips unrelated jobs and restores the existing APEX answer", async () => {
  const result = await findRecentWorkerAdvisory(connection, {
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "GET");
      if (url.includes("?limit=")) return json([{ id: jobId, operation: "business_job", target: "S4-MOCK", route: "unstructured", state: "completed" }]);
      return json({ ...completedResults(), submission: { instruction: "Read-only APEX Eagle market advisory for NVDA, BRK.B.\nPortfolio USD 10000" } });
    },
  });
  assert.deepEqual(result.assets, ["NVDA", "BRK.B"]);
  assert.equal(result.jobId, jobId);
  assert.equal(await findRecentWorkerAdvisory(connection, { fetchImpl: async () => json([]) }), null);
});

test("pending-job metadata survives polling interruption without storing credentials or mixing accounts", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  savePendingWorkerJob(storage, "one@example.com", { jobId, assets: ["NVDA"], token: "must-not-save" });
  assert.deepEqual(readPendingWorkerJob(storage, "one@example.com"), { jobId, assets: ["NVDA"] });
  assert.equal(readPendingWorkerJob(storage, "two@example.com"), null);
  assert.ok(![...values.values()][0].includes("must-not-save"));
  clearPendingWorkerJob(storage, "one@example.com");
  assert.equal(readPendingWorkerJob(storage, "one@example.com"), null);
});

test("the real local analysis action fetches market data before the worker and never calls Claude", async () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const order = [];
  let advisory, loading;
  const context = vm.createContext({
    connection: { provider: "local", token: "user" }, selectedAssets: ["NVDA"], loading: false,
    budget: 10000, riskPct: 2, leverage: 2, marketNotes: "notes", localRequest: {}, AbortController,
    readPendingWorkerJob: () => null, clearPendingWorkerJob() {}, recoveryStorage: null, workerAccount: "test@example.com",
    applyLocalResult: value => { advisory = value; },
    fetchMarketSnapshot: async () => { order.push("market"); return { assets: [{ asset: "NVDA", price: 100 }] }; },
    marketContext: JSON.stringify, SL_CAPS: {},
    runWorkerAdvisory: async (_connection, body) => { order.push("worker"); assert.equal(body.marketSnapshot.assets[0].price, 100); return { answer: "local result" }; },
    callApi: () => assert.fail("Claude must not be called"),
    setLoading: value => { loading = value; }, setLocalAdvisory: value => { advisory = value; },
    setError() {}, setSignals() {}, setOutcomeStatus() {}, setSentiment() {}, setRiskSummary() {}, setMarketSnapshot() {}, setTab() {}, setLoaderStep() {},
  });
  const start = app.indexOf("  const runAnalysis = async () => {");
  const end = app.indexOf('\n  return (\n    <div style={{ background: C.bg', start);
  vm.runInContext(app.slice(start, end) + "\nglobalThis.runAnalysis = runAnalysis;", context);
  await context.runAnalysis();
  assert.deepEqual(order, ["market", "worker"]);
  assert.equal(advisory.answer, "local result");
  assert.equal(loading, false);
});
