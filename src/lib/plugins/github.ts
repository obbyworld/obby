import { InvalidManifestError, parseManifest } from "./manifest";
import type { CatalogPlugin, PluginSource } from "./types";

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const REPO =
  /^(?:(?:https:\/\/)?(?:www\.)?github\.com\/)?([\w-]{1,39})\/([\w.-]{1,100}?)(?:\.git)?\/?$/;
const FOLDER = /^[\w-]+(\/[\w-]+)*$/;
const COMMIT = /^[0-9a-f]{40}$/;
const MAX_PLUGINS_PER_REPO = 100;
const MAX_CODE_LENGTH = 2_000_000;
const MAX_JSON_LENGTH = 100_000;

export const OFFICIAL_REPO = "obbyworld/plugins";
const OFFICIAL_REPO_ID = 1_517_355_893;

export const isOfficial = ({ source }: CatalogPlugin): boolean =>
  source.repoId === OFFICIAL_REPO_ID;

export type RepoErrorCode =
  | "invalid-url"
  | "not-found"
  | "rate-limited"
  | "unavailable"
  | "invalid-json"
  | "invalid-index"
  | "invalid-manifest"
  | "newer-sdk"
  | "script-too-large";

export class RepoError extends Error {
  constructor(
    readonly code: RepoErrorCode,
    /** The file or manifest field at fault. */
    readonly detail = "",
  ) {
    super(`${code} ${detail}`.trim());
    this.name = "RepoError";
  }
}

async function getText(
  url: string,
  { accept, signal }: { accept?: string; signal?: AbortSignal } = {},
): Promise<string> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      headers: accept ? { Accept: accept } : undefined,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });
    text = await response.text();
  } catch (error) {
    if (error instanceof TypeError) throw new RepoError("unavailable");
    throw error;
  }
  if (response.ok) return text;
  if (response.status === 404) throw new RepoError("not-found");
  if (response.status === 403 || response.status === 429)
    throw new RepoError("rate-limited");
  throw new RepoError("unavailable");
}

async function getJson(url: string): Promise<unknown> {
  const text = await getText(url);
  if (text.length > MAX_JSON_LENGTH)
    throw new RepoError("invalid-json", url.split("/").at(-1));
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new RepoError("invalid-json", url.split("/").at(-1));
    throw error;
  }
}

async function getJsonIfPresent(url: string): Promise<unknown> {
  try {
    return await getJson(url);
  } catch (error) {
    if (error instanceof RepoError && error.code === "not-found") return null;
    throw error;
  }
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null
    ? Reflect.get(value, name)
    : undefined;
}

function foldersOf(index: unknown): string[] {
  const folders = field(index, "plugins");
  if (
    !Array.isArray(folders) ||
    folders.length > MAX_PLUGINS_PER_REPO ||
    !folders.every(
      (folder): folder is string =>
        typeof folder === "string" && FOLDER.test(folder),
    )
  )
    throw new RepoError("invalid-index");
  return folders;
}

const fileUrl = (
  { repo, commit, folder }: Omit<PluginSource, "repoId">,
  path: string,
) => [RAW, repo, commit, folder, path].filter(Boolean).join("/");

/** Every plugin in a GitHub repo, pinned to the newest commit of its default branch. */
export async function fetchPlugins(address: string): Promise<CatalogPlugin[]> {
  const [, owner, name] = REPO.exec(address.trim()) ?? [];
  if (!owner || !name || name === "." || name === "..")
    throw new RepoError("invalid-url");
  const info = await getJson(`${API}/repos/${owner}/${name}`);
  const repoId = field(info, "id");
  const repo = field(info, "full_name");
  if (typeof repoId !== "number" || typeof repo !== "string")
    throw new RepoError("unavailable");
  const commit = await getText(`${API}/repos/${owner}/${name}/commits/HEAD`, {
    accept: "application/vnd.github.sha",
  });
  if (!COMMIT.test(commit)) throw new RepoError("unavailable");

  const root = { repoId, repo, commit, folder: "" };
  const index = await getJsonIfPresent(fileUrl(root, "obby-plugins.json"));
  const folders = index === null ? [""] : foldersOf(index);
  const results = await Promise.allSettled(
    folders.map(async (folder) => {
      const source = { ...root, folder };
      const raw = await getJson(fileUrl(source, "obby-plugin.json"));
      try {
        const manifest = parseManifest(raw);
        return { key: `${repoId}:${manifest.id}`, source, manifest };
      } catch (error) {
        if (!(error instanceof InvalidManifestError)) throw error;
        throw error.field === "sdk"
          ? new RepoError("newer-sdk")
          : new RepoError("invalid-manifest", error.field);
      }
    }),
  );
  // One broken plugin, or one made for a newer Obby, leaves the others installable.
  const found = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed && found.length === 0) throw failed.reason;
  return found;
}

export async function fetchCode(
  { source, manifest }: CatalogPlugin,
  signal: AbortSignal,
): Promise<string> {
  const url = fileUrl(source, manifest.main);
  const code = await getText(url, { signal });
  if (code.length > MAX_CODE_LENGTH) throw new RepoError("script-too-large");
  return code;
}

export const treeUrl = ({ repo, commit, folder }: PluginSource): string =>
  `https://github.com/${repo}/tree/${commit}/${folder}`;

export const compareUrl = (
  { repo }: PluginSource,
  from: string,
  to: string,
): string => `https://github.com/${repo}/compare/${from}...${to}`;
