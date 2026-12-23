import { GatewayError } from "@oauth/gateway";
import { PROVIDER_IDS, type ProviderId } from "@oauth/gateway/catalog";
import { TRPCError } from "@trpc/server";
import z from "zod";

import {
  protectedProcedure as baseProtected,
  publicProcedure as basePublic,
  router,
} from "../index";

const mapGatewayError = async <T extends { ok: boolean; error?: { cause?: unknown } }>(
  next: () => Promise<T>,
) => {
  const result = await next();
  if (!result.ok && result.error?.cause instanceof GatewayError)
    throw new TRPCError({
      code:
        result.error.cause.status === 404
          ? "NOT_FOUND"
          : result.error.cause.status === 402
            ? "PAYMENT_REQUIRED"
            : "BAD_REQUEST",
      message: result.error.cause.message,
    });
  return result;
};

const publicProcedure = basePublic.use(({ next }) => mapGatewayError(next));
const protectedProcedure = baseProtected.use(({ next }) => mapGatewayError(next));

const id = z.string().regex(/^[a-f\d]{24}$/);
const providers = z.array(z.enum(PROVIDER_IDS)).min(1).max(PROVIDER_IDS.length).optional();
const authorize = z.object({
  clientId: z.string().max(200),
  redirectUri: z.string().max(2000).optional(),
  state: z.string().max(2000).optional(),
  codeChallenge: z.string().max(200).optional(),
  codeChallengeMethod: z.string().max(20).optional(),
  linkToken: z.string().max(1000).optional(),
  connectionId: z.string().max(200).optional(),
});

export const appRouter = router({
  healthCheck: publicProcedure.query(() => "OK"),

  providers: publicProcedure.query(({ ctx }) => ({
    list: ctx.kit.providers,
    sandbox: ctx.kit.sandboxName,
  })),

  apps: router({
    list: protectedProcedure.query(async ({ ctx }) =>
      (await ctx.kit.listApps(ctx.session.user.id)).map((app) => ({
        id: String(app._id),
        name: app.name,
        clientId: app.clientId,
        redirectUris: app.redirectUris,
        providers: ctx.kit.appProviders(app),
        createdAt: app.createdAt.toISOString(),
      })),
    ),
    create: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(60),
          redirectUris: z.array(z.string().max(500)).min(1).max(10),
          providers,
        }),
      )
      .mutation(({ ctx, input }) => ctx.kit.createApp(ctx.session.user.id, input)),
    update: protectedProcedure
      .input(
        z.object({
          id,
          name: z.string().trim().min(2).max(60).optional(),
          redirectUris: z.array(z.string().max(500)).min(1).max(10).optional(),
          providers,
        }),
      )
      .mutation(async ({ ctx, input: { id: appId, ...patch } }) => {
        const app = await ctx.kit.updateApp(ctx.session.user.id, appId, patch);
        return {
          id: String(app._id),
          name: app.name,
          clientId: app.clientId,
          redirectUris: app.redirectUris,
          providers: ctx.kit.appProviders(app),
        };
      }),
    rotateSecret: protectedProcedure
      .input(z.object({ id }))
      .mutation(({ ctx, input }) => ctx.kit.rotateSecret(ctx.session.user.id, input.id)),
    remove: protectedProcedure
      .input(z.object({ id }))
      .mutation(({ ctx, input }) => ctx.kit.removeApp(ctx.session.user.id, input.id)),
    connections: protectedProcedure.query(async ({ ctx }) =>
      (await ctx.kit.listAppConnections(ctx.session.user.id)).map((grant) => ({
        id: String(grant._id),
        connectionId: grant.connectionId,
        appId: grant.appId,
        appName: grant.appName,
        clientId: grant.clientId,
        accountLabel: grant.accountLabel,
        email: grant.email,
        name: grant.name,
        username: grant.username,
        plan: grant.plan,
        provider: grant.provider as ProviderId,
        dedicatedSandbox: grant.dedicatedSandbox,
        requests: grant.requests,
        tokens: grant.inputTokens + grant.outputTokens,
        createdAt: grant.createdAt.toISOString(),
        lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
      })),
    ),
    revokeConnection: protectedProcedure
      .input(
        z
          .object({
            id: id.optional(),
            connectionId: z.string().min(1).max(200).optional(),
          })
          .refine((input) => Boolean(input.id || input.connectionId), {
            message: "Provide the access or connection ID.",
          }),
      )
      .mutation(({ ctx, input }) => ctx.kit.revokeAppConnection(ctx.session.user.id, input)),
  }),

  billing: router({
    get: protectedProcedure.query(async ({ ctx }) => {
      const [state, usage] = await Promise.all([
        ctx.billing.get(ctx.session.user.id),
        ctx.kit.usage(ctx.session.user.id),
      ]);
      return {
        enabled: ctx.billing.enabled,
        plan: state.plan.id,
        status: state.status,
        periodEnd: state.periodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: state.cancelAtPeriodEnd,
        stripeSubscriptionId: state.stripeSubscriptionId,
        usage,
      };
    }),
  }),

  // Public: an app's users sign in here, without an aiuth account.
  connect: router({
    info: publicProcedure.input(authorize).query(async ({ ctx, input }) => {
      const { app, redirectUri, providers, connectedProviders } =
        await ctx.kit.checkAuthorize(input);
      return {
        appName: app.name,
        /** The console's own sign-in, which only reads who the person is. */
        console: app.clientId.startsWith("app_system_"),
        returnsTo: new URL(redirectUri).host,
        providers,
        connectedProviders,
      };
    }),
    deny: publicProcedure
      .input(authorize)
      .mutation(async ({ ctx, input }) => ({ url: await ctx.kit.deny(input) })),
  }),
});
export type AppRouter = typeof appRouter;
