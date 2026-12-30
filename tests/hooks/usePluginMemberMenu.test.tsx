import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuItem } from "../../src/components/ui/Menu";
import { usePluginMemberMenu } from "../../src/hooks/usePluginMemberMenu";
import * as runner from "../../src/lib/plugins/runner";
import { usePlugins } from "../../src/lib/plugins/state";
import type { PluginRun } from "../../src/lib/plugins/types";
import { installedPlugin, pluginRun } from "../lib/plugins/fixtures";

const plugin = installedPlugin({ permissions: ["ui:menus"] });
const context = { serverId: "s1", channel: "#lobby", nick: "ann" };
const items: MenuItem[] = [
  { id: "message", label: "Send Message" },
  { id: "ban", label: "Ban User", divider: true, onClick: vi.fn() },
];

const menuWith = (menus: PluginRun["menus"], installed = plugin) => {
  usePlugins.setState({
    installed: [installed],
    runs: { [plugin.key]: pluginRun({ menus }) },
  });
  return renderHook(() => usePluginMemberMenu(items, context)).result.current;
};

beforeEach(() => vi.restoreAllMocks());

describe("usePluginMemberMenu", () => {
  it("returns the same items when no plugin adds one", () => {
    expect(menuWith({})).toEqual(items);
  });

  it("hides the items while the user has menus turned off", () => {
    const menus = { member: [{ label: "Seen as", run: 1 }] };
    expect(menuWith(menus, { ...plugin, grants: [] })).toEqual(items);
  });

  it("puts plugin items in a submenu after the built-in one", () => {
    const run = vi.spyOn(runner, "runPluginAction").mockReturnValue();
    const [, ban] = menuWith({
      "member.ban": [{ label: "For a day", run: 4 }],
    });
    expect(ban.onClick).toBeUndefined();
    expect(ban.submenu?.map(({ label }) => label)).toEqual([
      "Ban User",
      "For a day",
    ]);
    expect(ban.submenu?.[0].onClick).toBe(items[1].onClick);
    ban.submenu?.[1].onClick?.();
    expect(run).toHaveBeenCalledWith(plugin.key, 4, context);
  });

  it("puts general items at the end", () => {
    const menu = menuWith({ member: [{ label: "Seen as", run: 1 }] });
    expect(menu.map(({ label }) => label)).toEqual([
      "Send Message",
      "Ban User",
      "Seen as",
    ]);
  });
});
