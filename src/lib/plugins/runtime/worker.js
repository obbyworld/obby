// @ts-check
/**
 * @import { PluginApi, PluginEvents, PluginSetup } from "../../../../packages/plugin-sdk"
 * @import { CallName, CallResult, HostMessage } from "../protocol"
 */

// The host watches only the port and counts only its own storage, so a plugin
// gets no other way to start threads, post messages or fill the disk.
const REMOVED_GLOBALS = [
  "BroadcastChannel",
  "SharedWorker",
  "Worker",
  "caches",
  "indexedDB",
  "postMessage",
];

/** @param {string} name */
function removeGlobal(name) {
  for (
    let owner = globalThis;
    owner !== null;
    owner = Object.getPrototypeOf(owner)
  )
    Reflect.deleteProperty(owner, name);
  Object.defineProperty(globalThis, name, { value: undefined });
}

/** @param {{ codeUrl: string, maxCallLength: number, port: MessagePort }} start */
function startPlugin({ codeUrl, maxCallLength, port }) {
  REMOVED_GLOBALS.forEach(removeGlobal);

  /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
  const pending = new Map();
  /** @type {Map<string, Set<(payload: any) => unknown>>} */
  const listeners = new Map();
  /** @type {Map<number, (payload: any) => unknown>} */
  const runnables = new Map();
  /** @type {Map<string, number[]>} */
  const runnablesBySurface = new Map();
  let nextId = 1;

  /** @param {object} message */
  const send = (message) => port.postMessage(JSON.stringify(message));

  /**
   * @template {CallName} N
   * @param {N} method
   * @param {unknown[]} args
   * @returns {Promise<CallResult<N>>}
   */
  const call = (method, ...args) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const message = JSON.stringify({ type: "call", id, method, args });
      if (message.length > maxCallLength)
        throw new Error(`Send at most ${maxCallLength} characters in one call`);
      pending.set(id, { resolve, reject });
      port.postMessage(message);
    });

  /**
   * @template {CallName} N
   * @param {string} surface
   * @param {N} method
   * @param {unknown[]} args
   */
  const replaceSurface = async (surface, method, ...args) => {
    /** @type {number[]} */
    const ids = [];
    const wire = JSON.parse(
      JSON.stringify(args, (_key, value) => {
        if (typeof value !== "function") return value;
        const id = nextId++;
        runnables.set(id, value);
        ids.push(id);
        return id;
      }),
    );
    /** @param {number[]} unused */
    const forget = (unused) => unused.forEach((id) => runnables.delete(id));
    try {
      const result = await call(method, ...wire);
      forget(runnablesBySurface.get(surface) ?? []);
      runnablesBySurface.set(surface, ids);
      return result;
    } catch (error) {
      // The host still shows what it accepted before, so those functions stay.
      forget(ids);
      throw error;
    }
  };

  /** @type {PluginApi} */
  const obby = {
    on(event, listener) {
      const registered = listeners.get(event) ?? new Set();
      listeners.set(event, registered.add(listener));
      return () => registered.delete(listener);
    },
    irc: {
      servers: () => call("irc.servers"),
      channels: (...args) => call("irc.channels", ...args),
      members: (...args) => call("irc.members", ...args),
      isupport: (...args) => call("irc.isupport", ...args),
      say: (...args) => call("irc.say", ...args),
      action: (...args) => call("irc.action", ...args),
      notice: (...args) => call("irc.notice", ...args),
      join: (...args) => call("irc.join", ...args),
      part: (...args) => call("irc.part", ...args),
      warn: (...args) => call("irc.warn", ...args),
      kick: (...args) => call("irc.kick", ...args),
      ban: (...args) => call("irc.ban", ...args),
      unban: (...args) => call("irc.unban", ...args),
      mode: (...args) => call("irc.mode", ...args),
    },
    storage: {
      get: async (key) => /** @type {any} */ (await call("storage.get", key)),
      set: (...args) => call("storage.set", ...args),
      delete: (...args) => call("storage.delete", ...args),
      list: (...args) => call("storage.list", ...args),
    },
    settings: { get: () => call("settings.get") },
    menus: {
      set: (point, items) =>
        replaceSurface(`menu:${point}`, "menus.set", point, items),
    },
    commands: {
      set: (commands) => replaceSurface("commands", "commands.set", commands),
    },
    page: {
      set: (sections) => replaceSurface("page", "page.set", sections),
    },
    lines: { show: (...args) => call("lines.show", ...args) },
  };

  /** @param {unknown} error */
  const describe = (error) => String(error).slice(0, 500);
  /** @param {unknown} error */
  const report = (error) => send({ type: "error", message: describe(error) });
  /** @param {unknown} error */
  const fail = (error) => send({ type: "failed", message: describe(error) });
  addEventListener("error", (event) => report(event.message));
  addEventListener("unhandledrejection", (event) => report(event.reason));

  port.onmessage = ({ data }) => {
    /** @type {HostMessage} */
    const message = JSON.parse(data);
    switch (message.type) {
      case "ping":
        send({ type: "pong" });
        break;
      case "result": {
        const waiting = pending.get(message.id);
        pending.delete(message.id);
        if (message.error === undefined) waiting?.resolve(message.value);
        else waiting?.reject(new Error(message.error));
        break;
      }
      case "run":
        void runnables.get(message.id)?.(message.payload);
        break;
      case "event":
        for (const listener of listeners.get(message.name) ?? [])
          // Each listener runs on its own, so one that throws leaves the others running.
          queueMicrotask(() => void listener(message.payload));
    }
  };

  let isDefined = false;
  Object.defineProperty(globalThis, "obbyDefinePlugin", {
    /** @param {PluginSetup} setup */
    value: async (setup) => {
      isDefined = true;
      try {
        await setup(obby);
      } catch (error) {
        fail(error);
      }
    },
  });

  try {
    // @ts-expect-error We compile against the DOM types, which have no worker globals.
    importScripts(codeUrl);
    if (!isDefined) send({ type: "no-setup" });
  } catch (error) {
    fail(error);
  }
}

addEventListener("message", ({ data, ports }) =>
  startPlugin({ ...data, port: ports[0] }),
  { once: true },
);
