// Desktop Chrome touch emulation; NOT Android hardware or iOS Safari validation.
// Usage: node scripts/mobile-browser.mjs <url> <waitMs> <outDir> <evalFile>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const url = process.argv[2] || 'http://127.0.0.1:5173/';
const waitMs = Number(process.argv[3] || 12000);
const outDir = process.argv[4] || path.join(os.tmpdir(), 'oc_rajkot_shots');
const evalFile = process.argv[5] || '';
fs.mkdirSync(outDir, { recursive: true });

const port = 9334;
const profile = path.join(os.tmpdir(), 'oc_rajkot_mobile_profile');
fs.rmSync(profile, { recursive: true, force: true });

const chrome = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--window-size=1600,900',
    '--force-device-scale-factor=1',
    '--ignore-gpu-blocklist',
    '--enable-gpu',
    '--use-angle=d3d11',
    '--enable-webgl',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error('Chrome CDP did not start');
}

const wsUrl = await getWsUrl();
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

let nextId = 1;
const pending = new Map();
const consoleLogs = [];
const pageErrors = [];
const failedRequests = [];

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args
      .map((a) => (a.type === 'string' ? a.value : a.value !== undefined ? JSON.stringify(a.value) : a.description || a.type))
      .join(' ');
    consoleLogs.push(`[${msg.params.type}] ${text}`);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    pageErrors.push(`${d.text} ${d.exception?.description || ''} @${d.url || ''}:${d.lineNumber}`);
  } else if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry;
    consoleLogs.push(`[log:${e.level}] ${e.text} ${e.url || ''}`);
  } else if (msg.method === 'Network.loadingFailed') {
    failedRequests.push(`${msg.params.errorText} ${msg.params.requestId}`);
  } else if (msg.method === 'Network.responseReceived') {
    const r = msg.params.response;
    if (r.status >= 400) failedRequests.push(`HTTP ${r.status} ${r.url}`);
  }
};

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression, awaitPromise = true) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (res.exceptionDetails) {
    throw new Error('Eval error: ' + JSON.stringify(res.exceptionDetails).slice(0, 1200));
  }
  return res.result?.value;
}

async function screenshot(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  const p = path.join(outDir, name);
  fs.writeFileSync(p, Buffer.from(res.data, 'base64'));
  return p;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 13; Mobile test) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', platform: 'Android' });
await send('Page.navigate', { url });

const t0 = Date.now();
// wait for game handle
let ready = false;
while (Date.now() - t0 < waitMs) {
  await sleep(500);
  try {
    const ok = await evaluate('Boolean(window.__RAJKOT_GAME__)', false);
    if (ok) { ready = true; break; }
  } catch {}
}
await sleep(3500);

const ctx = {
  send,
  evaluate,
  screenshot,
  sleep,
  outDir,
  ready,
  consoleLogs,
  pageErrors,
  failedRequests,
  log: (...a) => console.log(...a),
};

if (evalFile) {
  const code = fs.readFileSync(evalFile, 'utf8');
  const fn = new Function('ctx', `return (async () => { ${code} })();`);
  try {
    const result = await fn(ctx);
    if (result !== undefined) console.log('EVAL_RESULT:', typeof result === 'string' ? result : JSON.stringify(result, null, 2));
  } catch (e) {
    console.log('EVAL_FAILED:', e.message);
    process.exitCode = 1;
  }
} else {
  await screenshot('default.png');
  console.log('ready:', ready);
}

console.log('--- console (last 40) ---');
console.log(consoleLogs.slice(-40).join('\n'));
if (pageErrors.length) console.log('--- page errors ---\n' + pageErrors.join('\n'));
if (failedRequests.length) console.log('--- failed requests ---\n' + failedRequests.slice(0, 20).join('\n'));

try { ws.close(); } catch {}
chrome.kill();
process.exit(process.exitCode || 0);
