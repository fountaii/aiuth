/**
 * Every AI account that aiuth can sign people in with. This is plain data, with no server code, so
 * the website reads it too. How each CLI runs is in `sandbox/agents.ts`.
 *
 * Claude and Codex are always there. The others are options: whoever runs aiuth turns them on with
 * SANDBOX_PROVIDERS, and then each app chooses which ones to offer.
 */

/**
 * - `account`: Claude and Codex, which also sign in by redirect on localhost.
 * - `device`: a page of the provider that shows, or asks for, a one-time code.
 * - `link`: a page of the provider where one click is enough.
 * - `code`: a page of the provider that gives a code to paste back here.
 * - `key`: the CLI has no sign-in that works on a server, so the person pastes an API key.
 */
export type SignIn = "account" | "device" | "link" | "code" | "key";

type Entry = {
  /** What a button says after "Continue with". */
  name: string;
  /** The program that signs in and answers. */
  cli: string;
  vendor: string;
  /** `vendor`: an AI company's own CLI. `open`: an open source agent that works with many models. */
  kind: "vendor" | "open";
  signIn: SignIn;
  /** Whose account the person needs, said the way that provider says it. */
  account: string;
  /**
   * `stable`: the tests hold a conversation with this CLI, and attack it. `preview`: it only starts
   * with a real account, so the tests stop at the sign-in page.
   */
  stage: "stable" | "preview";
  /** Where to create the key, for `signIn: "key"`. */
  key?: { from: string; url: string; hint: string };
  /** Its makers stopped working on it. The version we install still answers. */
  retired?: true;
  site: string;
};

export const CATALOG = {
  claude: {
    name: "Claude",
    cli: "Claude Code",
    vendor: "Anthropic",
    kind: "vendor",
    signIn: "account",
    account: "Claude",
    stage: "stable",
    site: "https://claude.com/claude-code",
  },
  codex: {
    name: "Codex",
    cli: "Codex CLI",
    vendor: "OpenAI",
    kind: "vendor",
    signIn: "account",
    account: "ChatGPT",
    stage: "stable",
    site: "https://openai.com/codex",
  },
  antigravity: {
    name: "Antigravity",
    cli: "Antigravity CLI",
    vendor: "Google",
    kind: "vendor",
    signIn: "code",
    account: "Google",
    stage: "stable",
    site: "https://antigravity.google",
  },
  copilot: {
    name: "GitHub Copilot",
    cli: "GitHub Copilot CLI",
    vendor: "GitHub",
    kind: "vendor",
    signIn: "device",
    account: "GitHub",
    stage: "stable",
    site: "https://github.com/features/copilot/cli",
  },
  grok: {
    name: "Grok",
    cli: "Grok Build",
    vendor: "xAI",
    kind: "vendor",
    signIn: "device",
    account: "xAI",
    stage: "stable",
    site: "https://x.ai",
  },
  kimi: {
    name: "Kimi",
    cli: "Kimi Code CLI",
    vendor: "Moonshot AI",
    kind: "vendor",
    signIn: "device",
    account: "Kimi",
    stage: "stable",
    site: "https://www.kimi.ai/code",
  },
  qwen: {
    name: "Qwen",
    cli: "Qwen Code",
    vendor: "Alibaba",
    kind: "vendor",
    signIn: "key",
    account: "Alibaba Cloud",
    stage: "stable",
    key: {
      from: "Alibaba Cloud Model Studio",
      url: "https://modelstudio.console.alibabacloud.com/",
      hint: "The key of a Coding Plan, which starts with sk-sp-",
    },
    site: "https://github.com/QwenLM/qwen-code",
  },
  minimax: {
    name: "MiniMax",
    cli: "MiniMax Code",
    vendor: "MiniMax",
    kind: "vendor",
    signIn: "device",
    account: "MiniMax",
    stage: "stable",
    site: "https://www.minimax.io",
  },
  mimo: {
    name: "MiMo",
    cli: "MiMo Code",
    vendor: "Xiaomi",
    kind: "vendor",
    signIn: "code",
    account: "Xiaomi MiMo",
    stage: "stable",
    site: "https://platform.xiaomimimo.com",
  },
  mistral: {
    name: "Mistral",
    cli: "Mistral Vibe",
    vendor: "Mistral AI",
    kind: "vendor",
    signIn: "key",
    account: "Mistral",
    stage: "stable",
    key: {
      from: "Mistral AI Studio",
      url: "https://console.mistral.ai/api-keys",
      hint: "An API key of your Mistral workspace",
    },
    site: "https://mistral.ai/products/vibe",
  },
  codebuddy: {
    name: "CodeBuddy",
    cli: "CodeBuddy Code",
    vendor: "Tencent",
    kind: "vendor",
    signIn: "link",
    account: "CodeBuddy",
    stage: "stable",
    site: "https://www.codebuddy.ai",
  },
  kiro: {
    name: "Kiro",
    cli: "Kiro CLI",
    vendor: "AWS",
    kind: "vendor",
    signIn: "device",
    account: "AWS Builder ID",
    stage: "preview",
    site: "https://kiro.dev",
  },
  qoder: {
    name: "Qoder",
    cli: "Qoder CLI",
    vendor: "Qoder",
    kind: "vendor",
    signIn: "link",
    account: "Qoder",
    stage: "preview",
    site: "https://qoder.com",
  },
  devin: {
    name: "Devin",
    cli: "Devin CLI",
    vendor: "Cognition",
    kind: "vendor",
    signIn: "code",
    account: "Devin",
    stage: "preview",
    site: "https://devin.ai",
  },
  droid: {
    name: "Factory",
    cli: "Factory Droid",
    vendor: "Factory",
    kind: "vendor",
    signIn: "device",
    account: "Factory",
    stage: "preview",
    site: "https://factory.ai",
  },
  auggie: {
    name: "Augment",
    cli: "Auggie CLI",
    vendor: "Augment Code",
    kind: "vendor",
    signIn: "code",
    account: "Augment",
    stage: "preview",
    site: "https://www.augmentcode.com",
  },
  amp: {
    name: "Amp",
    cli: "Amp CLI",
    vendor: "Amp",
    kind: "vendor",
    signIn: "device",
    account: "Amp",
    stage: "preview",
    site: "https://ampcode.com",
  },
  deepseek: {
    name: "DeepSeek",
    cli: "DeepSeek Harness",
    vendor: "DeepSeek",
    kind: "vendor",
    signIn: "key",
    account: "DeepSeek",
    stage: "stable",
    key: { from: "DeepSeek", url: "https://platform.deepseek.com/api_keys", hint: "Starts with sk-" },
    site: "https://www.deepseek.com",
  },
  opencode: {
    name: "OpenCode",
    cli: "OpenCode",
    vendor: "Anomaly",
    kind: "open",
    signIn: "device",
    account: "OpenCode",
    stage: "stable",
    site: "https://opencode.ai",
  },
  cline: {
    name: "Cline",
    cli: "Cline CLI",
    vendor: "Cline",
    kind: "open",
    signIn: "device",
    account: "Cline",
    stage: "stable",
    site: "https://cline.bot",
  },
  crush: {
    name: "Crush",
    cli: "Crush",
    vendor: "Charm",
    kind: "open",
    signIn: "device",
    account: "Charm Hyper",
    stage: "stable",
    site: "https://charm.land",
  },
  hermes: {
    name: "Hermes",
    cli: "Hermes Agent",
    vendor: "Nous Research",
    kind: "open",
    signIn: "device",
    account: "Nous Portal",
    stage: "stable",
    site: "https://nousresearch.com",
  },
  ollama: {
    name: "Ollama",
    cli: "Ollama",
    vendor: "Ollama",
    kind: "open",
    signIn: "link",
    account: "Ollama",
    stage: "preview",
    site: "https://ollama.com",
  },
  pi: {
    name: "Pi",
    cli: "Pi",
    vendor: "Mario Zechner",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    site: "https://pi.dev",
  },
  goose: {
    name: "Goose",
    cli: "Goose",
    vendor: "Block",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    site: "https://goose-docs.ai",
  },
  llm: {
    name: "LLM",
    cli: "LLM",
    vendor: "Simon Willison",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    site: "https://llm.datasette.io",
  },
  openclaw: {
    name: "OpenClaw",
    cli: "OpenClaw",
    vendor: "OpenClaw",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    site: "https://openclaw.ai",
  },
  openhands: {
    name: "OpenHands",
    cli: "OpenHands Agent Canvas",
    vendor: "OpenHands",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    site: "https://openhands.dev",
  },
  aider: {
    name: "Aider",
    cli: "Aider",
    vendor: "Paul Gauthier",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    site: "https://aider.chat",
  },
  continue: {
    name: "Continue",
    cli: "Continue CLI",
    vendor: "Continue",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    retired: true,
    site: "https://continue.dev",
  },
  roo: {
    name: "Roo Code",
    cli: "Roo Code CLI",
    vendor: "Roo Code",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    retired: true,
    site: "https://roocode.com",
  },
  plandex: {
    name: "Plandex",
    cli: "Plandex",
    vendor: "Plandex",
    kind: "open",
    signIn: "key",
    account: "OpenRouter",
    stage: "stable",
    key: { from: "OpenRouter", url: "https://openrouter.ai/settings/keys", hint: "Starts with sk-or-" },
    retired: true,
    site: "https://plandex.ai",
  },
} as const satisfies Record<string, Entry>;

export type ProviderId = keyof typeof CATALOG;
export type ProviderInfo = Entry & { id: ProviderId };

export const PROVIDER_IDS = Object.keys(CATALOG) as [ProviderId, ...ProviderId[]];
/** What every installation has, and what an app offers when it doesn't choose. */
export const DEFAULT_PROVIDERS = ["claude", "codex"] as const satisfies ProviderId[];

export const isProviderId = (id: string): id is ProviderId => Object.hasOwn(CATALOG, id);
export const providerInfo = (id: ProviderId): ProviderInfo => ({ id, ...CATALOG[id] });
