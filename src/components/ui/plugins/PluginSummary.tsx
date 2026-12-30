import { Trans } from "@lingui/react/macro";
import type React from "react";
import { isOfficial } from "../../../lib/plugins/github";
import type { CatalogPlugin } from "../../../lib/plugins/types";
import { tileColor } from "../../../lib/tileColor";

export const PluginIcon: React.FC<{ plugin: CatalogPlugin }> = ({
  plugin: { manifest },
}) => (
  <span
    aria-hidden
    className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center text-lg font-semibold text-white"
    style={{ backgroundColor: tileColor(manifest.id) }}
  >
    {manifest.name.charAt(0).toUpperCase()}
  </span>
);

// Anyone can write any author in a manifest, so we show the repo of a plugin we did not review.
export const PluginOrigin: React.FC<{ plugin: CatalogPlugin }> = ({
  plugin,
}) =>
  isOfficial(plugin) ? (
    <span className="text-xs text-discord-text-muted truncate">
      <Trans>by {plugin.manifest.author}</Trans>
    </span>
  ) : (
    <span className="text-xs text-yellow-500 truncate">
      {plugin.source.repo} (<Trans>unreviewed</Trans>)
    </span>
  );

export const RelayWarning: React.FC = () => (
  <Trans>It can read messages and send them on to other people.</Trans>
);
