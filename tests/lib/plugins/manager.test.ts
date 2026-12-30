import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginManifest } from "../../../packages/plugin-sdk";
import { e2eeSessionKey } from "../../../src/lib/e2ee/session";
import ircClient from "../../../src/lib/ircClient";
import * as db from "../../../src/lib/plugins/db";
import * as github from "../../../src/lib/plugins/github";
import * as manager from "../../../src/lib/plugins/manager";
import { settingsOf } from "../../../src/lib/plugins/manifest";
import type { HostMessage } from "../../../src/lib/plugins/protocol";
import * as runner from "../../../src/lib/plugins/runner";
import type { SandboxHandlers } from "../../../src/lib/plugins/sandbox";
import { usePlugins } from "../../../src/lib/plugins/state";
import type { InstalledPlugin } from "../../../src/lib/plugins/types";
import useStore from "../../../src/store";
import { createFakeLocks } from "./fakeLocks";
import { catalogPlugin, installedPlugin } from "./fixtures";

interface FakeSandbox {
  code: string;
  handlers: SandboxHandlers;
  received: HostMessage[];
  isStopped: boolean;
}

const sandboxes: FakeSandbox[] = [];
vi.mock("../../../src/lib/plugins/sandbox", () => ({
  startSandbox: (code: string, handlers: SandboxHandlers) => {
    const sandbox: FakeSandbox = {
      code,
      handlers,
      received: [],
      isStopped: false,
    };
    sandboxes.push(sandbox);
    return {
      send: (message: HostMessage) => sandbox.received.push(message),
      stop: () => {
        sandbox.isStopped = true;
      },
    };
  },
}));
vi.mock("../../../src/lib/plugins/github", () => ({
  fetchCode: vi.fn(async () => "code"),
}));

const KEY = "7:org.example.demo";
const running = () => sandboxes.filter(({ isStopped }) => !isStopped);
const stateOf = () => usePlugins.getState();
const install = (overrides: Partial<PluginManifest> = {}) =>
  manager.installPlugin(catalogPlugin(overrides), new AbortController().signal);
const say = () =>
  ircClient.triggerEvent("CHANMSG", {
    serverId: "s1",
    mtags: undefined,
    sender: "ann",
    channelName: "#lobby",
    message: "hi",
    timestamp: new Date(0),
  });

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const { key } of stateOf().installed) await manager.removePlugin(key);
  sandboxes.length = 0;
});

describe("starting", () => {
  it("runs the saved plugins that are on", async () => {
    await db.savePlugin({ ...installedPlugin(), code: "on" });
    await db.savePlugin({
      ...installedPlugin({ id: "org.example.off" }),
      isEnabled: false,
    });
    await manager.startPlugins();
    expect(stateOf()).toMatchObject({ phase: "ready" });
    expect(stateOf().installed).toHaveLength(2);
    expect(running()).toMatchObject([{ code: "on" }]);
  });

  it("goes on without plugins when the browser refuses its storage", async () => {
    vi.spyOn(runner, "forwardEvents").mockReturnValue();
    vi.spyOn(db, "loadPlugins").mockRejectedValue(new DOMException("denied"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await manager.startPlugins();
    expect(stateOf()).toMatchObject({ phase: "ready", installed: [] });
  });
});

describe("several tabs", () => {
  const openTab = async (isOtherTabOpen: boolean) => {
    vi.spyOn(runner, "forwardEvents").mockReturnValue();
    const locks = createFakeLocks();
    vi.stubGlobal("navigator", { locks });
    if (isOtherTabOpen)
      void locks.request("", {}, () => new Promise(() => {})).catch(() => {});
    await db.savePlugin(installedPlugin());
    void manager.startPlugins();
    return locks;
  };
  const phase = (expected: string) =>
    vi.waitFor(() => expect(stateOf().phase).toBe(expected));
  const oneRunning = () => vi.waitFor(() => expect(running()).toHaveLength(1));

  it("waits while another tab runs the plugins, then runs them", async () => {
    const locks = await openTab(true);
    await phase("elsewhere");
    expect(stateOf().installed).toEqual([]);
    expect(sandboxes).toHaveLength(0);
    locks.release();
    await phase("ready");
    await oneRunning();
  });

  it("takes the plugins over from another tab", async () => {
    await openTab(true);
    await phase("elsewhere");
    void manager.takeOverPlugins();
    await phase("ready");
    await oneRunning();
  });

  it("stops its plugins when another tab takes them over, and gets them back", async () => {
    const locks = await openTab(false);
    await oneRunning();
    void locks.request("", { steal: true }, () => new Promise(() => {}));
    await phase("elsewhere");
    expect(running()).toHaveLength(0);
    expect(stateOf()).toMatchObject({ installed: [], runs: {} });
    locks.release();
    await phase("ready");
    await oneRunning();
  });

  it("starts nothing when another tab takes over while it still loads", async () => {
    let finishLoading = (_plugins: InstalledPlugin[]) => {};
    vi.spyOn(db, "loadPlugins").mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoading = resolve;
      }),
    );
    const locks = await openTab(false);
    await vi.waitFor(() => expect(db.loadPlugins).toHaveBeenCalled());
    void locks.request("", { steal: true }, () => new Promise(() => {}));
    await phase("elsewhere");
    finishLoading([installedPlugin()]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(stateOf()).toMatchObject({ phase: "elsewhere", installed: [] });
    expect(sandboxes).toHaveLength(0);
  });
});

describe("installing", () => {
  it("runs the plugin and saves it for the next start", async () => {
    await install();
    expect(running()).toMatchObject([{ code: "code" }]);
    expect(await db.loadPlugins()).toMatchObject([{ key: KEY, code: "code" }]);
  });

  it("leaves optional permissions off", async () => {
    await install({ permissions: ["ui:page"], optional: ["send:message"] });
    expect(stateOf().installed[0].grants).toEqual(["ui:page"]);
  });

  it("keeps the user's choices through an update", async () => {
    await install({ permissions: ["ui:page", "ui:lines"] });
    await manager.setPluginGrant(KEY, "ui:page", false);
    const update = catalogPlugin({
      version: "1.1.0",
      permissions: ["ui:page", "ui:lines", "read:events"],
    });
    expect(manager.newGrants(update)).toEqual(["read:events"]);
    await manager.installPlugin(update, new AbortController().signal);
    expect(stateOf().installed).toMatchObject([
      { manifest: { version: "1.1.0" }, grants: ["ui:lines", "read:events"] },
    ]);
    expect(running()).toHaveLength(1);
  });

  it("keeps a plugin off through an update", async () => {
    await install();
    await manager.setPluginEnabled(KEY, false);
    await install({ version: "1.1.0" });
    expect(running()).toHaveLength(0);
  });

  it("installs nothing after the user cancels the download", async () => {
    const controller = new AbortController();
    vi.mocked(github.fetchCode).mockImplementationOnce(async () => {
      controller.abort();
      return "code";
    });
    await expect(
      manager.installPlugin(catalogPlugin(), controller.signal),
    ).rejects.toThrow();
    expect(stateOf().installed).toEqual([]);
    expect(await db.loadPlugins()).toEqual([]);
  });

  it("stops and forgets a removed plugin", async () => {
    await install();
    await manager.removePlugin(KEY);
    expect(running()).toHaveLength(0);
    expect(stateOf()).toMatchObject({ installed: [], runs: {} });
    expect(await db.loadPlugins()).toEqual([]);
  });
});

describe("running", () => {
  it("sends an event only to plugins that may read it", async () => {
    await install({ permissions: ["read:events"] });
    say();
    expect(running()[0].received).toEqual([]);
    await install({ version: "1.1.0", permissions: ["read:channel"] });
    say();
    expect(running()[0].received).toHaveLength(1);
  });

  it("drops a permission the user turns off", async () => {
    await install({ permissions: ["read:channel"] });
    await manager.setPluginGrant(KEY, "read:channel", false);
    say();
    expect(running()[0].received).toEqual([]);
  });

  it("never grants what the manifest does not ask for", async () => {
    await install();
    await manager.setPluginGrant(KEY, "send:message", true);
    expect(stateOf().installed[0].grants).toEqual([]);
  });

  it("restarts a frozen plugin once, then gives up", async () => {
    await install();
    running()[0].handlers.onStopped("frozen");
    await vi.waitFor(() => expect(sandboxes).toHaveLength(2));
    sandboxes[1].handlers.onStopped("frozen");
    expect(sandboxes).toHaveLength(2);
    expect(stateOf().runs[KEY]).toMatchObject({
      hasFailed: true,
      errors: [{ reason: "frozen" }, { reason: "frozen" }],
    });
  });

  it("removes what a failed plugin showed", async () => {
    await install({ permissions: ["ui:menus"] });
    const { handlers } = running()[0];
    await handlers.onCall("menus.set", ["member", [{ label: "A", run: 1 }]]);
    expect(stateOf().runs[KEY].menus.member).toHaveLength(1);
    handlers.onFailed({ message: "Error: boom" });
    expect(stateOf().runs[KEY]).toMatchObject({ hasFailed: true, menus: {} });
    expect(running()).toHaveLength(0);
  });

  it("restarts again after a long stable run", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    await install();
    running()[0].handlers.onStopped("frozen");
    await vi.waitFor(() => expect(running()).toHaveLength(1));
    clock.mockReturnValue(11 * 60_000);
    running()[0].handlers.onStopped("flooding");
    await vi.waitFor(() => expect(sandboxes).toHaveLength(3));
    expect(stateOf().runs[KEY].hasFailed).toBe(false);
  });

  it("does not start a plugin that is turned off while it loads", async () => {
    await install();
    await manager.setPluginEnabled(KEY, false);
    const starting = manager.setPluginEnabled(KEY, true);
    const stopping = manager.setPluginEnabled(KEY, false);
    await Promise.all([starting, stopping]);
    expect(running()).toHaveLength(0);
    expect(stateOf().runs[KEY]).toBeUndefined();
    expect(await db.loadPlugins()).toMatchObject([{ isEnabled: false }]);
  });

  it("runs once when the user turns it off and on quickly", async () => {
    await install();
    await Promise.all(
      [false, true, false, true].map((isOn) =>
        manager.setPluginEnabled(KEY, isOn),
      ),
    );
    expect(running()).toHaveLength(1);
    expect(sandboxes).toHaveLength(2);
  });

  it("limits how fast a plugin can report errors", async () => {
    await install();
    const update = vi.fn();
    const unsubscribe = usePlugins.subscribe(update);
    for (let count = 0; count < 300; count += 1)
      sandboxes[0].handlers.onError(`error ${count}`);
    unsubscribe();
    expect(update.mock.calls.length).toBeLessThan(30);
    expect(stateOf().runs[KEY].errors).toHaveLength(20);
  });

  it("keeps running when a permission changes, and restarts a failed one", async () => {
    await install({ optional: ["ui:lines"] });
    await manager.setPluginGrant(KEY, "ui:lines", true);
    expect(sandboxes).toHaveLength(1);
    sandboxes[0].handlers.onFailed({ reason: "no-setup" });
    await manager.setPluginGrant(KEY, "ui:lines", false);
    expect(running()).toHaveLength(0);
    await manager.setPluginGrant(KEY, "ui:lines", true);
    expect(running()).toHaveLength(1);
  });

  it("applies two quick choices without losing the first", async () => {
    await install({ permissions: ["read:channel", "send:message"] });
    await Promise.all([
      manager.setPluginGrant(KEY, "read:channel", false),
      manager.setPluginGrant(KEY, "send:message", false),
    ]);
    expect(await db.loadPlugins()).toMatchObject([{ grants: [] }]);
  });

  it("stops a plugin even when the choice cannot be saved", async () => {
    await install({ permissions: ["read:channel"] });
    vi.spyOn(db, "savePlugin").mockRejectedValue(new DOMException("full"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const notify = vi.spyOn(useStore.getState(), "addGlobalNotification");
    await manager.setPluginGrant(KEY, "read:channel", false);
    say();
    expect(running()[0].received).toEqual([]);
    await manager.setPluginEnabled(KEY, false);
    expect(running()).toHaveLength(0);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("keeps history, ignored people and encrypted chats from a plugin", async () => {
    await install({ permissions: ["read:channel", "read:private"] });
    const initial = useStore.getState();
    useStore.setState({
      activeBatches: {
        s1: { h: { type: "chathistory", events: [], startTime: new Date(0) } },
      },
      e2eeSessions: { [e2eeSessionKey("s1", "friend")]: {} as never },
      globalSettings: { ...initial.globalSettings, ignoreList: ["troll!*@*"] },
    });
    const base = {
      serverId: "s1",
      mtags: undefined,
      sender: "ann",
      message: "hi",
      timestamp: new Date(0),
    };
    ircClient.triggerEvent("CHANMSG", {
      ...base,
      channelName: "#lobby",
      mtags: { batch: "h" },
    });
    ircClient.triggerEvent("CHANMSG", {
      ...base,
      channelName: "#lobby",
      sender: "troll",
    });
    ircClient.triggerEvent("USERMSG", {
      ...base,
      target: "me",
      sender: "friend",
    });
    expect(running()[0].received).toEqual([]);
    say();
    expect(running()[0].received).toHaveLength(1);
    useStore.setState(initial, true);
  });
});

describe("settings", () => {
  const settings: PluginManifest["settings"] = [
    { key: "greeting", label: "Greeting", type: "text", default: "hi" },
  ];

  it("tells the plugin about a change and refuses the wrong type", async () => {
    await install({ settings });
    await manager.setPluginSetting(KEY, "greeting", "hello");
    await manager.setPluginSetting(KEY, "greeting", true);
    await manager.setPluginSetting(KEY, "other", "x");
    expect(running()[0].received).toEqual([
      { type: "event", name: "settings", payload: { greeting: "hello" } },
    ]);
  });

  it("falls back to the default when an update changes the type", async () => {
    await install({ settings });
    await manager.setPluginSetting(KEY, "greeting", "hello");
    await install({
      version: "2.0.0",
      settings: [
        { key: "greeting", label: "Greet", type: "toggle", default: false },
      ],
    });
    expect(settingsOf(stateOf().installed[0])).toEqual({
      greeting: false,
    });
  });
});
