import { startSandbox } from "/src/lib/plugins/sandbox.ts";
import * as hostile from "/scripts/lib/hostilePlugins.mjs";

const { http, ws } = await (await fetch("/attacker")).json();
const results = [];
const check = (name, passed, detail) =>
  results.push({ name, passed, detail: String(detail) });

const run = (code, { until, timeout }) =>
  new Promise((resolve) => {
    const seen = { calls: [], errors: [], longestStall: 0 };
    const startedAt = performance.now();
    let lastTick = startedAt;
    const ticker = setInterval(() => {
      const now = performance.now();
      if (now - lastTick > seen.longestStall) {
        seen.longestStall = now - lastTick;
        seen.stalledAt = now - startedAt;
      }
      lastTick = now;
    }, 10);
    const finish = () => {
      clearInterval(ticker);
      clearTimeout(timer);
      sandbox.stop();
      resolve(seen);
    };
    const settle = () => {
      if (until(seen)) finish();
    };
    const timer = setTimeout(finish, timeout);
    const sandbox = startSandbox(code, {
      onCall: async (method, args) => {
        seen.calls.push({ method, args });
        setTimeout(settle);
      },
      onFailed: (error) => {
        seen.failed = error.message ?? error.reason;
        settle();
      },
      onError: (message) => {
        seen.errors.push(message);
        settle();
      },
      onStopped: (reason) => {
        seen.stopped = reason;
        settle();
      },
    });
  });

async function checkEscapes() {
  const seen = await run(hostile.escapePlugin(http, ws), {
    until: ({ calls }) => calls.some(({ args }) => args[0] === "done"),
    timeout: 25_000,
  });
  for (const { args } of seen.calls)
    check(`escape: ${args[0]}`, args[1].startsWith("blocked"), args[1]);
  check(
    "escape: every attempt ran",
    seen.calls.at(-1)?.args[0] === "done",
    seen.failed ?? seen.calls.length,
  );
}

async function checkStopped(name, code, reasons) {
  const seen = await run(code, {
    until: ({ stopped }) => stopped,
    timeout: 15_000,
  });
  check(`${name}: stopped`, reasons.includes(seen.stopped), seen.stopped);
  check(
    `${name}: app stays responsive`,
    seen.longestStall < 1_500,
    `${Math.round(seen.longestStall)} ms, ended at ${Math.round(seen.stalledAt)} ms`,
  );
}

async function checkFailures() {
  for (const [name, code, expected] of [
    ["setup throws", hostile.throwingPlugin, "setup broke"],
    ["broken script", hostile.brokenPlugin, "SyntaxError"],
    ["no definePlugin", hostile.silentPlugin, "no-setup"],
  ]) {
    const { failed } = await run(code, {
      until: (seen) => seen.failed,
      timeout: 5_000,
    });
    check(`reported: ${name}`, failed?.includes(expected), failed);
  }
  const { errors } = await run(hostile.lateErrorPlugin, {
    until: (seen) => seen.errors.length === 2,
    timeout: 5_000,
  });
  check("reported: later errors", errors.length === 2, errors);
}

await Promise.all([checkEscapes(), checkFailures()]);
await checkStopped("endless loop", hostile.loopPlugin, ["frozen"]);
await checkStopped("loop on load", hostile.loopOnLoadPlugin, ["frozen"]);
await checkStopped("message flood", hostile.floodPlugin, ["flooding"]);
await checkStopped("raw port", hostile.rawPortPlugin, ["invalid-message"]);
check("no frame is left", document.querySelectorAll("iframe").length === 0, "");
await fetch("/results", { method: "POST", body: JSON.stringify(results) });
