import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const workerUrl = new URL(env.YUNIT_LOCAL_WORKER_URL || "http://localhost:8080");
  if (workerUrl.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(workerUrl.hostname) || workerUrl.username || workerUrl.password || workerUrl.pathname !== "/" || workerUrl.search || workerUrl.hash) {
    throw new Error("YUNIT_LOCAL_WORKER_URL must be a local HTTP origin, e.g. http://localhost:8080");
  }
  const proxy = {
    "/__yunit_worker": {
      target: workerUrl.origin,
      changeOrigin: true,
      rewrite: path => path.replace(/^\/__yunit_worker/, ""),
    },
    "/__market_chart": {
      target: "https://query1.finance.yahoo.com",
      changeOrigin: true,
      headers: { "User-Agent": "Mozilla/5.0" },
      rewrite: path => path.replace(/^\/__market_chart/, "/v8/finance/chart"),
    },
    "/__market_news": {
      target: "https://feeds.finance.yahoo.com",
      changeOrigin: true,
      headers: { "User-Agent": "Mozilla/5.0" },
      rewrite: path => path.replace(/^\/__market_news/, "/rss/2.0/headline"),
    },
    "/__market_cnbc": {
      target: "https://www.cnbc.com",
      changeOrigin: true,
      headers: { "User-Agent": "Mozilla/5.0" },
      rewrite: () => "/id/10000664/device/rss/rss.html",
    },
    "/__market_marketwatch": {
      target: "https://feeds.content.dowjones.io",
      changeOrigin: true,
      headers: { "User-Agent": "Mozilla/5.0" },
      rewrite: () => "/public/rss/mw_topstories",
    },
    "/__market_investinglive": {
      target: "https://investinglive.com",
      changeOrigin: true,
      headers: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      rewrite: () => "/feed/technicalanalysis/",
    },
  };
  return {
    plugins: [react()],
    define: { "import.meta.env.YUNIT_LOCAL_WORKER_URL": JSON.stringify(workerUrl.origin) },
    server: { host: "localhost", proxy },
    preview: { host: "localhost", proxy },
    build: {
      outDir: "dist",
      sourcemap: false,
    },
  };
});
