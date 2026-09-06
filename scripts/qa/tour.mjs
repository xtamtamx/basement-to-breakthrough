#!/usr/bin/env node
/**
 * tour.mjs — headless-Chrome QA tour for Settling Up.
 *
 * Drives the running dev server (or any URL) through the Chrome DevTools
 * Protocol using Node's built-in WebSocket — no puppeteer/playwright needed —
 * and saves phone-size screenshots (874×402 landscape @2x, the iPhone frame).
 *
 *   node scripts/qa/tour.mjs steps.json [outDir]
 *
 * steps.json = an array of steps, run in order:
 *   {"storage": {"key": "value"}}      localStorage seeded BEFORE the next goto
 *   {"goto": "http://localhost:5173"}  navigate (waits for load + settle)
 *   {"click": "text=New Game"}         click the visible element whose text matches
 *   {"click": "css=button[aria-label=More]"}
 *   {"click": [x, y]}                  CSS-pixel coordinates in the 874×402 frame
 *   {"key": "Escape"}                  a key press
 *   {"eval": "window.__gameStore.setState({reputation: 40})"}
 *   {"wait": 800}                      milliseconds
 *   {"shot": "05-shows"}               → <outDir>/05-shows.png
 *   {"text": "05-shows"}               → <outDir>/05-shows.txt (innerText, for legibility audits)
 *   {"settle": true}                   snap any in-flight opacity fades to 1 (framer stalls)
 *
 * Chrome: /Applications/Google Chrome.app (override with CHROME=...).
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [, , stepsPath, outDirArg] = process.argv;
if (!stepsPath) { console.error("usage: tour.mjs steps.json [outDir]"); process.exit(2); }
const steps = JSON.parse(readFileSync(stepsPath, "utf8"));
const outDir = outDirArg ?? join(process.cwd(), "qa-shots");
mkdirSync(outDir, { recursive: true });

const W = 874, H = 402, DSF = 2;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9300 + Math.floor(Math.random() * 500);
const profile = join(tmpdir(), `su-tour-${process.pid}`);
const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--mute-audio",
  "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars",
  `--window-size=${W},${H}`, `--force-device-scale-factor=${DSF}`,
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
  "about:blank",
], { stdio: "ignore" });
const cleanup = () => { try { chrome.kill("SIGKILL"); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(130); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForChrome() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error("Chrome did not expose a page target");
}

const wsUrl = await waitForChrome();
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 1; const pending = new Map();
const consoleErrors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.method === "Runtime.exceptionThrown") {
    const d = msg.params.exceptionDetails; const text = d.exception?.description ?? d.text;
    consoleErrors.push(text); console.error("[page exception]", text.split("\n")[0]);
  } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    consoleErrors.push(text); console.error("[console.error]", text.slice(0, 300));
  }
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? rej(new Error(`${msg.error.message} (${msg.error.data ?? ""})`)) : res(msg.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = nextId++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DSF, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: false });

let pendingStorage = {};
const findRect = async (target) => {
  // Returns the centre of the first VISIBLE element matching the target.
  const js = `(() => {
    const t = ${JSON.stringify(target)};
    const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity !== 0; };
    let el = null;
    if (t.startsWith('css=')) el = document.querySelector(t.slice(4));
    else {
      const want = (t.startsWith('text=') ? t.slice(5) : t).trim().toLowerCase();
      const cands = [...document.querySelectorAll('button,[role=button],a,[onclick],label,div,span,p,h1,h2,h3,li')]
        .filter(visible).filter((el) => (el.innerText ?? '').trim().toLowerCase() === want
          || ((el.getAttribute('aria-label') ?? '').trim().toLowerCase() === want));
      // prefer the smallest matching box (the actual control, not its container)
      cands.sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return ra.width * ra.height - rb.width * rb.height; });
      el = cands[0] ?? null;
      if (!el) { // fall back to a substring match
        const loose = [...document.querySelectorAll('button,[role=button],a')].filter(visible)
          .filter((el) => (el.innerText ?? '').trim().toLowerCase().includes(want) || (el.getAttribute('aria-label') ?? '').toLowerCase().includes(want));
        el = loose[0] ?? null;
      }
    }
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' }); // modal bodies scroll — bring it into the frame
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName, text: (el.innerText ?? '').slice(0, 40) };
  })()`;
  return evaluate(js);
};
const clickAt = async (x, y) => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(40);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
};

const log = (...a) => console.log("[tour]", ...a);
for (const step of steps) {
  if (step.storage) { pendingStorage = { ...pendingStorage, ...step.storage }; continue; }
  if (step.goto) {
    if (Object.keys(pendingStorage).length) {
      const src = Object.entries(pendingStorage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(typeof v === 'string' ? v : JSON.stringify(v))});`).join("");
      await send("Page.addScriptToEvaluateOnNewDocument", { source: src });
    }
    await send("Page.navigate", { url: step.goto });
    for (let i = 0; i < 100; i++) { await sleep(100); if (await evaluate("document.readyState === 'complete'")) break; }
    await sleep(step.settleMs ?? 1500);
    log("goto", step.goto);
    continue;
  }
  if (step.click) {
    let pt;
    if (Array.isArray(step.click)) pt = { x: step.click[0], y: step.click[1] };
    else {
      pt = await findRect(step.click);
      if (!pt) { log("MISSING click target:", step.click); if (!step.optional) process.exitCode = 1; continue; }
    }
    await clickAt(pt.x, pt.y);
    await sleep(step.waitAfter ?? 600);
    log("click", step.click, "→", pt.tag ?? "", JSON.stringify(pt.text ?? ""));
    continue;
  }
  if (step.key) { await send("Input.dispatchKeyEvent", { type: "keyDown", key: step.key }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: step.key }); await sleep(400); continue; }
  if (step.eval) { const v = await evaluate(step.eval); log("eval →", typeof v === 'string' ? v.slice(0, 200) : JSON.stringify(v)?.slice(0, 200)); continue; }
  if (step.wait) { await sleep(step.wait); continue; }
  if (step.settle) { await evaluate("document.querySelectorAll('*').forEach(el => { const o = getComputedStyle(el).opacity; if (+o > 0 && +o < 1) el.style.opacity = '1'; })"); continue; }
  if (step.shot) {
    const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(outDir, `${step.shot}.png`), Buffer.from(r.data, "base64"));
    log("shot", `${step.shot}.png`);
    continue;
  }
  if (step.text) {
    const t = await evaluate("document.body.innerText");
    writeFileSync(join(outDir, `${step.text}.txt`), t);
    log("text", `${step.text}.txt`, `${t.length} chars`);
    continue;
  }
  log("unknown step", JSON.stringify(step));
}
writeFileSync(join(outDir, "console-errors.txt"), consoleErrors.join("\n---\n"));
log(`done — ${consoleErrors.length} page error(s) recorded in console-errors.txt`);
ws.close();
cleanup();
