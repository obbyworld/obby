import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelList } from "../../src/components/layout/ChannelList";
import PluginsScreen from "../../src/components/ui/PluginsScreen";
import { ConfirmDialogHost } from "../../src/lib/modal/ConfirmDialog";
import * as platform from "../../src/lib/platformUtils";
import * as github from "../../src/lib/plugins/github";
import * as manager from "../../src/lib/plugins/manager";
import * as runner from "../../src/lib/plugins/runner";
import { usePlugins } from "../../src/lib/plugins/state";
import type {
  CatalogPlugin,
  InstalledPlugin,
} from "../../src/lib/plugins/types";
import useStore from "../../src/store";
import {
  catalogPlugin,
  installedPlugin,
  pluginRun,
} from "../lib/plugins/fixtures";

const show = (installed: InstalledPlugin[], run = pluginRun()) => {
  usePlugins.setState({
    phase: "ready",
    installed,
    runs: Object.fromEntries(installed.map(({ key }) => [key, run])),
  });
  render(<PluginsScreen />);
};

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

const offer = (...plugins: CatalogPlugin[]) =>
  vi.spyOn(github, "fetchPlugins").mockResolvedValue(plugins);

beforeEach(() => {
  vi.restoreAllMocks();
  offer();
});

describe("Plugins home entry", () => {
  beforeEach(() => {
    useStore.setState((state) => ({
      ui: { ...state.ui, selectedServerId: null, homeView: undefined },
    }));
  });

  it("opens the plugins page from the home sidebar and back to Discover", () => {
    render(<ChannelList />);
    click("Plugins");
    expect(useStore.getState().ui.homeView).toBe("plugins");
    click("Discover");
    expect(useStore.getState().ui.homeView).toBeUndefined();
  });

  it("is missing in the phone apps, whose stores forbid downloaded code", () => {
    vi.spyOn(platform, "isTauriMobile").mockReturnValue(true);
    render(<ChannelList />);
    expect(screen.queryByRole("button", { name: "Plugins" })).toBeNull();
  });
});

describe("installing", () => {
  it("shows what a catalog plugin can do before it installs it", async () => {
    const plugin = catalogPlugin({
      permissions: ["ui:page", "read:channel", "send:moderation"],
    });
    offer(plugin);
    const install = vi.spyOn(manager, "installPlugin").mockResolvedValue();
    show([]);

    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    const dialog = within(await screen.findByRole("dialog"));
    const [riskiest] = dialog.getAllByRole("listitem");
    expect(riskiest).toHaveTextContent(/Kick, ban/);
    expect(dialog.getByText(/send them on to other people/)).toBeVisible();
    expect(dialog.getByText(/Nobody reviewed this plugin/)).toBeVisible();
    expect(install).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: "Install" }));
    expect(install).toHaveBeenCalledWith(plugin, expect.any(AbortSignal));
  });

  it("keeps the dialog open and says why an install failed", async () => {
    offer(catalogPlugin());
    vi.spyOn(manager, "installPlugin").mockRejectedValue(
      new github.RepoError("unavailable"),
    );
    show([]);
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Install" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("GitHub");
  });

  it("offers a plugin from a GitHub address", async () => {
    show([]);
    const plugin = catalogPlugin({ name: "Mine" });
    offer(plugin);
    fireEvent.change(screen.getByLabelText("Add from a GitHub address"), {
      target: { value: "github.com/example/plugins" },
    });
    click("Add");
    expect(await screen.findByText("Install Mine?")).toBeVisible();
  });

  it("filters both lists", async () => {
    offer(catalogPlugin({ id: "a.b", name: "Dice" }));
    show([installedPlugin({ name: "Moderation" })]);
    await screen.findByText("Dice");
    fireEvent.change(screen.getByPlaceholderText("Search plugins..."), {
      target: { value: "moder" },
    });
    expect(screen.getByText("Moderation")).toBeVisible();
    expect(screen.queryByText("Dice")).toBeNull();
  });

  it("stops a download the user cancels", async () => {
    offer(catalogPlugin());
    const install = vi
      .spyOn(manager, "installPlugin")
      .mockReturnValue(new Promise(() => {}));
    show([]);
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Install" }));
    const [, signal] = install.mock.calls[0];
    expect(signal.aborted).toBe(false);
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(signal.aborted).toBe(true);
  });

  it("takes only updates from the repo of an installed plugin", async () => {
    const other = installedPlugin();
    const fetchPlugins = offer();
    fetchPlugins.mockImplementation(async (repo) =>
      repo === github.OFFICIAL_REPO
        ? [catalogPlugin({ id: "a.b", name: "Dice" })]
        : [other, catalogPlugin({ id: "c.d", name: "Stranger" })],
    );
    show([other]);
    await screen.findByText("Dice");
    await waitFor(() => expect(fetchPlugins).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Stranger")).toBeNull();
  });

  it("offers an update and links to its changes", async () => {
    const newer = catalogPlugin({ version: "1.1.0" });
    offer({ ...newer, source: { ...newer.source, commit: "c".repeat(40) } });
    show([installedPlugin()]);
    const link = await screen.findByRole("link", { name: "See changes" });
    expect(link).toHaveClass("external-link-security");
    expect(link.getAttribute("href")).toMatch(
      /^https:\/\/github\.com\/example\/plugins\/compare\/a{40}\.\.\.c{40}$/,
    );
  });
});

describe("another tab", () => {
  it("offers to run the plugins here", () => {
    const takeOver = vi.spyOn(manager, "takeOverPlugins").mockResolvedValue();
    usePlugins.setState({ phase: "elsewhere", installed: [], runs: {} });
    render(<PluginsScreen />);
    click("Run them in this tab");
    expect(takeOver).toHaveBeenCalled();
  });
});

describe("plugin page", () => {
  it("turns permissions on and off", () => {
    const grant = vi.spyOn(manager, "setPluginGrant").mockResolvedValue();
    const plugin = installedPlugin({
      permissions: ["ui:page"],
      optional: ["send:message"],
    });
    show([plugin]);
    click("Demo");
    const switches = screen.getAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "true",
    ]);
    fireEvent.click(switches[1]);
    expect(grant).toHaveBeenCalledWith(plugin.key, "send:message", true);
  });

  it("draws what the plugin sent as text and runs its form", () => {
    const run = vi.spyOn(runner, "runPluginAction");
    const plugin = installedPlugin({ permissions: ["ui:page"] });
    const fields = [{ name: "code", label: "Code", value: "old" }];
    show(
      [plugin],
      pluginRun({
        page: [
          {
            title: "Scripts",
            rows: [{ text: "<img src=x>" }],
            form: { fields, submitLabel: "Save", run: 9 },
          },
        ],
        errors: [{ reason: "frozen" }, { message: "Error: boom" }],
      }),
    );
    click("Demo");
    expect(screen.getByText("<img src=x>")).toBeVisible();
    expect(screen.getByText(/did not answer/)).toBeVisible();
    expect(screen.getByText("Error: boom")).toBeVisible();

    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "new" },
    });
    click("Save");
    expect(run).toHaveBeenCalledWith(plugin.key, 9, { code: "new" });
  });

  it("keeps what the user types until the plugin answers their submit", () => {
    const plugin = installedPlugin({ permissions: ["ui:page"] });
    const pageOf = (value: string, run: number, ...above: string[]) =>
      pluginRun({
        page: [
          ...above.map((title) => ({ title })),
          {
            title: "Scripts",
            form: {
              fields: [{ name: "code", label: "Code", value }],
              submitLabel: "Save",
              run,
            },
          },
        ],
      });
    const redraw = (...page: Parameters<typeof pageOf>) =>
      act(() =>
        usePlugins.setState({ runs: { [plugin.key]: pageOf(...page) } }),
      );
    show([plugin], pageOf("old", 1));
    click("Demo");
    const field = screen.getByLabelText("Code");
    fireEvent.change(field, { target: { value: "typed" } });
    redraw("other", 2, "Alerts");
    expect(screen.getByLabelText("Code")).toBe(field);
    expect(field).toHaveValue("typed");
    click("Save");
    redraw("", 3);
    expect(field).toHaveValue("");
    click("Save");
    fireEvent.change(field, { target: { value: "next" } });
    redraw("", 4);
    expect(field).toHaveValue("next");
  });

  it("saves a list only when it changed and fits", () => {
    const save = vi.spyOn(manager, "setPluginSetting").mockResolvedValue();
    const plugin = installedPlugin({
      settings: [{ key: "words", label: "Words", type: "list", default: [] }],
    });
    show([plugin]);
    click("Demo");
    const field = screen.getByRole("textbox", { name: "Words" });
    const type = (value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    };
    fireEvent.blur(field);
    type("x".repeat(301));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("300");
    type("one\n\n two ");
    expect(save).toHaveBeenCalledWith(plugin.key, "words", ["one", "two"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("removes a plugin once the user confirms", async () => {
    const remove = vi.spyOn(manager, "removePlugin").mockResolvedValue();
    const plugin = installedPlugin();
    show([plugin]);
    render(<ConfirmDialogHost />);
    click("Demo");
    click("Remove");
    const dialog = within(await screen.findByRole("dialog"));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(plugin.key));
  });
});
