import { LIMITS } from "../../../packages/plugin-sdk";
import useStore from "../../store";
import { e2eeSessionKey } from "../e2ee/session";
import { isUserIgnored } from "../ignoreUtils";
import ircClient from "../ircClient";
import { type CallScope, performCall } from "./calls";
import { type EventContext, SOURCE_EVENTS, toPluginEvent } from "./events";
import { settingsOf } from "./manifest";
import { createRateLimit } from "./rateLimit";
import { type Sandbox, startSandbox } from "./sandbox";
import { findInstalled, hasGrant, updateRun, usePlugins } from "./state";
import { openStorage, type PluginStorage } from "./storage";
import type { PluginError, PluginRun } from "./types";

const MAX_ERRORS = 20;
const ERRORS_PER_SECOND = 1;
const MAX_SENT_LINES = 100;
const STABLE_AFTER_MS = 10 * 60_000;

const sandboxes = new Map<string, Sandbox>();
let nextSentId = 1;

const newRun = (previous?: PluginRun): PluginRun => ({
  hasFailed: false,
  errors: previous?.errors ?? [],
  sent: previous?.sent ?? [],
  menus: {},
  commands: [],
  page: [],
});

const addError = (key: string, error: PluginError) =>
  updateRun(key, ({ errors }) => ({
    errors: [error, ...errors].slice(0, MAX_ERRORS),
  }));

const logSent = (key: string, text: string) =>
  updateRun(key, ({ sent }) => ({
    sent: [{ id: nextSentId++, time: new Date(), text }, ...sent].slice(
      0,
      MAX_SENT_LINES,
    ),
  }));

function stopSandbox(key: string): void {
  sandboxes.get(key)?.stop();
  sandboxes.delete(key);
}

export function stopPlugin(key: string): void {
  stopSandbox(key);
  usePlugins.setState(({ runs: { [key]: _stopped, ...runs } }) => ({ runs }));
}

function fail(key: string, error: PluginError): void {
  stopSandbox(key);
  addError(key, error);
  updateRun(key, () => ({
    hasFailed: true,
    menus: {},
    commands: [],
    page: [],
  }));
}

async function openStorageOf(key: string): Promise<PluginStorage | null> {
  try {
    return await openStorage(key);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.error("Could not open the storage of a plugin", error);
    return null;
  }
}

export async function startPlugin(
  key: string,
  previous?: PluginRun,
): Promise<void> {
  stopSandbox(key);
  const run = newRun(previous);
  usePlugins.setState(({ runs }) => ({ runs: { ...runs, [key]: run } }));
  const storage = await openStorageOf(key);
  const plugin = findInstalled(key);
  const isStale = usePlugins.getState().runs[key] !== run;
  if (!plugin?.isEnabled || isStale) return;
  if (!storage) {
    fail(key, { reason: "no-storage" });
    return;
  }

  const scope: CallScope = {
    name: plugin.manifest.name,
    hasGrant: (grant) => hasGrant(key, grant),
    settings: () => settingsOf(findInstalled(key) ?? plugin),
    storage,
    sends: createRateLimit(LIMITS.sendBurst, LIMITS.sendsPerSecond),
    lines: createRateLimit(LIMITS.lineBurst, LIMITS.linesPerSecond),
    surfaces: createRateLimit(LIMITS.surfaceBurst, LIMITS.surfacesPerSecond),
    updateRun: (update) => updateRun(key, update),
    logSent: (text) => logSent(key, text),
  };
  const errors = createRateLimit(MAX_ERRORS, ERRORS_PER_SECOND);
  const startedAt = performance.now();
  sandboxes.set(
    key,
    startSandbox(plugin.code, {
      onCall: (method, args) => performCall(scope, method, args),
      onFailed: (error) => fail(key, error),
      onError: (message) => {
        if (errors.take()) addError(key, { message });
      },
      onStopped: (reason) => {
        const wasStable = performance.now() - startedAt > STABLE_AFTER_MS;
        if (previous && !wasStable) {
          fail(key, { reason });
          return;
        }
        addError(key, { reason });
        void startPlugin(key, usePlugins.getState().runs[key]);
      },
    }),
  );
}

const eventContext: EventContext = {
  ownNick: (serverId) => ircClient.getNick(serverId),
  chanModes: (serverId) =>
    useStore.getState().servers.find(({ id }) => id === serverId)?.chanmodes,
  batchType: (serverId, batch) =>
    useStore.getState().activeBatches[serverId]?.[batch]?.type,
  isIgnored: (nick) =>
    isUserIgnored(
      nick,
      undefined,
      undefined,
      useStore.getState().globalSettings.ignoreList,
    ),
  hasEncryptedChat: (serverId, nick) =>
    e2eeSessionKey(serverId, nick) in useStore.getState().e2eeSessions,
};

export function forwardEvents(): void {
  for (const name of SOURCE_EVENTS)
    ircClient.on(name, (event) => {
      if (sandboxes.size === 0) return;
      const translated = toPluginEvent(name, event, eventContext);
      if (!translated) return;
      const { grant, message } = translated;
      for (const [key, sandbox] of sandboxes)
        if (!grant || hasGrant(key, grant)) sandbox.send(message);
    });
}

export function sendSettings(key: string): void {
  const plugin = findInstalled(key);
  if (!plugin) return;
  sandboxes
    .get(key)
    ?.send({ type: "event", name: "settings", payload: settingsOf(plugin) });
}

/** Runs the function behind a menu item, command, button or form. */
export function runPluginAction(
  key: string,
  id: number,
  payload?: unknown,
): void {
  sandboxes.get(key)?.send({ type: "run", id, payload });
}
