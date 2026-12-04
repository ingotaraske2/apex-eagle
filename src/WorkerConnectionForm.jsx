import { useEffect, useRef, useState } from "react";
import { getWorkerConfig, signInWorker } from "../shared/local-worker.mjs";
import "./WorkerConnectionForm.css";

export const LOCAL_WORKER_URL = import.meta.env.YUNIT_LOCAL_WORKER_URL || "http://localhost:8080";
const scriptLoads = new Map();

function loadCaptcha(provider) {
  const name = provider === "turnstile" ? "turnstile" : "hcaptcha";
  if (window[name]) return Promise.resolve(window[name]);
  if (!scriptLoads.has(name)) {
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = name === "turnstile"
        ? "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        : "https://js.hcaptcha.com/1/api.js?render=explicit";
      script.async = true;
      const timer = setTimeout(() => { script.remove(); reject(new Error("CAPTCHA timed out. Check your connection and retry.")); }, 15000);
      script.onload = () => {
        clearTimeout(timer);
        if (window[name]) resolve(window[name]);
        else reject(new Error("The CAPTCHA provider did not load."));
      };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error("CAPTCHA failed to load. Check your connection and retry.")); };
      document.head.append(script);
    }).catch(error => { scriptLoads.delete(name); throw error; });
    scriptLoads.set(name, promise);
  }
  return scriptLoads.get(name);
}

export default function WorkerConnectionForm({ theme: C, onConnect, connection }) {
  const [config, setConfig] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [captchaToken, setCaptchaToken] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [reauthenticate, setReauthenticate] = useState(false);
  const sessionConnection = reauthenticate ? null : connection;
  const captchaNode = useRef(null);
  const captcha = useRef(null);
  const request = useRef(null);

  useEffect(() => {
    if (sessionConnection) return;
    let active = true;
    let mounted;
    const controller = new AbortController();
    setConfig(null); setCaptchaToken(null); setError(null);
    (async () => {
      try {
        const cfg = await getWorkerConfig({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        const provider = await loadCaptcha(cfg.provider);
        if (!active) return;
        const widget = provider.render(captchaNode.current, {
          sitekey: cfg.sitekey, theme: document.documentElement.dataset.theme || "dark",
          callback: token => { if (active) setCaptchaToken(token); },
          "expired-callback": () => { if (active) setCaptchaToken(null); },
          "error-callback": () => {
            if (active) { setCaptchaToken(null); setError("CAPTCHA failed. Ensure localhost is allowed for the worker's site key, then retry."); }
          },
        });
        mounted = { provider, widget }; captcha.current = mounted;
        setConfig(cfg);
      } catch (err) { if (active) setError(err.message); }
    })();
    return () => {
      active = false; controller.abort(); request.current?.abort();
      if (mounted) { mounted.provider.remove(mounted.widget); if (captcha.current === mounted) captcha.current = null; }
    };
  }, [attempt, sessionConnection]);

  async function submit(event) {
    event.preventDefault();
    if (sessionConnection) { onConnect(sessionConnection); return; }
    if (!config || !captchaToken || busy) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(null);
    try {
      const session = await signInWorker(config, { email, password, captchaToken }, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if (!controller.signal.aborted) onConnect(session);
    } catch (err) { if (!controller.signal.aborted) setError(err.message); }
    finally {
      if (!controller.signal.aborted) {
        setPassword(""); setBusy(false); setCaptchaToken(null);
        if (captcha.current) captcha.current.provider.reset(captcha.current.widget);
      }
    }
  }

  return (
    <form className="worker-connect" onSubmit={submit} style={{ "--worker-surface": C.surface, "--worker-border": C.border, "--worker-text": C.text, "--worker-secondary": C.textDim, "--worker-muted": C.muted, "--worker-accent": C.accent, "--worker-error": C.sell }}>
      <div className="worker-connect__heading">
        <h2>Connect your local worker</h2>
        <p>Use the same account as your YUnit worker console.</p>
        <div className="worker-connect__endpoint"><span aria-hidden="true">⌘</span><span>{LOCAL_WORKER_URL}</span></div>
      </div>
      {sessionConnection ? <div>
        <p className="worker-connect__account">{sessionConnection.user.email}</p>
        <button className="worker-connect__secondary" type="button" onClick={() => setReauthenticate(true)}>Use another account / sign in again</button>
      </div> : <>
        <label className="worker-connect__field">Worker email
          <input className="worker-connect__input" type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" placeholder="you@example.com" required />
        </label>
        <label className="worker-connect__field">Worker password
          <input className="worker-connect__input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" placeholder="Enter your password" required />
        </label>
        <div className="worker-connect__captcha" ref={captchaNode} />
        {!config && !error && <p className="worker-connect__note" role="status">Connecting to worker…</p>}
      </>}
      {error && <p className="worker-connect__error" role="alert">{error}</p>}
      {error && !sessionConnection && <button className="worker-connect__secondary" type="button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>Retry connection</button>}
      <button className="worker-connect__submit" type="submit" disabled={busy || (!sessionConnection && (!config || !captchaToken))}>
        {busy ? "Signing in…" : sessionConnection ? "Use local worker →" : "Connect local worker →"}
      </button>
      <p className="worker-connect__note">Analysis runs on your local worker. Sign in again after reloading this page.</p>
    </form>
  );
}
