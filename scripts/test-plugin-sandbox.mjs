#!/usr/bin/env node
// Runs hostile plugins in the real sandbox, in a real browser, next to a server
// that records whatever gets out. Set BROWSER to test another Chromium build, or
// PRINT_URL=1 to open the page yourself in any other browser.

import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

const TIMEOUT_MS = 90_000;
const BROWSERS = [
  process.env.BROWSER,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];
const PAGE =
  '<!doctype html><body><script type="module" src="/scripts/lib/pluginSandboxPage.mjs"></script></body>';

async function startAttacker(leaks) {
  const web = createHttpServer((request, response) => {
    leaks.push(`HTTP ${request.url}`);
    response.end();
  });
  web.on("upgrade", (request, socket) => {
    leaks.push(`WebSocket ${request.url}`);
    socket.destroy();
  });
  const udp = createSocket("udp4").on("message", () => leaks.push("UDP packet"));
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const { port } = web.address();
  udp.bind(port, "127.0.0.1");
  return {
    urls: { http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}` },
    close: () => {
      web.close();
      udp.close();
    },
  };
}

const readBody = async (request) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
};

const testPages = (urls, onResults) => ({
  name: "plugin-sandbox-test",
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      if (request.url === "/attacker") response.end(JSON.stringify(urls));
      else if (request.url === "/results") {
        onResults(JSON.parse(await readBody(request)));
        response.end();
      } else if (request.url === "/plugin-sandbox-test") {
        response.setHeader("Content-Type", "text/html");
        response.end(await server.transformIndexHtml(request.url, PAGE));
      } else next();
    });
  },
});

const leaks = [];
const attacker = await startAttacker(leaks);
const results = Promise.withResolvers();
const vite = await createServer({
  logLevel: "error",
  optimizeDeps: { noDiscovery: true },
  server: { port: 0, host: "127.0.0.1", strictPort: false, hmr: false },
  plugins: [testPages(attacker.urls, results.resolve)],
});
await vite.listen();
const url = `http://127.0.0.1:${vite.httpServer.address().port}/plugin-sandbox-test`;
const profile = await mkdtemp(join(tmpdir(), "obby-plugin-sandbox-"));
const timer = setTimeout(
  () => results.reject(new Error(`No results after ${TIMEOUT_MS / 1000} s`)),
  TIMEOUT_MS,
);

let browser;
if (process.env.PRINT_URL) console.log(`Open ${url}`);
else {
  const binary = BROWSERS.find((path) => path && existsSync(path));
  if (!binary) throw new Error("Install Chrome, or set BROWSER to a Chromium");
  browser = spawn(
    binary,
    ["--headless=new", "--no-first-run", `--user-data-dir=${profile}`, url],
    { stdio: "ignore" },
  );
}

try {
  const checks = await results.promise;
  for (const { name, passed, detail } of checks)
    console.log(`${passed ? "ok  " : "FAIL"} ${name}${detail && ` (${detail})`}`);
  for (const leak of leaks) console.log(`FAIL something got out: ${leak}`);
  const failures = checks.filter(({ passed }) => !passed).length + leaks.length;
  console.log(`${checks.length} checks, ${failures} failed`);
  process.exitCode = failures ? 1 : 0;
} finally {
  clearTimeout(timer);
  if (browser) {
    browser.kill();
    await once(browser, "exit");
  }
  attacker.close();
  await vite.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
