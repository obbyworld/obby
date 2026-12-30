import { create } from "zustand";
import type { Grant } from "../../../packages/plugin-sdk";
import type { InstalledPlugin, PluginRun, Surfaces } from "./types";

export interface PluginState {
  /** One tab at a time runs the plugins, so they can be running elsewhere. */
  phase: "loading" | "elsewhere" | "ready";
  installed: InstalledPlugin[];
  runs: Record<string, PluginRun>;
}

export const usePlugins = create<PluginState>(() => ({
  phase: "loading",
  installed: [],
  runs: {},
}));

export const findInstalled = (key: string): InstalledPlugin | undefined =>
  usePlugins.getState().installed.find((plugin) => plugin.key === key);

export const hasGrant = (key: string, grant: Grant): boolean =>
  !!findInstalled(key)?.grants.includes(grant);

export function updateRun(
  key: string,
  update: (run: PluginRun) => Partial<PluginRun>,
): void {
  usePlugins.setState(({ runs }) => {
    const run = runs[key];
    return run ? { runs: { ...runs, [key]: { ...run, ...update(run) } } } : {};
  });
}

/** What a plugin shows, without the parts the user turned off. */
export function surfacesOf(
  { key, grants }: InstalledPlugin,
  runs: PluginState["runs"],
): Surfaces {
  const run = runs[key];
  return {
    menus: (grants.includes("ui:menus") && run?.menus) || {},
    commands: (grants.includes("ui:commands") && run?.commands) || [],
    page: (grants.includes("ui:page") && run?.page) || [],
  };
}
