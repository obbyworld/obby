import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchCode,
  fetchPlugins,
  RepoError,
} from "../../../src/lib/plugins/github";
import { catalogPlugin, manifestOf } from "./fixtures";

const COMMIT = "b".repeat(40);
const RAW = `https://raw.githubusercontent.com/example/plugins/${COMMIT}`;
const API = "https://api.github.com/repos/example/plugins";
let files: Record<string, unknown>;
let status: number;

beforeEach(() => {
  status = 200;
  files = {
    [API]: { id: 7, full_name: "example/plugins" },
    [`${API}/commits/HEAD`]: COMMIT,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (status !== 200) return new Response("", { status });
      if (!(url in files)) return new Response("", { status: 404 });
      const file = files[url];
      return new Response(
        typeof file === "string" ? file : JSON.stringify(file),
      );
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const codeOf = (address: string) =>
  fetchPlugins(address).then(
    () => null,
    (error: unknown) => (error instanceof RepoError ? error.message : error),
  );

describe("fetchPlugins", () => {
  it("reads every plugin of a catalog at one commit", async () => {
    files[`${RAW}/obby-plugins.json`] = { plugins: ["plugins/a", "plugins/b"] };
    files[`${RAW}/plugins/a/obby-plugin.json`] = manifestOf({ id: "org.a" });
    files[`${RAW}/plugins/b/obby-plugin.json`] = manifestOf({ id: "org.b" });

    const plugins = await fetchPlugins("https://github.com/example/plugins");
    expect(plugins.map(({ key }) => key)).toEqual(["7:org.a", "7:org.b"]);
    expect(plugins[0].source).toEqual({
      repoId: 7,
      repo: "example/plugins",
      folder: "plugins/a",
      commit: COMMIT,
    });
  });

  it("reads a repo that is one plugin", async () => {
    files[`${RAW}/obby-plugin.json`] = manifestOf();
    for (const address of [
      "example/plugins.git",
      "github.com/example/plugins",
      "www.github.com/example/plugins/",
    ])
      expect(await fetchPlugins(address)).toHaveLength(1);
  });

  it("keeps the other plugins when one is made for a newer app", async () => {
    files[`${RAW}/obby-plugins.json`] = { plugins: ["a", "b"] };
    files[`${RAW}/a/obby-plugin.json`] = { ...manifestOf(), sdk: 2 };
    files[`${RAW}/b/obby-plugin.json`] = manifestOf({ id: "org.b" });
    expect(await fetchPlugins("example/plugins")).toHaveLength(1);
  });

  it.each([
    "",
    "example",
    "https://gitlab.com/example/plugins",
    "https://github.com/example/plugins/tree/main",
    "example/..",
    "http://github.com/example/plugins",
    "https://github.com.example.org/a/b",
  ])("asks for another address than %j and requests nothing", async (url) => {
    expect(await codeOf(url)).toBe("invalid-url");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("names what went wrong", async () => {
    expect(await codeOf("example/plugins")).toBe("not-found");
    files[`${RAW}/obby-plugins.json`] = { plugins: ["../../other/repo"] };
    expect(await codeOf("example/plugins")).toBe("invalid-index");
    files[`${RAW}/obby-plugins.json`] = "{";
    expect(await codeOf("example/plugins")).toBe(
      "invalid-json obby-plugins.json",
    );
    files[`${RAW}/obby-plugins.json`] = { plugins: [], x: "x".repeat(1e5) };
    expect(await codeOf("example/plugins")).toBe(
      "invalid-json obby-plugins.json",
    );
    files[`${RAW}/obby-plugins.json`] = { plugins: ["a"] };
    files[`${RAW}/a/obby-plugin.json`] = { ...manifestOf(), version: "new" };
    expect(await codeOf("example/plugins")).toBe("invalid-manifest version");
    files[`${RAW}/a/obby-plugin.json`] = { ...manifestOf(), sdk: 2 };
    expect(await codeOf("example/plugins")).toBe("newer-sdk");
    status = 403;
    expect(await codeOf("example/plugins")).toBe("rate-limited");
    status = 500;
    expect(await codeOf("example/plugins")).toBe("unavailable");
    vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));
    expect(await codeOf("example/plugins")).toBe("unavailable");
  });
});

describe("fetchCode", () => {
  const plugin = catalogPlugin();
  const url = `https://raw.githubusercontent.com/example/plugins/${plugin.source.commit}/plugins/demo/dist/plugin.js`;
  const { signal } = new AbortController();

  it("reads the script at the commit the user saw", async () => {
    files[url] = "code";
    expect(await fetchCode(plugin, signal)).toBe("code");
  });

  it("names a download that breaks off", async () => {
    const response = new Response("half");
    vi.spyOn(response, "text").mockRejectedValue(new TypeError("aborted"));
    vi.mocked(fetch).mockResolvedValue(response);
    await expect(fetchCode(plugin, signal)).rejects.toThrow("unavailable");
  });

  it("refuses a script over the size limit", async () => {
    files[url] = "x".repeat(2_000_001);
    await expect(fetchCode(plugin, signal)).rejects.toThrow("script-too-large");
  });
});
