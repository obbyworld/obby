import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import { useState } from "react";
import type {
  SettingDefinition,
  SettingValue,
} from "../../../../packages/plugin-sdk";
import { confirmDestructive } from "../../../lib/modal/ConfirmDialog";
import { Button } from "../../../lib/modal/components";
import { treeUrl } from "../../../lib/plugins/github";
import {
  byRisk,
  canPassOnMessages,
  describeGrant,
  grantable,
} from "../../../lib/plugins/grants";
import {
  removePlugin,
  setPluginEnabled,
  setPluginGrant,
  setPluginSetting,
} from "../../../lib/plugins/manager";
import {
  isSettingValue,
  SETTING_LIMITS,
  settingsOf,
} from "../../../lib/plugins/manifest";
import { surfacesOf, usePlugins } from "../../../lib/plugins/state";
import type { InstalledPlugin, PluginError } from "../../../lib/plugins/types";
import { PageShell } from "../page/PageShell";
import { SettingGroup, SettingRow, Switch } from "../page/SettingRow";
import { TextDraftInput } from "../settings/SettingRenderer";
import { TextArea } from "../TextInput";
import { PluginContent } from "./PluginContent";
import { PluginLink } from "./PluginLink";
import { PluginIcon, PluginOrigin, RelayWarning } from "./PluginSummary";

const ErrorText: React.FC<{ error: PluginError }> = ({ error }) => {
  if ("message" in error) return error.message;
  switch (error.reason) {
    case "frozen":
      return <Trans>Obby stopped it because it did not answer</Trans>;
    case "flooding":
      return <Trans>Obby stopped it because it made too many calls</Trans>;
    case "invalid-message":
      return <Trans>Obby stopped it because it sent an invalid message</Trans>;
    case "no-setup":
      return <Trans>Its script never starts the plugin</Trans>;
    case "no-storage":
      return <Trans>Obby could not open the data it saved</Trans>;
  }
};

const ListSetting: React.FC<{
  definition: SettingDefinition;
  value: string[];
  onChange: (value: SettingValue) => void;
}> = ({ definition, value, onChange }) => {
  const [isTooLong, setIsTooLong] = useState(false);
  const { listItems, listItem } = SETTING_LIMITS;
  const saved = value.join("\n");

  const commit = (text: string) => {
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const isValid = isSettingValue(definition, lines);
    setIsTooLong(!isValid);
    if (isValid && lines.join("\n") !== saved) onChange(lines);
  };

  return (
    <SettingRow
      title={definition.label}
      description={<Trans>One per line</Trans>}
    >
      <TextArea
        aria-label={definition.label}
        className="field-input h-auto min-h-24"
        defaultValue={saved}
        onBlur={({ target }) => commit(target.value)}
      />
      {isTooLong && (
        <p role="alert" className="pt-1.5 text-sm text-red-400">
          <Trans>
            Use at most {listItems} lines of {listItem} characters to save this
          </Trans>
        </p>
      )}
    </SettingRow>
  );
};

const SettingControl: React.FC<{
  definition: SettingDefinition;
  value: SettingValue;
  onChange: (value: SettingValue) => void;
}> = ({ definition, value, onChange }) => {
  const { label } = definition;
  if (typeof value === "boolean")
    return (
      <SettingRow
        title={label}
        control={<Switch checked={value} label={label} onChange={onChange} />}
      />
    );
  if (typeof value === "string")
    return (
      <SettingRow
        title={label}
        field={
          <TextDraftInput
            aria-label={label}
            value={value}
            maxLength={SETTING_LIMITS.text}
            onCommit={onChange}
          />
        }
      />
    );
  return (
    <ListSetting definition={definition} value={value} onChange={onChange} />
  );
};

const LogList: React.FC<{
  title: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, children }) => (
  <SettingGroup title={title}>
    <ul className="p-3 flex flex-col gap-1 font-mono text-xs break-words">
      {children}
    </ul>
  </SettingGroup>
);

export const PluginPage: React.FC<{
  plugin: InstalledPlugin;
  onBack: () => void;
}> = ({ plugin, onBack }) => {
  const { t } = useLingui();
  const { key, manifest, source, grants, isEnabled } = plugin;
  const runs = usePlugins((state) => state.runs);
  const run = runs[key];
  const values = settingsOf(plugin);

  const remove = async () => {
    const isConfirmed = await confirmDestructive(
      t`Remove ${manifest.name}?`,
      t`This also deletes everything the plugin saved.`,
      t`Remove`,
    );
    if (!isConfirmed) return;
    onBack();
    await removePlugin(key);
  };

  return (
    <PageShell
      title={manifest.name}
      back={{ label: t`See all plugins`, onBack }}
      headerActions={
        <Switch
          checked={isEnabled}
          label={t`Turn on ${manifest.name}`}
          onChange={(next) => void setPluginEnabled(key, next)}
        />
      }
    >
      <div className="flex items-center gap-3 min-w-0">
        <PluginIcon plugin={plugin} />
        <div className="min-w-0 flex-1 flex flex-col">
          <p className="text-sm text-discord-text-normal">
            {manifest.description}
          </p>
          <PluginOrigin plugin={plugin} />
        </div>
      </div>
      {run?.hasFailed && (
        <p role="alert" className="text-sm text-red-400">
          <Trans>This plugin stopped. Turn it off and on to restart it.</Trans>
        </p>
      )}

      <PluginContent pluginKey={key} sections={surfacesOf(plugin, runs).page} />

      {manifest.settings?.length ? (
        <SettingGroup title={<Trans>Settings</Trans>}>
          {manifest.settings.map((definition) => (
            <SettingControl
              key={definition.key}
              definition={definition}
              value={values[definition.key]}
              onChange={(value) =>
                void setPluginSetting(key, definition.key, value)
              }
            />
          ))}
        </SettingGroup>
      ) : null}

      {grantable(manifest).length > 0 && (
        <SettingGroup title={<Trans>Permissions</Trans>}>
          {grantable(manifest)
            .sort(byRisk)
            .map((grant) => {
              const label = describeGrant(grant);
              return (
                <SettingRow
                  key={grant}
                  title={label}
                  control={
                    <Switch
                      checked={grants.includes(grant)}
                      label={label}
                      onChange={(next) => void setPluginGrant(key, grant, next)}
                    />
                  }
                />
              );
            })}
          {canPassOnMessages(grants) && (
            <p className="setting-row p-3 text-sm text-yellow-500">
              <RelayWarning />
            </p>
          )}
        </SettingGroup>
      )}

      {run && run.errors.length > 0 && (
        <LogList title={<Trans>Errors</Trans>}>
          {run.errors.map((error, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the same error can repeat
            <li key={index}>
              <ErrorText error={error} />
            </li>
          ))}
        </LogList>
      )}

      {run && run.sent.length > 0 && (
        <LogList title={<Trans>Sent as you</Trans>}>
          {run.sent.map(({ id, time, text }) => (
            <li key={id}>
              {time.toLocaleTimeString()} {text}
            </li>
          ))}
        </LogList>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3">
        <PluginLink href={treeUrl(source)}>
          {manifest.version}, {source.repo}@{source.commit.slice(0, 7)}
        </PluginLink>
        <Button variant="danger" onClick={() => void remove()}>
          <Trans>Remove</Trans>
        </Button>
      </footer>
    </PageShell>
  );
};
