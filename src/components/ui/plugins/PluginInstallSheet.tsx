import { Trans } from "@lingui/react/macro";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import type { Grant } from "../../../../packages/plugin-sdk";
import BaseModal from "../../../lib/modal/BaseModal";
import { Button, ModalBody, ModalFooter } from "../../../lib/modal/components";
import { isOfficial } from "../../../lib/plugins/github";
import {
  byRisk,
  canPassOnMessages,
  describeGrant,
  type Risk,
  riskOf,
} from "../../../lib/plugins/grants";
import { installPlugin, newGrants } from "../../../lib/plugins/manager";
import type { CatalogPlugin } from "../../../lib/plugins/types";
import {
  describePluginError,
  type InstallError,
  isInstallError,
} from "./describePluginError";
import { PluginIcon, PluginOrigin, RelayWarning } from "./PluginSummary";

const DOT: Record<Risk, string> = {
  high: "bg-discord-red",
  medium: "bg-yellow-500",
  low: "bg-discord-green",
};

const GrantList: React.FC<{ grants: readonly Grant[] }> = ({ grants }) => (
  <ul className="flex flex-col gap-2">
    {[...grants].sort(byRisk).map((grant) => (
      <li key={grant} className="flex items-baseline gap-2.5 text-sm">
        <span
          aria-hidden
          className={`w-2 h-2 shrink-0 rounded-full ${DOT[riskOf(grant)]}`}
        />
        {describeGrant(grant)}
      </li>
    ))}
  </ul>
);

export const PluginInstallSheet: React.FC<{
  plugin: CatalogPlugin;
  isUpdate: boolean;
  onClose: () => void;
}> = ({ plugin, isUpdate, onClose }) => {
  const { manifest, source } = plugin;
  const [grants] = useState(() => newGrants(plugin));
  const [isInstalling, setIsInstalling] = useState(false);
  const [error, setError] = useState<InstallError | null>(null);
  const download = useRef<AbortController | null>(null);

  useEffect(() => () => download.current?.abort(), []);

  const install = async () => {
    const controller = new AbortController();
    download.current = controller;
    setIsInstalling(true);
    setError(null);
    try {
      await installPlugin(plugin, controller.signal);
      if (!controller.signal.aborted) onClose();
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (!isInstallError(cause)) throw cause;
      setError(cause);
    } finally {
      setIsInstalling(false);
    }
  };

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      maxWidth="md"
      title={
        isUpdate ? (
          <Trans>Update {manifest.name}?</Trans>
        ) : (
          <Trans>Install {manifest.name}?</Trans>
        )
      }
    >
      <ModalBody>
        <div className="flex flex-col gap-4 text-discord-text-normal">
          <div className="flex items-center gap-3 min-w-0">
            <PluginIcon plugin={plugin} />
            <div className="min-w-0 flex flex-col">
              <PluginOrigin plugin={plugin} />
              <span className="text-xs text-discord-text-muted truncate">
                {manifest.version}, {source.repo}@{source.commit.slice(0, 7)}
              </span>
            </div>
          </div>
          <p className="text-sm">{manifest.description}</p>
          {grants.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="section-label px-0">
                {isUpdate ? (
                  <Trans>It now also wants to</Trans>
                ) : (
                  <Trans>It can</Trans>
                )}
              </h3>
              <GrantList grants={grants} />
            </div>
          )}
          {canPassOnMessages(manifest.permissions) && (
            <p className="text-sm text-yellow-500">
              <RelayWarning />
            </p>
          )}
          {!isOfficial(plugin) && (
            <p className="text-sm text-yellow-500">
              <Trans>
                Nobody reviewed this plugin. Install it only if you trust{" "}
                {source.repo}.
              </Trans>
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {describePluginError(error)}
            </p>
          )}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button onClick={() => void install()} disabled={isInstalling}>
          {isUpdate ? <Trans>Update</Trans> : <Trans>Install</Trans>}
        </Button>
      </ModalFooter>
    </BaseModal>
  );
};
