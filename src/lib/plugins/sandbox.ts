import { LIMITS } from "../../../packages/plugin-sdk";
import { PluginCallError } from "./callError";
import {
  type HostMessage,
  type PluginMessage,
  parsePluginMessage,
} from "./protocol";
import { createRateLimit } from "./rateLimit";
import frameHtml from "./runtime/frame.html?raw";
import workerRuntime from "./runtime/worker.js?raw";
import type { PluginError } from "./types";

const PING_INTERVAL_MS = 2_000;
const MAX_MISSED_PINGS = 3;

export type StopReason = "frozen" | "flooding" | "invalid-message";

export interface SandboxHandlers {
  onCall: (method: string, args: unknown[]) => Promise<unknown>;
  /** The plugin could not start. */
  onFailed: (error: PluginError) => void;
  onError: (message: string) => void;
  /** We stopped the plugin because it misbehaved. */
  onStopped: (reason: StopReason) => void;
}

export interface Sandbox {
  send: (message: HostMessage) => void;
  stop: () => void;
}

// Plugin code runs in a Worker inside an opaque-origin iframe. The Worker has no
// navigation or WebRTC to carry data out, and a loop in it leaves our thread free.
export function startSandbox(code: string, handlers: SandboxHandlers): Sandbox {
  const { port1: port, port2: pluginPort } = new MessageChannel();
  const frame = document.createElement("iframe");
  let isStopped = false;
  let missedPings = 0;
  const received = createRateLimit(LIMITS.callBurst, LIMITS.callsPerSecond);

  const send = (message: HostMessage) => {
    if (!isStopped) port.postMessage(JSON.stringify(message));
  };

  const stop = () => {
    isStopped = true;
    clearInterval(pingTimer);
    port.close();
    frame.remove();
  };

  const stopBecause = (reason: StopReason) => {
    stop();
    handlers.onStopped(reason);
  };

  const answer = async (id: number, method: string, args: unknown[]) => {
    try {
      send({
        type: "result",
        id,
        value: (await handlers.onCall(method, args)) ?? null,
      });
    } catch (error) {
      const isRefusal = error instanceof PluginCallError;
      if (!isRefusal) console.error(`Plugin call ${method} failed`, error);
      send({
        type: "result",
        id,
        error: isRefusal ? error.message : "Obby could not do this",
      });
    }
  };

  const handle = (message: PluginMessage) => {
    switch (message.type) {
      case "pong":
        missedPings = 0;
        break;
      case "no-setup":
        handlers.onFailed({ reason: "no-setup" });
        break;
      case "failed":
        handlers.onFailed({ message: message.message });
        break;
      case "error":
        handlers.onError(message.message);
        break;
      case "call":
        void answer(message.id, message.method, message.args);
    }
  };

  const pingTimer = setInterval(() => {
    if (missedPings >= MAX_MISSED_PINGS) {
      stopBecause("frozen");
      return;
    }
    missedPings += 1;
    send({ type: "ping" });
  }, PING_INTERVAL_MS);

  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (isStopped) return;
    if (!received.take()) {
      stopBecause("flooding");
      return;
    }
    const message = parsePluginMessage(data);
    if (message) handle(message);
    else stopBecause("invalid-message");
  };

  frame.setAttribute("sandbox", "allow-scripts");
  frame.hidden = true;
  frame.srcdoc = frameHtml;
  frame.addEventListener(
    "load",
    () =>
      frame.contentWindow?.postMessage(
        { runtime: workerRuntime, code, maxCallLength: LIMITS.callLength },
        "*",
        [pluginPort],
      ),
    { once: true },
  );
  document.body.append(frame);
  return { send, stop };
}
