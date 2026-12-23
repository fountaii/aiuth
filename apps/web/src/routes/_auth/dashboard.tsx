/*
 * Developer Console — structure & density informed by RefCat MCP references:
 * - Grok | API Console (2026-07-01, 1512x945): collapsible sidebar + quiet top bar + clean panels
 * - OpenAI Platform | Settings (API) (2025-06-19, 1512x945): tabbed detail workspace & calm forms
 * - Firecrawl | Usage (2025-09-17, 1512x945): compact tabular counters with units
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { PLANS } from "@oauth/auth/plans";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  PanelLeft,
  Plus,
  Search,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { BillingView } from "@/components/billing-view";
import { ConsoleSidebar, type ConsoleSection } from "@/components/console-sidebar";
import { Disclaimer } from "@/components/footer";
import { ProviderLogo } from "@/components/provider-button";
import { ProviderPicker } from "@/components/provider-picker";
import { ENV } from "@/env";
import { forget, track } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { DEFAULT_PROVIDERS, PROVIDERS, PROVIDER_IDS, type ProviderId } from "@/lib/providers";
import { queryClient, trpc } from "@/utils/trpc";

const sectionSchema = z.enum(["overview", "apps", "connections", "docs", "billing"]).catch("overview");
const appTabSchema = z.enum(["integrate", "settings", "connections"]).catch("integrate");

export const Route = createFileRoute("/_auth/dashboard")({
  validateSearch: z.object({
    tab: sectionSchema.optional(),
    app: z.string().optional().catch(undefined),
    view: appTabSchema.optional(),
  }),
  component: Dashboard,
});

const fmtNum = new Intl.NumberFormat("en-US");
const fmtDate = new Intl.DateTimeFormat("en-US", { dateStyle: "short", timeStyle: "short" });
const SERVER = ENV.VITE_SERVER_URL.replace(/\/+$/, "");
const failed = (error: { message: string }) => toast.error(error.message);
const refresh = () => queryClient.invalidateQueries();

type AppItem = {
  id: string;
  name: string;
  clientId: string;
  redirectUris: string[];
  providers: ProviderId[];
  createdAt: string;
};

type RawConnection = {
  id: string;
  connectionId: string;
  appId: string;
  appName: string;
  clientId: string;
  accountLabel: string;
  email: string | null;
  name: string | null;
  username: string | null;
  plan: string | null;
  provider: ProviderId;
  dedicatedSandbox: boolean;
  requests: number;
  tokens: number;
  createdAt: string;
  lastUsedAt: string | null;
};

type GroupedConnection = {
  key: string;
  appId: string;
  appName: string;
  connectionId: string;
  displayName: string;
  email: string | null;
  plan: string | null;
  requests: number;
  tokens: number;
  createdAt: string;
  lastUsedAt: string | null;
  items: RawConnection[];
};

function groupConnections(list: RawConnection[]): GroupedConnection[] {
  const map = new Map<string, GroupedConnection>();
  for (const item of list) {
    const key = `${item.appId}:${item.connectionId}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        appId: item.appId,
        appName: item.appName,
        connectionId: item.connectionId,
        displayName: item.name || item.username || item.email || item.accountLabel || item.connectionId,
        email: item.email,
        plan: item.plan,
        requests: item.requests,
        tokens: item.tokens,
        createdAt: item.createdAt,
        lastUsedAt: item.lastUsedAt,
        items: [item],
      });
    } else {
      existing.email ??= item.email;
      existing.plan ??= item.plan;
      existing.requests += item.requests;
      existing.tokens += item.tokens;
      if (item.lastUsedAt && (!existing.lastUsedAt || item.lastUsedAt > existing.lastUsedAt))
        existing.lastUsedAt = item.lastUsedAt;
      existing.items.push(item);
    }
  }
  return [...map.values()];
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => {
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      },
      () => toast.error("Select the text and copy it."),
    );
  return (
    <button type="button" className="cs-btn ghost sm" onClick={copy} aria-label={label}>
      {done ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.7} />}
      <span>{done ? "Copied" : label}</span>
    </button>
  );
}

function ConfirmButton(props: {
  label: string;
  sure: string;
  busy: boolean;
  danger?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className={`cs-btn sm ${props.danger || asking ? "danger" : "ghost"}`}
      disabled={props.busy}
      onBlur={() => setAsking(false)}
      onClick={() => (asking ? props.onConfirm() : setAsking(true))}
    >
      {asking ? props.sure : props.label}
    </button>
  );
}

/** Past this many, the names would fill the row: the marks alone say it. */
const NAMED = 3;

function ProviderBadges({ ids }: { ids: ProviderId[] }) {
  if (ids.length <= NAMED) return ids.map((id) => <ProviderBadge key={id} id={id} />);
  return (
    <span className="cs-marks" title={ids.map((id) => PROVIDERS[id].name).join(", ")}>
      {ids.slice(0, 6).map((id) => (
        <ProviderLogo key={id} id={id} size={16} />
      ))}
      {ids.length > 6 && <small>+{ids.length - 6}</small>}
      <span className="sr-only">{ids.map((id) => PROVIDERS[id].name).join(", ")}</span>
    </span>
  );
}

function ProviderBadge({ id }: { id: ProviderId }) {
  return (
    <span className={`cs-badge is-${id}`}>
      <ProviderLogo id={id} size={12} />
      {PROVIDERS[id]?.name ?? id}
    </span>
  );
}

function Dashboard() {
  const { session } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const section: ConsoleSection = search.tab ?? "overview";
  const selectedAppId = search.app;
  const appTab = search.view ?? "integrate";

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1024,
  );
  useEffect(() => {
    const mq = matchMedia("(min-width: 1024px)");
    const sync = () => setSidebarOpen(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const [creating, setCreating] = useState(false);
  const [newSecret, setNewSecret] = useState<{
    appId: string;
    clientId: string;
    clientSecret: string;
  } | null>(null);

  const appsQuery = useQuery(trpc.apps.list.queryOptions());
  const connectionsQuery = useQuery(trpc.apps.connections.queryOptions());
  const billingQuery = useQuery(trpc.billing.get.queryOptions());
  const providersQuery = useQuery(trpc.providers.queryOptions());

  const apps = (appsQuery.data ?? []) as AppItem[];
  const rawConnections = (connectionsQuery.data ?? []) as RawConnection[];
  const grouped = useMemo(() => groupConnections(rawConnections), [rawConnections]);
  const availableProviders = providersQuery.data?.list ?? [...DEFAULT_PROVIDERS];
  const selectedApp = apps.find((item) => item.id === selectedAppId);

  const plan = billingQuery.data && PLANS[billingQuery.data.plan];
  const appsFull = Boolean(plan && apps.length >= plan.apps);
  const newApp = () => (appsFull ? setNav({ tab: "billing", app: undefined }) : setCreating(true));

  const setNav = (next: {
    tab?: ConsoleSection;
    app?: string;
    view?: "integrate" | "settings" | "connections";
  }) => {
    void navigate({
      search: {
        tab: next.tab ?? section,
        app: next.app,
        view: next.app ? (next.view ?? "integrate") : undefined,
      },
      replace: false,
    });
  };

  const signOut = async () => {
    await authClient.signOut();
    forget();
    queryClient.clear();
    await navigate({ to: "/" });
  };

  const totalRequests = grouped.reduce((sum, item) => sum + item.requests, 0);
  const totalTokens = grouped.reduce((sum, item) => sum + item.tokens, 0);

  const headerTitle =
    section === "apps" && selectedApp
      ? selectedApp.name
      : section === "overview"
        ? apps.length === 0
          ? "Create your first app"
          : `${apps.length} ${apps.length === 1 ? "app" : "apps"} with ${grouped.length} connected ${grouped.length === 1 ? "user" : "users"}`
        : section === "apps"
          ? "Apps"
          : section === "connections"
            ? "Connections"
            : section === "billing"
              ? "Billing"
              : "API reference";

  const headerSubtitle =
    section === "apps" && selectedApp
      ? selectedApp.clientId
      : section === "overview"
        ? "Sign-in with people’s own AI accounts, with an OpenAI-compatible API for each user."
        : section === "apps"
          ? "Each app has its own credentials, redirect addresses and providers."
          : section === "connections"
            ? "People who signed in to your apps. Each row is one person in one app."
            : section === "billing"
              ? "Your plan, what you use of it, and invoices."
              : "OAuth sign-in, user profiles and OpenAI-compatible calls.";

  return (
    <div className="cs-shell">
      <ConsoleSidebar
        open={sidebarOpen}
        onToggle={() => setSidebarOpen((value) => !value)}
        section={section}
        onSelect={(next) => {
          setNav({ tab: next, app: undefined });
          if (window.innerWidth < 1024) setSidebarOpen(false);
        }}
        appCount={apps.length}
        connectionCount={grouped.length}
        user={session.data?.user ?? {}}
        onSignOut={signOut}
      />

      <div className="cs-main">
        <header className="cs-topbar">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open sidebar"
            className="cs-icon-btn cs-mobile-menu"
          >
            <PanelLeft size={18} strokeWidth={1.6} />
          </button>

          {section === "apps" && selectedApp && (
            <button
              type="button"
              onClick={() => setNav({ tab: "apps", app: undefined })}
              className="cs-icon-btn"
              aria-label="Back to the app list"
              title="Back to Apps"
            >
              <ArrowLeft size={17} strokeWidth={1.7} />
            </button>
          )}

          <div className="cs-topbar-title">
            <h1>{headerTitle}</h1>
            <p className={section === "apps" && selectedApp ? "mono" : undefined}>
              {headerSubtitle}
            </p>
          </div>

          <div className="cs-topbar-actions">
            {section === "apps" && selectedApp ? (
              <CopyButton value={selectedApp.clientId} label="Copy client_id" />
            ) : section === "billing" ? null : (
              <button type="button" className="cs-btn primary" onClick={newApp}>
                {!appsFull && <Plus size={16} strokeWidth={2} />}
                <span>{appsFull ? "Upgrade to add apps" : "New app"}</span>
              </button>
            )}
          </div>
        </header>

        <main className="cs-content">
          <div className="cs-container">
            {section === "overview" && (
              <OverviewView
                apps={apps}
                connections={grouped}
                totalRequests={totalRequests}
                totalTokens={totalTokens}
                loading={appsQuery.isPending || connectionsQuery.isPending}
                onNewApp={newApp}
                onOpenApp={(id) => setNav({ tab: "apps", app: id, view: "integrate" })}
                onOpenApps={() => setNav({ tab: "apps" })}
                onOpenConnections={() => setNav({ tab: "connections" })}
              />
            )}

            {section === "apps" && !selectedApp && (
              <AppsTableView
                apps={apps}
                connections={grouped}
                loading={appsQuery.isPending}
                onNewApp={newApp}
                onOpenApp={(id, view = "integrate") => setNav({ tab: "apps", app: id, view })}
              />
            )}

            {section === "apps" && selectedApp && (
              <AppWorkspace
                app={selectedApp}
                tab={appTab}
                onTab={(view) => setNav({ tab: "apps", app: selectedApp.id, view })}
                availableProviders={availableProviders}
                connections={grouped.filter((item) => item.appId === selectedApp.id)}
                freshSecret={newSecret?.appId === selectedApp.id ? newSecret : null}
                onDismissSecret={() => setNewSecret(null)}
                onNewSecret={(next) => setNewSecret({ ...next, appId: next.id })}
                onDeleted={() => setNav({ tab: "apps", app: undefined })}
              />
            )}

            {section === "connections" && (
              <ConnectionsView
                apps={apps}
                connections={grouped}
                loading={connectionsQuery.isPending}
              />
            )}

            {section === "docs" && <ApiDocsView apps={apps} />}
            {section === "billing" && <BillingView />}

            <p className="cs-legal">
              <Disclaimer /> <Link to="/terms">Terms of Use</Link> and{" "}
              <Link to="/privacy">Privacy Policy</Link>.
            </p>
          </div>
        </main>
      </div>

      {creating && (
        <NewAppModal
          available={availableProviders}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            setNewSecret({
              appId: created.id,
              clientId: created.clientId,
              clientSecret: created.clientSecret,
            });
            setNav({ tab: "apps", app: created.id, view: "integrate" });
          }}
        />
      )}
    </div>
  );
}

function OverviewView(props: {
  apps: AppItem[];
  connections: GroupedConnection[];
  totalRequests: number;
  totalTokens: number;
  loading: boolean;
  onNewApp: () => void;
  onOpenApp: (id: string) => void;
  onOpenApps: () => void;
  onOpenConnections: () => void;
}) {
  const { apps, connections, totalRequests, totalTokens, loading, onNewApp, onOpenApp, onOpenApps, onOpenConnections } = props;
  const countFor = (appId: string) => connections.filter((c) => c.appId === appId).length;

  return (
    <div className="cs-stack-lg">
      <div className="cs-metrics" aria-label="Summary">
        <div className="cs-metric">
          <span className="cs-metric-label">Apps</span>
          <strong className="cs-metric-value">{fmtNum.format(apps.length)}</strong>
          <span className="cs-metric-sub">registered</span>
        </div>
        <div className="cs-metric">
          <span className="cs-metric-label">Connected users</span>
          <strong className="cs-metric-value">{fmtNum.format(connections.length)}</strong>
          <span className="cs-metric-sub">each one kept apart</span>
        </div>
        <div className="cs-metric">
          <span className="cs-metric-label">Requests</span>
          <strong className="cs-metric-value">{fmtNum.format(totalRequests)}</strong>
          <span className="cs-metric-sub">from connected users</span>
        </div>
        <div className="cs-metric">
          <span className="cs-metric-label">Tokens</span>
          <strong className="cs-metric-value">{fmtNum.format(totalTokens)}</strong>
          <span className="cs-metric-sub">input and output</span>
        </div>
      </div>

      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>Your apps</h2>
            <p>Open an app to copy its sign-in buttons or change its settings.</p>
          </div>
          {apps.length > 0 && (
            <button type="button" className="cs-btn ghost sm" onClick={onOpenApps}>
              Manage apps
            </button>
          )}
        </div>
        {loading ? (
          <p className="cs-empty">Loading apps…</p>
        ) : apps.length === 0 ? (
          <div className="cs-empty-box">
            <p>No apps yet. Create the first one to get a client_id and a secret.</p>
            <button type="button" className="cs-btn primary sm" onClick={onNewApp}>
              <Plus size={14} strokeWidth={2} />
              <span>Create your first app</span>
            </button>
          </div>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                <tr>
                  <th>App</th>
                  <th>Client ID</th>
                  <th>Providers</th>
                  <th className="num">Users</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {apps.map((app) => (
                  <tr key={app.id} className="is-clickable" onClick={() => onOpenApp(app.id)}>
                    <td>
                      <strong className="cs-cell-main">{app.name}</strong>
                      <span className="cs-cell-sub">{app.redirectUris[0]}</span>
                    </td>
                    <td className="mono">{app.clientId}</td>
                    <td>
                      <div className="cs-badges">
                        <ProviderBadges ids={app.providers} />
                      </div>
                    </td>
                    <td className="num">{fmtNum.format(countFor(app.id))}</td>
                    <td className="num">
                      <ChevronRight size={16} className="cs-muted-icon" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>Recent connections</h2>
            <p>People who signed in through one of your apps.</p>
          </div>
          {connections.length > 0 && (
            <button type="button" className="cs-btn ghost sm" onClick={onOpenConnections}>
              See all
            </button>
          )}
        </div>
        {connections.length === 0 ? (
          <p className="cs-empty">
            No one is connected yet. Add the button to your app and sign in as your first user.
          </p>
        ) : (
          <ConnectionsTable connections={connections.slice(0, 6)} compact />
        )}
      </section>
    </div>
  );
}

function AppsTableView(props: {
  apps: AppItem[];
  connections: GroupedConnection[];
  loading: boolean;
  onNewApp: () => void;
  onOpenApp: (id: string, view?: "integrate" | "settings" | "connections") => void;
}) {
  const { apps, connections, loading, onNewApp, onOpenApp } = props;
  const countFor = (appId: string) => connections.filter((c) => c.appId === appId).length;

  return (
    <section className="cs-panel">
      <div className="cs-panel-head">
        <div>
          <h2>Apps</h2>
          <p>Manage credentials, redirect addresses and the providers people can choose.</p>
        </div>
        <button type="button" className="cs-btn primary sm" onClick={onNewApp}>
          <Plus size={14} strokeWidth={2} />
          <span>New app</span>
        </button>
      </div>
      {loading ? (
        <p className="cs-empty">Loading…</p>
      ) : apps.length === 0 ? (
        <div className="cs-empty-box">
          <p>You haven’t created an app yet.</p>
          <button type="button" className="cs-btn primary sm" onClick={onNewApp}>
            <Plus size={14} strokeWidth={2} />
            <span>Create app</span>
          </button>
        </div>
      ) : (
        <div className="cs-table-wrap">
          <table className="cs-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Client ID</th>
                <th>Providers</th>
                <th className="num">Users</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr key={app.id}>
                  <td>
                    <button
                      type="button"
                      className="cs-row-link"
                      onClick={() => onOpenApp(app.id, "integrate")}
                    >
                      <strong className="cs-cell-main">{app.name}</strong>
                      <span className="cs-cell-sub">{app.redirectUris.join(", ")}</span>
                    </button>
                  </td>
                  <td className="mono">{app.clientId}</td>
                  <td>
                    <div className="cs-badges">
                      <ProviderBadges ids={app.providers} />
                    </div>
                  </td>
                  <td className="num">{fmtNum.format(countFor(app.id))}</td>
                  <td className="num">
                    <div className="cs-row-actions">
                      <button
                        type="button"
                        className="cs-btn ghost sm"
                        onClick={() => onOpenApp(app.id, "integrate")}
                      >
                        Integrate
                      </button>
                      <button
                        type="button"
                        className="cs-btn ghost sm"
                        onClick={() => onOpenApp(app.id, "settings")}
                      >
                        Settings
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AppWorkspace(props: {
  app: AppItem;
  tab: "integrate" | "settings" | "connections";
  onTab: (view: "integrate" | "settings" | "connections") => void;
  availableProviders: ProviderId[];
  connections: GroupedConnection[];
  freshSecret: { clientId: string; clientSecret: string } | null;
  onDismissSecret: () => void;
  onNewSecret: (next: { id: string; clientId: string; clientSecret: string }) => void;
  onDeleted: () => void;
}) {
  const { app, tab, onTab, availableProviders, connections, freshSecret, onDismissSecret, onNewSecret, onDeleted } = props;

  return (
    <div className="cs-stack-lg">
      {freshSecret && (
        <div className="cs-secret-banner" role="status">
          <div className="cs-secret-head">
            <div className="cs-secret-title">
              <KeyRound size={17} strokeWidth={1.8} />
              <strong>Save the client_secret now. You won’t see it again.</strong>
            </div>
            <button
              type="button"
              className="cs-icon-btn"
              onClick={onDismissSecret}
              aria-label="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
          <div className="cs-secret-rows">
            <div className="cs-kv">
              <span>client_id</span>
              <code>{freshSecret.clientId}</code>
              <CopyButton value={freshSecret.clientId} />
            </div>
            <div className="cs-kv">
              <span>client_secret</span>
              <code>{freshSecret.clientSecret}</code>
              <CopyButton value={freshSecret.clientSecret} />
            </div>
          </div>
        </div>
      )}

      <div className="cs-tabs" role="tablist">
        {(
          [
            ["integrate", "Integrate"],
            ["settings", "Settings"],
            ["connections", `Users (${connections.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`cs-tab ${tab === id ? "is-active" : ""}`}
            onClick={() => onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "integrate" && <AppIntegrateTab app={app} />}
      {tab === "settings" && (
        <AppSettingsTab
          app={app}
          available={availableProviders}
          onNewSecret={onNewSecret}
          onDeleted={onDeleted}
        />
      )}
      {tab === "connections" && (
        <section className="cs-panel">
          <div className="cs-panel-head">
            <div>
              <h2>People connected to {app.name}</h2>
              <p>
                Claude and Codex with the same email are one user. Other providers join when your server asks for a link_token.
              </p>
            </div>
          </div>
          {connections.length === 0 ? (
            <p className="cs-empty">No one has signed in to this app yet.</p>
          ) : (
            <ConnectionsTable connections={connections} hideApp />
          )}
        </section>
      )}
    </div>
  );
}

function SnippetBlock({ title, desc, code }: { title: string; desc?: string; code: string }) {
  return (
    <div className="cs-snippet">
      <div className="cs-snippet-head">
        <div>
          <h3>{title}</h3>
          {desc && <p>{desc}</p>}
        </div>
        <CopyButton value={code} />
      </div>
      <pre className="cs-code">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function AppIntegrateTab({ app }: { app: AppItem }) {
  const origin = location.origin;
  const link = (provider?: ProviderId) =>
    `${origin}/connect?client_id=${app.clientId}${provider ? `&provider=${provider}` : ""}`;
  const direct = app.providers.slice(0, NAMED);
  const rest = app.providers.slice(NAMED);
  const buttonsHtml = [
    ...direct.map((id) => `<a href="${link(id)}">Sign in with ${PROVIDERS[id].name}</a>`),
    ...(rest.length ? [`<!-- provider also takes: ${rest.join(", ")} -->`] : []),
    `<!-- Or one button that lets people choose -->\n<a href="${link()}">Connect my AI</a>`,
  ].join("\n");

  const tokenSnippet = `const res = await fetch("${SERVER}/oauth/token", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    grant_type: "authorization_code",
    client_id: "${app.clientId}",
    client_secret: process.env.AIUTH_CLIENT_SECRET,
    code,
  }),
});
const { access_token, connection_id, providers, user } = await res.json();
// user = { id, email, email_verified, name, username, plan, provider }`;

  const openaiSnippet = `import OpenAI from "openai";

const ai = new OpenAI({
  baseURL: "${SERVER}/v1",
  apiKey: process.env.AIUTH_CLIENT_SECRET,
  defaultHeaders: { "X-Connection-Id": user.id }, // same value as connection_id
});

// The models of every provider this person connected
const models = await ai.models.list();

// The model picks the provider. When two have the same one, write "provider/model"
const reply = await ai.chat.completions.create({
  model: models.data[0].id,
  messages: [{ role: "user", content: "Hello!" }],
});`;

  return (
    <div className="cs-stack-md">
      <SnippetBlock
        title="1. Add the sign-in buttons to your app"
        desc="People approve on the provider’s page and return to your registered redirect address. Send a random state value and check it when they come back."
        code={buttonsHtml}
      />
      <SnippetBlock
        title="2. In your callback, trade the code for the user"
        desc="Your redirect address receives ?code=... and your server trades it, with the client secret. Each code works once, for 5 minutes. Save connection_id with your user."
        code={tokenSnippet}
      />
      <SnippetBlock
        title="3. Call the user’s AI with any OpenAI SDK"
        desc="AI calls need your client secret, so make them from your server. The access_token only reads the profile, at GET /oauth/userinfo."
        code={openaiSnippet}
      />
    </div>
  );
}

function AppSettingsTab(props: {
  app: AppItem;
  available: ProviderId[];
  onNewSecret: (next: { id: string; clientId: string; clientSecret: string }) => void;
  onDeleted: () => void;
}) {
  const { app, available, onNewSecret, onDeleted } = props;
  const [name, setName] = useState(app.name);
  const [uris, setUris] = useState(app.redirectUris.join("\n"));
  const [selected, setSelected] = useState<ProviderId[]>(app.providers);

  useEffect(() => {
    setName(app.name);
    setUris(app.redirectUris.join("\n"));
    setSelected(app.providers);
  }, [app.id, app.name, app.redirectUris.join("\n"), app.providers.join(",")]);

  const update = useMutation(
    trpc.apps.update.mutationOptions({
      onSuccess: () => {
        toast.success("Settings saved.");
        return refresh();
      },
      onError: failed,
    }),
  );
  const rotate = useMutation(
    trpc.apps.rotateSecret.mutationOptions({
      onSuccess: (next) => {
        toast.success("New secret created.");
        onNewSecret(next);
      },
      onError: failed,
    }),
  );
  const remove = useMutation(
    trpc.apps.remove.mutationOptions({
      onSuccess: () => {
        toast.success("App deleted.");
        onDeleted();
        return refresh();
      },
      onError: failed,
    }),
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const redirectUris = uris
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (name.trim().length < 2 || redirectUris.length === 0) {
      toast.error("Enter a name and at least one redirect address.");
      return;
    }
    update.mutate({ id: app.id, name: name.trim(), redirectUris, providers: selected });
  };

  return (
    <div className="cs-stack-md">
      <form className="cs-panel cs-form" onSubmit={submit} noValidate>
        <div className="cs-panel-head">
          <div>
            <h2>General</h2>
            <p>What people see when they sign in, and where they return to.</p>
          </div>
        </div>

        <div className="cs-form-body">
          <label className="cs-field">
            <span>App name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          </label>

          <label className="cs-field">
            <span>Redirect addresses, one per line</span>
            <textarea rows={3} value={uris} onChange={(e) => setUris(e.target.value)} />
            <small>They must match exactly. Use HTTPS, or HTTP on localhost.</small>
          </label>

          <ProviderPicker available={available} selected={selected} onChange={setSelected} />

          <div className="cs-form-actions">
            <button type="submit" className="cs-btn primary" disabled={update.isPending}>
              {update.isPending ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      </form>

      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>Client secret</h2>
            <p>Lost it, or it may have leaked? The old one stops working at once. Users stay connected.</p>
          </div>
          <ConfirmButton
            label="Create new secret"
            sure="Replace the old one?"
            busy={rotate.isPending}
            onConfirm={() => rotate.mutate({ id: app.id })}
          />
        </div>
      </section>

      <section className="cs-panel is-danger">
        <div className="cs-panel-head">
          <div>
            <h2>Delete app</h2>
            <p>
              Signs out everyone who uses this app and deletes their containers.
            </p>
          </div>
          <ConfirmButton
            label="Delete app"
            sure="Delete it for good?"
            busy={remove.isPending}
            danger
            onConfirm={() => remove.mutate({ id: app.id })}
          />
        </div>
      </section>
    </div>
  );
}

function ConnectionsView(props: {
  apps: AppItem[];
  connections: GroupedConnection[];
  loading: boolean;
}) {
  const { apps, connections, loading } = props;
  const [query, setQuery] = useState("");
  const [appFilter, setAppFilter] = useState("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return connections.filter((row) => {
      if (appFilter !== "all" && row.appId !== appFilter) return false;
      if (!q) return true;
      return (
        row.displayName.toLowerCase().includes(q) ||
        (row.email ?? "").toLowerCase().includes(q) ||
        row.connectionId.toLowerCase().includes(q) ||
        row.appName.toLowerCase().includes(q)
      );
    });
  }, [connections, query, appFilter]);

  return (
    <section className="cs-panel">
      <div className="cs-panel-head">
        <div>
          <h2>Connected users</h2>
          <p>
            Each person counts once in each app, however many providers they connect.
          </p>
        </div>
        <div className="cs-filters">
          <label className="cs-search">
            <Search size={14} strokeWidth={1.8} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search email or ID"
              aria-label="Search connections"
            />
          </label>
          <select
            className="cs-select"
            value={appFilter}
            onChange={(e) => setAppFilter(e.target.value)}
            aria-label="Filter by app"
          >
            <option value="all">All apps</option>
            {apps.map((app) => (
              <option key={app.id} value={app.id}>
                {app.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <p className="cs-empty">Loading connections…</p>
      ) : filtered.length === 0 ? (
        <p className="cs-empty">No connections match.</p>
      ) : (
        <ConnectionsTable connections={filtered} />
      )}
    </section>
  );
}

function ConnectionsTable(props: {
  connections: GroupedConnection[];
  hideApp?: boolean;
  compact?: boolean;
}) {
  const { connections, hideApp, compact } = props;
  const revoke = useMutation(
    trpc.apps.revokeConnection.mutationOptions({
      onSuccess: () => {
        toast.success("Access updated.");
        return refresh();
      },
      onError: failed,
    }),
  );

  return (
    <div className="cs-table-wrap">
      <table className="cs-table">
        <thead>
          <tr>
            <th>User</th>
            {!hideApp && <th>App</th>}
            <th>Providers</th>
            <th className="num">Requests</th>
            <th className="num">Tokens</th>
            {!compact && <th className="num">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {connections.map((row) => (
            <tr key={row.key}>
              <td>
                <div className="cs-person">
                  <span className="cs-avatar sm" aria-hidden="true">
                    {row.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <strong className="cs-cell-main">
                      {row.displayName}
                      {row.plan && <span className="cs-plan">{row.plan}</span>}
                    </strong>
                    <span className="cs-cell-sub">
                      {row.email ?? row.connectionId}
                      {row.lastUsedAt && ` · ${fmtDate.format(new Date(row.lastUsedAt))}`}
                    </span>
                  </div>
                </div>
              </td>
              {!hideApp && <td>{row.appName}</td>}
              <td>
                <div className="cs-badges">
                  {row.items.map((item) => (
                    <ProviderBadge key={item.id} id={item.provider} />
                  ))}
                  <span className="cs-container-tag">Isolated</span>
                </div>
              </td>
              <td className="num">{fmtNum.format(row.requests)}</td>
              <td className="num">{fmtNum.format(row.tokens)}</td>
              {!compact && (
                <td className="num">
                  <div className="cs-row-actions">
                    {row.items.length > 1 &&
                      row.items.map((item) => (
                        <ConfirmButton
                          key={item.id}
                          label={`Sign out ${PROVIDERS[item.provider].name}`}
                          sure="Confirm?"
                          busy={revoke.isPending}
                          onConfirm={() => revoke.mutate({ id: item.id })}
                        />
                      ))}
                    <ConfirmButton
                      label={row.items.length > 1 ? "Revoke all" : "Revoke"}
                      sure="Sign out and delete?"
                      busy={revoke.isPending}
                      danger
                      onConfirm={() => revoke.mutate({ connectionId: row.connectionId })}
                    />
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ApiDocsView({ apps }: { apps: AppItem[] }) {
  const [appId, setAppId] = useState(apps[0]?.id ?? "");
  const chosen = apps.find((a) => a.id === appId) ?? apps[0];
  const cid = chosen?.clientId ?? "app_YOUR_CLIENT_ID";

  const endpoints = [
    ["GET", `${SERVER}/oauth/authorize?client_id=${cid}&provider=claude`, "Starts the sign-in. Also takes redirect_uri, state, code_challenge (S256) and link_token. Without provider, people choose."],
    ["POST", `${SERVER}/oauth/token`, "Trades the code, with your client secret, for access_token, connection_id and the user."],
    ["POST", `${SERVER}/oauth/link`, "Takes your client secret and a connection_id, and returns a link_token for 10 minutes. Send it to /oauth/authorize to add a provider to someone who already signed in."],
    ["GET", `${SERVER}/oauth/userinfo`, "Returns the profile. Takes the access_token, or your secret and X-Connection-Id."],
    ["GET", `${SERVER}/v1/models`, "Lists the models this user connected. Needs your secret and X-Connection-Id."],
    ["POST", `${SERVER}/v1/chat/completions`, "OpenAI-compatible chat with streaming. Needs your secret and X-Connection-Id."],
    ["POST", `${SERVER}/oauth/revoke`, "Signs out one provider, or the whole connection, and deletes its container."],
    ["GET", `${SERVER}/.well-known/oauth-authorization-server`, "Lets OAuth libraries find the addresses above."],
  ] as const;

  return (
    <div className="cs-stack-lg">
      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>Endpoints</h2>
            <p>Standard OAuth 2.0 with PKCE, served at {SERVER}.</p>
          </div>
          {apps.length > 1 && (
            <select
              className="cs-select"
              value={chosen?.id ?? ""}
              onChange={(e) => setAppId(e.target.value)}
              aria-label="Choose the example app"
            >
              {apps.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="cs-table-wrap">
          <table className="cs-table">
            <thead>
              <tr>
                <th>Method</th>
                <th>Address</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              {endpoints.map(([method, url, desc]) => (
                <tr key={url}>
                  <td>
                    <span className={`cs-method is-${method.toLowerCase()}`}>{method}</span>
                  </td>
                  <td className="mono">{url}</td>
                  <td className="cs-cell-desc">{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>Provider names</h2>
            <p>
              What <code>provider</code> takes. An app only offers the ones chosen in its settings.
              Only Claude and Codex prove whose email it is: with the others, <code>email_verified</code>{" "}
              is false, so don’t match accounts by email.
            </p>
          </div>
        </div>
        <ul className="cs-names">
          {PROVIDER_IDS.map((id) => (
            <li key={id}>
              <ProviderLogo id={id} size={18} />
              <code>{id}</code>
              <span>{PROVIDERS[id].cli}</span>
            </li>
          ))}
        </ul>
      </section>

      <SnippetBlock
        title="Read a user’s profile"
        desc="Use the client secret with X-Connection-Id, or only the access_token."
        code={`curl ${SERVER}/oauth/userinfo \\\n  -H "Authorization: Bearer $CLIENT_SECRET" \\\n  -H "X-Connection-Id: con_..."\n\n# {\n#   "sub": "con_...",\n#   "id": "con_...",\n#   "email": "ana@gmail.com",\n#   "email_verified": true,\n#   "name": "ana",\n#   "username": "ana",\n#   "plan": "pro",\n#   "provider": "claude",\n#   "providers": ["claude", "codex"]\n# }`}
      />
    </div>
  );
}

function NewAppModal(props: {
  available: ProviderId[];
  onClose: () => void;
  onCreated: (created: { id: string; clientId: string; clientSecret: string }) => void;
}) {
  const { available, onClose, onCreated } = props;
  const [name, setName] = useState("");
  const [uri, setUri] = useState("");
  const [selected, setSelected] = useState<ProviderId[]>(
    DEFAULT_PROVIDERS.filter((id) => available.includes(id)),
  );

  const create = useMutation(
    trpc.apps.create.mutationOptions({
      onSuccess: (created) => {
        void refresh();
        track("app_created", { providers: selected.join(",") });
        onCreated(created);
      },
      onError: failed,
    }),
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim().length < 2 || !uri.trim()) {
      toast.error("Enter a name and a redirect address.");
      return;
    }
    create.mutate({ name: name.trim(), redirectUris: [uri.trim()], providers: selected });
  };

  return (
    <div className="cs-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-app-title">
      <form className="cs-modal" onSubmit={submit} noValidate>
        <div className="cs-modal-head">
          <h2 id="new-app-title">New app</h2>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="cs-modal-body">
          <label className="cs-field">
            <span>App name</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              placeholder="My SaaS"
            />
          </label>

          <label className="cs-field">
            <span>Redirect address (callback)</span>
            <input
              type="url"
              value={uri}
              onChange={(e) => setUri(e.target.value)}
              placeholder="http://localhost:3002/callback"
            />
          </label>

          <ProviderPicker available={available} selected={selected} onChange={setSelected} />
        </div>

        <div className="cs-modal-foot">
          <button type="button" className="cs-btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="cs-btn primary" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create app"}
          </button>
        </div>
      </form>
    </div>
  );
}
