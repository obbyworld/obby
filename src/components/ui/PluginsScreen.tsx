import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import { useEffect, useState } from "react";
import { FaSearch } from "react-icons/fa";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { Button } from "../../lib/modal/components";
import {
  compareUrl,
  fetchPlugins,
  isOfficial,
  OFFICIAL_REPO,
  RepoError,
} from "../../lib/plugins/github";
import { takeOverPlugins } from "../../lib/plugins/manager";
import { findInstalled, usePlugins } from "../../lib/plugins/state";
import type { CatalogPlugin, InstalledPlugin } from "../../lib/plugins/types";
import LoadingSpinner from "./LoadingSpinner";
import { describePluginError } from "./plugins/describePluginError";
import { PluginInstallSheet } from "./plugins/PluginInstallSheet";
import { PluginLink } from "./plugins/PluginLink";
import { PluginPage } from "./plugins/PluginPage";
import { PluginIcon, PluginOrigin } from "./plugins/PluginSummary";
import { TextInput } from "./TextInput";

// The ::after of the main button covers its card, so a click anywhere on the card reaches it.
const COVERS_CARD =
  "after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-discord-primary";

const CardButton: React.FC<{
  onClick: () => void;
  coversCard?: boolean;
  children: React.ReactNode;
}> = ({ onClick, coversCard, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`chip-action ${useIsTouchInput() ? "min-h-11" : ""} ${coversCard ? COVERS_CARD : ""}`}
  >
    {children}
  </button>
);

const PluginCard: React.FC<{
  plugin: CatalogPlugin;
  status?: React.ReactNode;
  onOpen?: () => void;
  children?: React.ReactNode;
}> = ({ plugin, status, onOpen, children }) => {
  const { name, description } = plugin.manifest;
  return (
    <li className="relative flex flex-col gap-2 bg-discord-dark-100 rounded-xl p-3.5 ring-1 ring-white/[0.04] transition-colors hover:bg-discord-dark-300 hover:ring-white/[0.08]">
      <span className="flex items-start gap-3">
        <PluginIcon plugin={plugin} />
        <span className="min-w-0 flex-1 flex flex-col gap-0.5">
          {onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className={`truncate text-left text-[15px] font-semibold ${COVERS_CARD}`}
            >
              {name}
            </button>
          ) : (
            <span className="truncate text-[15px] font-semibold">{name}</span>
          )}
          <span className="text-[13px] text-discord-text-muted line-clamp-2">
            {description}
          </span>
        </span>
      </span>
      <span className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <PluginOrigin plugin={plugin} />
        {status}
        <span className="flex items-center gap-2 ml-auto">{children}</span>
      </span>
    </li>
  );
};

const CardGrid: React.FC<{
  title: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, children }) => (
  <section className="px-4 pt-4 flex flex-col gap-2">
    <h2 className="section-label px-0">{title}</h2>
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
      {children}
    </ul>
  </section>
);

interface Catalog {
  plugins: CatalogPlugin[];
  error: RepoError | null;
  isLoading: boolean;
}

// We read the official repo for its catalog and the others for updates.
function useCatalog(): [Catalog, (plugins: CatalogPlugin[]) => void] {
  const [catalog, setCatalog] = useState<Catalog>({
    plugins: [],
    error: null,
    isLoading: true,
  });
  const isReady = usePlugins((state) => state.phase === "ready");

  const add = (found: CatalogPlugin[]) =>
    setCatalog(({ plugins, ...rest }) => ({
      ...rest,
      plugins: [
        ...plugins.filter(({ key }) => !found.some((p) => p.key === key)),
        ...found,
      ],
    }));

  // biome-ignore lint/correctness/useExhaustiveDependencies: we read each repo once per visit
  useEffect(() => {
    if (!isReady) return;
    let isCurrent = true;
    const load = async (repo: string) => {
      try {
        const found = await fetchPlugins(repo);
        // A stranger can take over the name of a deleted repo, so other repos
        // only bring updates for what is installed.
        if (isCurrent)
          add(
            repo === OFFICIAL_REPO
              ? found
              : found.filter(({ key }) => findInstalled(key)),
          );
      } catch (error) {
        if (!(error instanceof RepoError)) throw error;
        if (isCurrent && repo === OFFICIAL_REPO)
          setCatalog((current) => ({ ...current, error }));
      } finally {
        if (isCurrent && repo === OFFICIAL_REPO)
          setCatalog((current) => ({ ...current, isLoading: false }));
      }
    };
    const others = usePlugins
      .getState()
      .installed.filter((plugin) => !isOfficial(plugin))
      .map(({ source }) => source.repo);
    for (const repo of new Set([OFFICIAL_REPO, ...others])) void load(repo);
    return () => {
      isCurrent = false;
    };
  }, [isReady]);

  return [catalog, add];
}

const AddFromUrl: React.FC<{ onFound: (plugins: CatalogPlugin[]) => void }> = ({
  onFound,
}) => {
  const { t } = useLingui();
  const [url, setUrl] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<RepoError | null>(null);
  const isTouch = useIsTouchInput();

  const search = async () => {
    setIsSearching(true);
    setError(null);
    try {
      onFound(await fetchPlugins(url));
      setUrl("");
    } catch (cause) {
      if (!(cause instanceof RepoError)) throw cause;
      setError(cause);
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        void search();
      }}
    >
      <div className="flex gap-2">
        <TextInput
          aria-label={t`Add from a GitHub address`}
          placeholder={t`Add from a GitHub address`}
          value={url}
          onChange={({ target }) => setUrl(target.value)}
          className={`field-input min-w-0 flex-1 placeholder-discord-text-muted ${isTouch ? "min-h-11" : ""}`}
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={isSearching || !url.trim()}
        >
          <Trans>Add</Trans>
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {describePluginError(error)}
        </p>
      )}
    </form>
  );
};

const PluginStatus: React.FC<{ plugin: InstalledPlugin }> = ({ plugin }) => {
  const hasFailed = usePlugins((state) => state.runs[plugin.key]?.hasFailed);
  if (!plugin.isEnabled)
    return (
      <span className="text-xs text-discord-text-muted">
        <Trans>Off</Trans>
      </span>
    );
  if (hasFailed)
    return (
      <span className="text-xs text-red-400">
        <Trans>Stopped</Trans>
      </span>
    );
  return null;
};

const RunsElsewhere: React.FC = () => (
  <div className="h-full flex flex-col items-start gap-3 px-4 pt-6 bg-discord-dark-200 text-white">
    <h1 className="text-xl font-semibold">
      <Trans>Plugins</Trans>
    </h1>
    <p className="text-sm text-discord-text-normal">
      <Trans>Your plugins run in another Obby tab.</Trans>
    </p>
    <Button onClick={() => void takeOverPlugins()}>
      <Trans>Run them in this tab</Trans>
    </Button>
  </div>
);

const PluginsScreen: React.FC = () => {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [offered, setOffered] = useState<CatalogPlugin | null>(null);
  const phase = usePlugins((state) => state.phase);
  const installed = usePlugins((state) => state.installed);
  const [catalog, addToCatalog] = useCatalog();

  const openPlugin = installed.find(({ key }) => key === openKey);
  if (openPlugin)
    return <PluginPage plugin={openPlugin} onBack={() => setOpenKey(null)} />;

  if (phase === "elsewhere") return <RunsElsewhere />;

  const needle = query.trim().toLowerCase();
  const isMatch = ({ manifest: { name, description } }: CatalogPlugin) =>
    `${name}\n${description}`.toLowerCase().includes(needle);
  const isInstalled = ({ key }: CatalogPlugin) =>
    installed.some((plugin) => plugin.key === key);
  const updateFor = ({ key, manifest }: InstalledPlugin) =>
    catalog.plugins.find(
      (plugin) =>
        plugin.key === key && plugin.manifest.version !== manifest.version,
    );
  const shownInstalled = installed.filter(isMatch);
  const shownCatalog = catalog.plugins.filter(
    (plugin) => isMatch(plugin) && !isInstalled(plugin),
  );

  return (
    <div className="h-full flex flex-col overflow-hidden bg-discord-dark-200 text-white">
      <div className="px-4 pt-6 pb-1 flex-shrink-0 flex flex-col gap-3">
        <h1 className="text-xl font-semibold">
          <Trans>Plugins</Trans>
        </h1>
        <div className="bg-discord-dark-400 rounded-lg flex items-center px-2 h-10">
          <FaSearch className="mx-2 text-discord-text-muted" aria-hidden />
          <TextInput
            placeholder={t`Search plugins...`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="bg-transparent border-none outline-none flex-grow text-discord-text-normal placeholder-discord-text-muted"
          />
        </div>
        {phase === "ready" && (
          <AddFromUrl
            onFound={(plugins) => {
              addToCatalog(plugins);
              const [plugin, ...others] = plugins;
              if (!plugin || others.length > 0) return;
              if (isInstalled(plugin)) setOpenKey(plugin.key);
              else setOffered(plugin);
            }}
          />
        )}
      </div>
      <div className="flex-1 overflow-y-auto overflow-x-hidden pb-4">
        {shownInstalled.length > 0 && (
          <CardGrid title={<Trans>Installed</Trans>}>
            {shownInstalled.map((plugin) => {
              const update = updateFor(plugin);
              return (
                <PluginCard
                  key={plugin.key}
                  plugin={plugin}
                  status={<PluginStatus plugin={plugin} />}
                  onOpen={() => setOpenKey(plugin.key)}
                >
                  {update && (
                    <span className="relative flex items-center gap-2">
                      <PluginLink
                        href={compareUrl(
                          update.source,
                          plugin.source.commit,
                          update.source.commit,
                        )}
                      >
                        <Trans>See changes</Trans>
                      </PluginLink>
                      <CardButton onClick={() => setOffered(update)}>
                        <Trans>Update to {update.manifest.version}</Trans>
                      </CardButton>
                    </span>
                  )}
                </PluginCard>
              );
            })}
          </CardGrid>
        )}
        {shownCatalog.length > 0 && (
          <CardGrid title={<Trans>Available</Trans>}>
            {shownCatalog.map((plugin) => (
              <PluginCard key={plugin.key} plugin={plugin}>
                <CardButton coversCard onClick={() => setOffered(plugin)}>
                  <Trans>Install</Trans>
                </CardButton>
              </PluginCard>
            ))}
          </CardGrid>
        )}
        {catalog.isLoading && (
          <div className="p-4">
            <LoadingSpinner size="sm" text="" />
          </div>
        )}
        {catalog.error && (
          <p role="alert" className="p-4 text-sm text-red-400">
            {describePluginError(catalog.error)}
          </p>
        )}
        {needle && shownInstalled.length + shownCatalog.length === 0 && (
          <p className="p-4 text-discord-text-muted">
            <Trans>No plugins found.</Trans>
          </p>
        )}
      </div>
      {offered && (
        <PluginInstallSheet
          plugin={offered}
          isUpdate={isInstalled(offered)}
          onClose={() => setOffered(null)}
        />
      )}
    </div>
  );
};

export default PluginsScreen;
