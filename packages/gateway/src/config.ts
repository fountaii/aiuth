import type { ProviderId } from "./catalog";

export type KitConfig = {
  appName: string;
  /** Public address of this server, without a trailing slash. */
  publicUrl: string;
  webUrl: string;
  vaultKey: string;
  /** What the owner of an app may use. Undefined, here or as the answer, means no limit. */
  limits?: (ownerId: string) => Promise<{ apps: number; users: number } | undefined>;
  sandbox: { driver: "off" | "docker" | "sbx"; image: string; prefix?: string; idleMinutes: number };
  /** Providers from the catalog to offer besides Claude and Codex, which are always on. */
  extraProviders?: ProviderId[];
};
