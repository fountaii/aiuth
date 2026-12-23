import type { KitConfig } from "../config";
import { GatewayError } from "../errors";
import { claudeChat, claudeModels, claudeStatus } from "../sandbox/claude-chat";
import type { Cli } from "../sandbox/cli";
import type { CliLogin } from "../sandbox/cli-login";
import type { SandboxDriver } from "../sandbox/types";
import { type Provider, RefreshError } from "./types";

const FAR = new Date("2100-01-01");

/**
 * The person signs in with `claude auth login` in a Docker sandbox. Claude Code keeps and renews
 * its credentials there; `claude auth status` provides the person's real email and plan.
 */
export function claudeCodeProvider(
  config: KitConfig,
  driver: SandboxDriver,
  cli: Cli,
  login: CliLogin,
): Provider {
  return {
    id: "claude",
    async start({ state, userId, flowHash, ephemeralOnCancel }) {
      const step = await login.start(
        userId,
        "claude",
        `${config.publicUrl}/providers/claude/callback?${new URLSearchParams({ state, code: "cli" })}`,
        flowHash
          ? { callerKey: flowHash, ephemeralOnCancel: ephemeralOnCancel ?? true }
          : undefined,
      );
      return {
        url: step.url,
        step,
        secrets: { verifier: "", nonce: "", expectedSubject: userId },
      };
    },
    async finish({ params, secrets }) {
      const stagingId = secrets.expectedSubject as string;
      const key = cli.keyOf(stagingId, "claude");
      const release = await cli.hold(key);
      try {
        const status =
          params.get("code") === "cli" ? await claudeStatus(driver, key) : { loggedIn: false };
        if (!status.loggedIn)
          throw new GatewayError(400, "cli_signed_out", "The Claude sign-in didn't finish.");
        const email = status.email?.trim().toLowerCase();
        const handle = email?.split("@")[0];
        const orgBase = status.orgName?.replace(/'s Organization$/i, "").trim();
        const name = orgBase && orgBase !== email ? orgBase : handle;
        const plan = status.subscriptionType ?? status.planTier;
        return {
          identity: {
            subject: status.orgId ?? email ?? stagingId,
            label: email ?? "Claude account",
            email,
            name,
            username: handle,
            plan,
          },
          tokens: { accessToken: key, expiresAt: FAR, scopes: [] },
          planEnabled: true,
        };
      } finally {
        release();
      }
    },
    refresh: async () => {
      throw new RefreshError(false, "signed out");
    },
    revoke: async () => false,
    async models({ token }) {
      const release = await cli.hold(token);
      try {
        return await claudeModels(driver, token);
      } finally {
        release();
      }
    },
    async chat({ token }, request, signal) {
      async function* events() {
        const release = await cli.hold(token);
        try {
          yield* claudeChat(driver, token, request, signal);
        } finally {
          release();
        }
      }
      return { kind: "events", events: events() };
    },
  };
}
