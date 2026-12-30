import type {
  Grant,
  MenuPoint,
  PluginManifest,
  SettingValue,
} from "../../../packages/plugin-sdk";
import type { WireCommand, WireMenuItem, WirePageSection } from "./protocol";
import type { StopReason } from "./sandbox";

export interface PluginSource {
  /** GitHub's numeric id, which a renamed or recreated repo cannot claim. */
  repoId: number;
  repo: string;
  /** The folder of the manifest, or an empty string for the root. */
  folder: string;
  commit: string;
}

export interface CatalogPlugin {
  key: string;
  source: PluginSource;
  manifest: PluginManifest;
}

export interface InstalledPlugin extends CatalogPlugin {
  code: string;
  grants: Grant[];
  isEnabled: boolean;
  settings: Record<string, SettingValue>;
}

export interface SentLine {
  id: number;
  time: Date;
  text: string;
}

/** A message is the plugin's own text, or the browser's. */
export type PluginError =
  | { reason: StopReason | "no-setup" | "no-storage" }
  | { message: string };

/** What a plugin adds to the app. */
export interface Surfaces {
  menus: Partial<Record<MenuPoint, WireMenuItem[]>>;
  commands: WireCommand[];
  page: WirePageSection[];
}

export interface PluginRun extends Surfaces {
  hasFailed: boolean;
  /** Newest first. */
  errors: PluginError[];
  /** Newest first. */
  sent: SentLine[];
}
