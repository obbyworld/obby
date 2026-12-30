import type { Grant, PluginManifest } from "../../../packages/plugin-sdk";
import type { CallScope } from "../../../src/lib/plugins/calls";
import type {
  CatalogPlugin,
  InstalledPlugin,
  PluginRun,
} from "../../../src/lib/plugins/types";
import type { Channel, Server, User } from "../../../src/types";

export const manifestOf = (
  overrides: Partial<PluginManifest> = {},
): PluginManifest => ({
  id: "org.example.demo",
  name: "Demo",
  description: "Shows a demo",
  author: "Example",
  version: "1.0.0",
  sdk: 1,
  main: "dist/plugin.js",
  permissions: [],
  optional: [],
  settings: [],
  ...overrides,
});

export const catalogPlugin = (
  overrides: Partial<PluginManifest> = {},
): CatalogPlugin => {
  const manifest = manifestOf(overrides);
  return {
    key: `7:${manifest.id}`,
    source: {
      repoId: 7,
      repo: "example/plugins",
      folder: "plugins/demo",
      commit: "a".repeat(40),
    },
    manifest,
  };
};

export const installedPlugin = (
  overrides: Partial<PluginManifest> = {},
): InstalledPlugin => {
  const plugin = catalogPlugin(overrides);
  return {
    ...plugin,
    code: "",
    grants: plugin.manifest.permissions,
    isEnabled: true,
    settings: {},
  };
};

export const pluginRun = (overrides: Partial<PluginRun> = {}): PluginRun => ({
  hasFailed: false,
  errors: [],
  sent: [],
  menus: {},
  commands: [],
  page: [],
  ...overrides,
});

export const user = (username: string, extra: Partial<User> = {}): User => ({
  id: username,
  username,
  isOnline: true,
  ...extra,
});

export const channel = (name: string, users: User[] = []): Channel => ({
  id: `id:${name}`,
  name,
  isPrivate: false,
  serverId: "s1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users,
});

export const server = (overrides: Partial<Server> = {}): Server => ({
  id: "s1",
  name: "Example",
  host: "irc.example.org",
  port: 6697,
  channels: [channel("#Lobby", [user("ann"), user("bob")])],
  privateChats: [],
  isConnected: true,
  isRegistered: true,
  users: [],
  ...overrides,
});

export function callScope(grants: Grant[] = []) {
  const run = pluginRun();
  const saved = new Map<unknown, unknown>();
  const log: string[] = [];
  const scope: CallScope = {
    name: "Demo",
    hasGrant: (grant) => grants.includes(grant),
    settings: () => ({ greeting: "hi" }),
    storage: {
      get: () => null,
      set: async (key, value) => void saved.set(key, value),
      delete: async (key) => void saved.delete(key),
      list: () => [],
    },
    sends: { take: () => true },
    lines: { take: () => true },
    surfaces: { take: () => true },
    updateRun: (update) => void Object.assign(run, update(run)),
    logSent: (text) => void log.push(text),
  };
  return { scope, run, log, saved };
}
