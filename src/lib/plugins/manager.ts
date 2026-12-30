import { t } from "@lingui/core/macro";
import type { Grant, SettingValue } from "../../../packages/plugin-sdk";
import useStore from "../../store";
import { isTauriMobile } from "../platformUtils";
import { deletePlugin, loadPlugins, savePlugin } from "./db";
import { fetchCode } from "./github";
import { grantable } from "./grants";
import { isSettingValue } from "./manifest";
import { forwardEvents, sendSettings, startPlugin, stopPlugin } from "./runner";
import { findInstalled, usePlugins } from "./state";
import type { CatalogPlugin, InstalledPlugin } from "./types";

const LOCK = "obby-plugins";

/** The phone stores forbid apps that download code. */
export const arePluginsSupported = (): boolean => !isTauriMobile();

async function loadSaved(): Promise<InstalledPlugin[]> {
  try {
    return await loadPlugins();
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.error("Could not read the saved plugins", error);
    return [];
  }
}

let turn = 0;

async function startSaved(): Promise<void> {
  turn += 1;
  const ownTurn = turn;
  const installed = await loadSaved();
  // Another tab can take the plugins over while we read ours.
  if (turn !== ownTurn) return;
  usePlugins.setState({ phase: "ready", installed });
  await Promise.all(
    installed.filter((p) => p.isEnabled).map((p) => startPlugin(p.key)),
  );
}

// Two tabs would both answer a message and overwrite each other's saved data,
// so the tab that holds this lock is the only one that runs plugins.
async function startWithLock(options: LockOptions): Promise<void> {
  try {
    await navigator.locks.request(LOCK, options, async (lock) => {
      if (!lock) return;
      await startSaved();
      await new Promise(() => {});
    });
  } catch (error) {
    const isTakenOver =
      error instanceof DOMException && error.name === "AbortError";
    if (!isTakenOver) throw error;
  }
  turn += 1;
  for (const { key } of usePlugins.getState().installed) stopPlugin(key);
  usePlugins.setState({ phase: "elsewhere", installed: [], runs: {} });
  await startWithLock({});
}

/** Starts the enabled plugins, now or once no other tab runs them. */
export async function startPlugins(): Promise<void> {
  forwardEvents();
  if (!("locks" in navigator)) {
    await startSaved();
    return;
  }
  await startWithLock({ ifAvailable: true });
}

/** Stops the plugins in the other tab and starts them in this one. */
export const takeOverPlugins = (): Promise<void> =>
  startWithLock({ steal: true });

async function persist(write: Promise<unknown>): Promise<void> {
  try {
    await write;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.error("Could not save a plugin", error);
    useStore.getState().addGlobalNotification({
      type: "fail",
      command: "PLUGINS",
      code: "NOT_SAVED",
      message: t`Check your free disk space and try again. Obby could not save this change to your plugins.`,
      serverId: "",
    });
  }
}

// A choice counts from the moment the user makes it, so we apply it before we save it.
async function change(
  key: string,
  changes: Partial<InstalledPlugin>,
): Promise<void> {
  const plugin = findInstalled(key);
  if (!plugin) return;
  const next = { ...plugin, ...changes };
  usePlugins.setState(({ installed }) => ({
    installed: installed.map((other) => (other === plugin ? next : other)),
  }));
  await persist(savePlugin(next));
}

/** The permissions the user has not decided on yet. */
export function newGrants(plugin: CatalogPlugin): Grant[] {
  const installed = findInstalled(plugin.key);
  const known = installed ? grantable(installed.manifest) : [];
  return plugin.manifest.permissions.filter((grant) => !known.includes(grant));
}

/** Installs a plugin, or updates it and keeps the user's choices. */
export async function installPlugin(
  plugin: CatalogPlugin,
  signal: AbortSignal,
): Promise<void> {
  const code = await fetchCode(plugin, signal);
  signal.throwIfAborted();
  const installed = findInstalled(plugin.key);
  const kept = installed?.grants ?? [];
  const added = newGrants(plugin);
  const next: InstalledPlugin = {
    ...plugin,
    code,
    grants: grantable(plugin.manifest).filter(
      (grant) => kept.includes(grant) || added.includes(grant),
    ),
    isEnabled: installed?.isEnabled ?? true,
    settings: installed?.settings ?? {},
  };
  await savePlugin(next);
  usePlugins.setState(({ installed: others }) => ({
    installed: installed
      ? others.map((other) => (other.key === next.key ? next : other))
      : [...others, next],
  }));
  if (next.isEnabled) await startPlugin(next.key);
}

export async function removePlugin(key: string): Promise<void> {
  stopPlugin(key);
  usePlugins.setState(({ installed }) => ({
    installed: installed.filter((plugin) => plugin.key !== key),
  }));
  await persist(deletePlugin(key));
}

export async function setPluginEnabled(
  key: string,
  isEnabled: boolean,
): Promise<void> {
  const saved = change(key, { isEnabled });
  if (isEnabled) await startPlugin(key);
  else stopPlugin(key);
  await saved;
}

export async function setPluginGrant(
  key: string,
  grant: Grant,
  isGranted: boolean,
): Promise<void> {
  const plugin = findInstalled(key);
  if (!plugin || !grantable(plugin.manifest).includes(grant)) return;
  const others = plugin.grants.filter((g) => g !== grant);
  const saved = change(key, {
    grants: isGranted ? [...others, grant] : others,
  });
  // A plugin that failed may have needed this permission to start.
  if (isGranted && usePlugins.getState().runs[key]?.hasFailed)
    await startPlugin(key);
  await saved;
}

export async function setPluginSetting(
  key: string,
  setting: string,
  value: SettingValue,
): Promise<void> {
  const plugin = findInstalled(key);
  const definition = plugin?.manifest.settings?.find((s) => s.key === setting);
  if (!plugin || !definition || !isSettingValue(definition, value)) return;
  const saved = change(key, {
    settings: { ...plugin.settings, [setting]: value },
  });
  sendSettings(key);
  await saved;
}
