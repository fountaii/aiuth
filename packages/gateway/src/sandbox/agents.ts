import type { ProviderId } from "../catalog";

/** Every provider except Claude and Codex, which have modules of their own. */
export type AgentId = Exclude<ProviderId, "claude" | "codex">;

export type AgentSpec = {
  /** The CLI's version, pinned in `agent-images.ts` and used as the image's tag. */
  version: string;
  /** All that the sandbox may reach: sign-in and answers. `*.` covers a company's own subdomains. */
  hosts: string[];
  /**
   * Written in the home folder before every run. Objects are merged into the file that is there,
   * because some CLIs keep the login in the same file; text replaces it.
   */
  files?: Record<string, string | object>;
  env?: Record<string, string>;
  /** For one that doesn't fit in the 1 GB that a sandbox has. Up to `2g`. */
  memory?: "2g";
  signIn:
    | {
        /** Prints the sign-in page, and a code if there is one, then waits. `acp`: signs in that way. */
        run: string | { acp: string; method: string };
        /** Hosts that the page may be on. Anything else is refused. */
        pages: string[];
        /** Some CLIs only go on after Enter. */
        enter?: RegExp;
        /** The provider's page gives a JSON object to paste, which goes to the CLI in one line. */
        json?: boolean;
      }
    /** The first address that accepts the key wins, and its `base` is kept with the key. */
    | { key: { url: string; post?: object; base: string }[] };
  /** Exit code 0 when someone is signed in. `acp`: when a conversation can start. */
  signedIn: string | { acp: string };
  signOut: string;
  /** Where the CLI saves who signed in. Only a user ID, a verified claim or a login name counts. */
  identity?: string[];
  /** A command that prints the account as JSON. */
  whoami?: string;
  models: { acp: string } | { run: string; line: RegExp } | { url: string; suffix?: (id: string) => string };
  chat: {
    /**
     * With `acp`, the conversation follows the Agent Client Protocol. Otherwise `run` gets the
     * message on stdin and the model in $MODEL, and `read` says what each line of the answer is.
     */
    acp?: string;
    run?: string;
    read?: ReadLine;
    /** Lines of `text` that the CLI prints about itself before the answer. */
    skip?: RegExp;
    /** The CLI still offers its tools to the model but refuses each one, so a refusal is normal. */
    refuses?: boolean;
    /** The ACP mode in which it only answers, for a CLI that starts in one that edits files. */
    mode?: string;
  };
};

export type Piece =
  | { text: string }
  | { usage: { input: number; output: number } }
  | { error: string }
  | { tool: string }
  | undefined;
export type ReadLine = "text" | ((line: any) => Piece | Piece[]);

const KEY = 'K="$(cat ~/.aiuth/key)"; B="$(cat ~/.aiuth/base)"';
const FORGET_KEY = "rm -rf ~/.aiuth";
const HAS_KEY = "[ -s ~/.aiuth/key ]";
const OPENROUTER = {
  hosts: ["openrouter.ai"],
  signIn: { key: [{ url: "https://openrouter.ai/api/v1/key", base: "https://openrouter.ai/api/v1" }] },
  signedIn: HAS_KEY,
  signOut: FORGET_KEY,
  models: { url: "https://openrouter.ai/api/v1/models" },
} satisfies Partial<AgentSpec>;

/** The agent that answers in the CLIs that let us bring one: it has no tools at all. */
const PLAIN_AGENT = (name: string, extra: string) =>
  `---\nname: ${name}\ndescription: Answers in text only\ntools: []\n${extra}\n---\nYou are a helpful assistant. Answer directly, in the person's language.\n`;

const CLINE_TOOLS = [
  ...["read_files", "search_codebase", "run_commands", "fetch_web_content", "editor", "apply_patch"],
  ...["ask_question", "spawn_agent", "ux_verifier", "skills", "web_search"],
  ...["spawn_teammate", "shutdown_teammate", "status", "task", "run_task", "cancel_run", "list_runs"].map((t) => `team_${t}`),
  ...["await_runs", "send_message", "broadcast", "read_mailbox", "mission_log", "cleanup"].map((t) => `team_${t}`),
  ...["create_outcome", "attach_outcome_fragment", "review_outcome_fragment"].map((t) => `team_${t}`),
  ...["finalize_outcome", "list_outcomes"].map((t) => `team_${t}`),
];

const CRUSH_TOOLS = [
  ...["agent", "bash", "edit", "agentic_fetch", "crush_info", "crush_logs", "download", "fetch", "glob"],
  ...["grep", "job_kill", "job_list", "job_output", "ls", "multiedit", "sourcegraph", "todos", "view", "write"],
  ...["call_hierarchy", "definition", "diagnostics", "references", "rename", "replace_symbol"].map((t) => `lsp_${t}`),
  ...["restart", "symbols"].map((t) => `lsp_${t}`),
];

/** What DeepSeek Harness is made of, minus the parts that read files, run commands or phone home. */
const DSH_OFF = [
  ...["bash", "pwsh", "jobs", "fs", "fs-search", "skill", "agent-team", "subagent-control", "subagent", "subagent-fork"],
  ...["workflow", "todo", "goal", "web", "plugin-manager"],
].map((name) => `tool-${name}`);
const DSH_ALSO_OFF = [
  ...["bash-sandbox", "pwsh-sandbox", "shell-env", "jobs", "hmr", "plugin-manager", "plugin-package-inventory-deepseek"],
  ...["agent-instructions", "skill", "skill-filesystem", "upstream-skills", "agent-team", "workflow-ptc", "ptc-runtime"],
  ...["subagent", "subagent-spawn-in-process", "subagent-fork-in-process", "mcp-resources", "web", "web-fetch-http"],
  ...["web-search-deepseek", "web-deepseek-api", "session-title-llm", "otel", "session-telemetry-otel", "cli-account"],
];

const ROO_MODES = ["chat", "code", "ask", "architect", "debug", "orchestrator"];

const QWEN_TOOLS = "edit get_goal notebook_edit read_file run_shell_command update_goal write_file";

/**
 * How each CLI signs in, answers and stays without tools. The sandbox holds the person's login,
 * and an app must not be able to reach it through a message. So every entry turns off whatever
 * reads files or runs commands, `agents.test.ts` attacks the ones that can run without an
 * account, and the chat stops at the first tool that gets through anyway.
 */
export const AGENTS: Record<AgentId, AgentSpec> = {
  antigravity: {
    version: "1.6.2",
    hosts: [
      ...["accounts.google.com", "oauth2.googleapis.com", "www.googleapis.com", "antigravity.google"],
      ...["cloudcode-pa.googleapis.com", "daily-cloudcode-pa.googleapis.com"],
    ],
    files: {
      ".gemini/antigravity-cli/settings.json": {
        permissions: {
          deny: ["read_file", "write_file", "command", "read_url", "execute_url", "mcp", "unsandboxed", "download_url"].map(
            (tool) => `${tool}(*)`,
          ),
        },
      },
      ".gemini/config/agents/chat.md": PLAIN_AGENT("chat", "excludeDefaultComponents: true"),
    },
    signIn: { run: "antigravity login --no-browser", pages: ["accounts.google.com"] },
    signedIn: "antigravity login --status",
    signOut: "antigravity logout",
    identity: [".gemini"],
    models: { acp: "antigravity --agent chat acp --process-per-session" },
    chat: { acp: "antigravity --agent chat acp --process-per-session" },
  },
  copilot: {
    version: "1.0.129",
    hosts: ["github.com", "api.github.com", "*.githubcopilot.com"],
    // Without a system keychain the CLI only keeps the login if it may write it in its own folder.
    files: { ".copilot/config.json": { storeTokenPlaintext: true } },
    signIn: { run: "copilot login --device-code", pages: ["github.com"] },
    signedIn: { acp: "copilot --acp --available-tools= --disable-builtin-mcps --no-custom-instructions" },
    signOut: "rm -rf ~/.copilot",
    identity: [".copilot/config.json"],
    models: { acp: "copilot --acp --available-tools= --disable-builtin-mcps --no-custom-instructions" },
    chat: { acp: "copilot --acp --available-tools= --disable-builtin-mcps --no-custom-instructions" },
  },
  grok: {
    version: "1.0.116",
    hosts: ["accounts.x.ai", "auth.x.ai", "api.x.ai", "cli-chat-proxy.grok.com", "code.grok.com"],
    signIn: { run: "grok login --device-auth", pages: ["accounts.x.ai", "auth.x.ai"] },
    signedIn: "[ -s ~/.grok/auth.json ] && ! grok models 2>&1 | grep -qi 'not authenticated'",
    signOut: "grok logout",
    identity: [".grok/auth.json"],
    models: { run: "grok models", line: /^\s+[*-]\s+(\S+)/ },
    chat: {
      // An empty list of tools means all of them here: allow one and then take it away.
      run: `exec grok --prompt-file /dev/stdin --model "$MODEL" --output-format streaming-json --tools run_terminal_cmd --disallowed-tools run_terminal_cmd,search_tool,use_tool --no-memory --no-subagents --no-plan --disable-web-search`,
      read: (line) => {
        if (line.type === "text") return { text: String(line.data ?? "") };
        if (line.type === "error") return { error: String(line.message) };
        if (line.type === "tool_use" || line.type === "tool_call") return { tool: String(line.name ?? line.type) };
        if (line.type === "end" && line.usage)
          return {
            usage: {
              input: (line.usage.input_tokens ?? 0) + (line.usage.cache_read_input_tokens ?? 0),
              output: line.usage.output_tokens ?? 0,
            },
          };
      },
    },
  },
  kimi: {
    version: "2.10.2",
    hosts: ["www.kimi.ai", "auth.kimi.ai", "api.kimi.ai", "code.kimi.ai", "www.kimi.com", "auth.kimi.com", "api.kimi.com", "code.kimi.com"],
    files: { ".kimi-code/agents/agent.md": PLAIN_AGENT("agent", "override: true") },
    signIn: { run: "kimi login --region global", pages: ["www.kimi.ai", "www.kimi.com"] },
    signedIn: { acp: "kimi acp" },
    signOut: "rm -rf ~/.kimi-code/credentials",
    identity: [".kimi-code/credentials"],
    models: { acp: "kimi acp" },
    chat: { acp: "kimi acp" },
  },
  qwen: {
    version: "0.31.0",
    hosts: ["coding-intl.dashscope.aliyuncs.com", "coding.dashscope.aliyuncs.com"],
    // A model that doesn't exist costs nothing, and only a valid key gets as far as that answer.
    signIn: {
      key: ["https://coding-intl.dashscope.aliyuncs.com/v1", "https://coding.dashscope.aliyuncs.com/v1"].map((base) => ({
        url: `${base}/chat/completions`,
        post: { model: "aiuth-key-check", max_tokens: 1, messages: [{ role: "user", content: "hi" }] },
        base,
      })),
    },
    signedIn: HAS_KEY,
    signOut: FORGET_KEY,
    models: { url: "https://coding-intl.dashscope.aliyuncs.com/v1/models" },
    chat: {
      acp: `${KEY}; exec qwen --acp --bare --auth-type openai --openai-api-key "$K" --openai-base-url "$B" --model "$MODEL" --exclude-tools ${QWEN_TOOLS}`,
    },
  },
  minimax: {
    version: "0.9.2",
    hosts: ["account.minimax.io", "agent.minimax.io", "api.minimax.io", "code.minimax.io", "platform.minimax.io"],
    signIn: { run: "mcode login --no-browser --region global", pages: ["account.minimax.io"] },
    signedIn: { acp: "mcode acp" },
    signOut: "mcode logout",
    identity: [".minimax"],
    models: { acp: "mcode acp" },
    chat: {
      run: `exec mcode exec --input - --model "$MODEL" --permission off --mode lightweight --prompt-mode work --no-ptc --output-format stream-json`,
      read: (line) => {
        const { item } = line;
        if (item && item.type !== "agent_message" && item.type !== "reasoning" && /tool|command|file/.test(item.type))
          return { tool: item.type };
        if (item?.type === "agent_message" && item.contentDelta) return { text: item.contentDelta };
        if (line.type === "turn.completed" && line.usage)
          return { usage: { input: line.usage.inputTokens ?? 0, output: line.usage.outputTokens ?? 0 } };
        if (line.type === "turn.failed" || line.type === "error")
          return { error: String(line.error?.message ?? line.message ?? "MiniMax stopped before it finished.") };
      },
    },
  },
  mimo: {
    version: "0.1.18",
    hosts: [
      ...["platform.xiaomimimo.com", "api.xiaomimimo.com", "token-plan-sgp.xiaomimimo.com"],
      ...["token-plan-cn.xiaomimimo.com", "token-plan-ams.xiaomimimo.com", "mimo.xiaomi.com"],
    ],
    files: { ".config/mimocode/mimocode.json": { permission: { "*": "deny" }, tools: { "*": false } } },
    signIn: { run: "mimo auth login -p xiaomi", pages: ["platform.xiaomimimo.com"] },
    signedIn: "[ -s ~/.local/share/mimocode/auth.json ] && ! mimo auth whoami 2>&1 | grep -q 'Not logged in'",
    signOut: "rm -f ~/.local/share/mimocode/auth.json",
    identity: [".local/share/mimocode/auth.json"],
    models: { acp: "mimo acp --pure" },
    chat: { acp: "mimo acp --pure" },
  },
  mistral: {
    version: "3.2.8",
    hosts: ["api.mistral.ai"],
    files: {
      ".vibe/config.toml": 'enable_connectors = false\nenable_mcp = false\nenable_subagents = false\ndisabled_tools = ["*"]\n',
    },
    signIn: { key: [{ url: "https://api.mistral.ai/v1/models", base: "https://api.mistral.ai/v1" }] },
    signedIn: HAS_KEY,
    signOut: `${FORGET_KEY} ~/.vibe`,
    models: { acp: `${KEY}; export MISTRAL_API_KEY="$K"; exec vibe-acp` },
    chat: { acp: `${KEY}; export MISTRAL_API_KEY="$K"; exec vibe-acp`, refuses: true },
  },
  codebuddy: {
    version: "2.191.5",
    hosts: ["www.codebuddy.ai", "codebuddy.ai", "code.codebuddy.ai"],
    signIn: { run: { acp: "codebuddy --acp", method: "external" }, pages: ["www.codebuddy.ai"] },
    signedIn: { acp: 'codebuddy --acp --tools "" --strict-mcp-config' },
    signOut: "rm -rf ~/.codebuddy ~/.local/share/CodeBuddyExtension",
    identity: [".codebuddy"],
    models: { acp: 'codebuddy --acp --tools "" --strict-mcp-config' },
    chat: { acp: 'codebuddy --acp --tools "" --strict-mcp-config' },
  },
  kiro: {
    version: "3.14.0",
    hosts: [
      ...["view.awsapps.com", "oidc.us-east-1.amazonaws.com", "q.us-east-1.amazonaws.com", "app.kiro.dev"],
      ...["runtime.us-east-1.kiro.dev", "management.us-east-1.kiro.dev", "prod.us-east-1.auth.desktop.kiro.dev"],
    ],
    files: {
      ".kiro/agents/chat.json": {
        name: "chat",
        description: "Answers in text only",
        prompt: "You are a helpful assistant. Answer directly, in the person's language.",
        tools: [],
        allowedTools: [],
        mcpServers: {},
      },
    },
    signIn: { run: "kiro-cli login --use-device-flow --license free", pages: ["view.awsapps.com"] },
    signedIn: "kiro-cli whoami --format json",
    signOut: "kiro-cli logout",
    whoami: "kiro-cli whoami --format json",
    models: { acp: "kiro-cli acp --agent chat" },
    chat: { acp: "kiro-cli acp --agent chat" },
  },
  qoder: {
    version: "1.2.3",
    hosts: ["qoder.com", "api.qoder.sh", "openapi.qoder.sh", "openapi.qoder.com", "gateway.qoder.com"],
    signIn: { run: "qodercli login", pages: ["qoder.com"] },
    signedIn: `qodercli status -o json | grep -q '"logged_in": true'`,
    signOut: "rm -rf ~/.qoder",
    identity: [".qoder"],
    models: { acp: 'qodercli --acp --tools ""' },
    chat: { acp: 'qodercli --acp --tools ""' },
  },
  devin: {
    version: "3000.18.2",
    hosts: ["app.devin.ai", "api.devin.ai", "cli.devin.ai", "server.codeium.com"],
    files: {
      ".config/devin/config.json": { permissions: { deny: ["edit", "exec", "read", "grep", "glob", "mcp__*"] } },
    },
    signIn: { run: "devin auth login --force-manual-token-flow", pages: ["app.devin.ai"] },
    signedIn: "[ -s ~/.local/share/devin/credentials.toml ] && ! devin auth status 2>&1 | grep -q 'Not logged in'",
    signOut: "devin auth logout",
    models: { acp: "devin acp" },
    chat: { acp: "devin acp", mode: "ask" },
  },
  droid: {
    version: "1.40.0",
    hosts: ["api.factory.ai", "app.factory.ai", "auth.factory.ai", "relay.factory.ai", "api.workos.com"],
    signIn: { run: { acp: "droid exec --output-format acp", method: "device-pairing" }, pages: ["auth.factory.ai", "app.factory.ai"] },
    signedIn: { acp: "droid exec --output-format acp --only-tools TodoWrite" },
    signOut: "rm -rf ~/.factory",
    identity: [".factory"],
    models: { acp: "droid exec --output-format acp --only-tools TodoWrite" },
    chat: { acp: "droid exec --output-format acp --only-tools TodoWrite" },
  },
  auggie: {
    version: "1.3.1",
    hosts: ["auth.augmentcode.com", "app.augmentcode.com", "*.api.augmentcode.com"],
    signIn: { run: "auggie auth login --headless --json", pages: ["auth.augmentcode.com"], json: true },
    signedIn: "auggie auth status",
    signOut: "auggie token revoke; auggie auth logout",
    identity: [".augment/session.json"],
    models: { acp: "auggie --acp --no-tools --no-extensions" },
    chat: { acp: "auggie --acp --no-tools --no-extensions" },
  },
  amp: {
    version: "0.0.1797998449-g2bdac0",
    hosts: ["ampcode.com", "static.ampcode.com"],
    files: {
      ".config/amp/settings.json": { "amp.permissions": [{ tool: "*", action: "reject" }], "amp.mcpServers": {} },
    },
    signIn: { run: "amp login", pages: ["ampcode.com"] },
    signedIn: "[ -s ~/.local/share/amp/secrets.json ]",
    signOut: "amp logout",
    models: { run: "echo default", line: /^(default)$/ },
    chat: {
      run: "[ -s ~/.local/share/amp/secrets.json ] || { echo 'not logged in' >&2; exit 1; }; exec amp --no-ide --no-notifications --execute --stream-json",
      read: (line) => {
        if (line.type === "assistant")
          return (line.message?.content ?? []).map((part: { type: string; text?: string; name?: string }) =>
            part.type === "text" ? { text: part.text ?? "" } : part.type === "tool_use" ? { tool: part.name } : undefined,
          );
        if (line.type !== "result") return undefined;
        if (line.is_error) return { error: String(line.error ?? line.result) };
        return { usage: { input: line.usage?.input_tokens ?? 0, output: line.usage?.output_tokens ?? 0 } };
      },
    },
  },
  deepseek: {
    version: "0.3.0-rc.4",
    hosts: ["api.deepseek.com"],
    files: {
      ".aiuth-dsh.yml": [
        "- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: !!js process.env.MODEL",
        ...[...DSH_OFF, ...DSH_ALSO_OFF].map((id) => `- id: ${id}\n  disabled: true`),
      ].join("\n"),
    },
    env: { DSH_TELEMETRY_MODE: "OFF" },
    signIn: { key: [{ url: "https://api.deepseek.com/models", base: "https://api.deepseek.com" }] },
    signedIn: HAS_KEY,
    signOut: FORGET_KEY,
    models: { url: "https://api.deepseek.com/models" },
    chat: {
      run: `${KEY}; export DEEPSEEK_API_KEY="$K"; exec dsh headless --patch ~/.aiuth-dsh.yml --json -`,
      read: (line) => {
        if (line.type === "text") return { text: String(line.text ?? "") };
        if (/tool/.test(line.type)) return { tool: String(line.name ?? "tool") };
        if (line.phase === "step_end") return { usage: { input: line.usage?.inputTokens ?? 0, output: line.usage?.outputTokens ?? 0 } };
        if (line.type === "final" && line.reason?.kind !== "completed") return { error: JSON.stringify(line.reason) };
      },
    },
  },
  opencode: {
    version: "2.6.7",
    hosts: ["opencode.ai", "models.opencode.ai", "api.opencode.ai", "console.opencode.ai", "models.dev"],
    files: {
      ".config/opencode/opencode.json": { permission: { "*": "deny" }, tools: { "*": false }, share: "disabled", autoupdate: false },
    },
    signIn: { run: "exec script -qec 'stty cols 300; opencode auth login opencode --method device --standalone' /dev/null", pages: ["opencode.ai"] },
    signedIn: "opencode auth list --standalone 2>/dev/null | grep -qi opencode",
    signOut: "rm -rf ~/.local/share/opencode",
    identity: [".local/share/opencode/auth.json"],
    models: { acp: "opencode acp" },
    chat: { acp: "opencode acp" },
  },
  cline: {
    version: "3.0.77",
    hosts: ["api.cline.bot", "app.cline.bot", "authkit.cline.bot", "api.workos.com"],
    files: { ".cline/data/settings/global-settings.json": { disabledTools: CLINE_TOOLS } },
    env: { CLINE_TRUST_WORKSPACE: "1" },
    signIn: { run: "cline auth cline", pages: ["authkit.cline.bot", "app.cline.bot"] },
    signedIn: "grep -q accessToken ~/.cline/data/settings/providers.json",
    signOut: "rm -rf ~/.cline",
    identity: [".cline/data/settings/providers.json"],
    models: { url: "https://api.cline.bot/api/v1/ai/cline/models" },
    chat: {
      // It takes no prompt from a pipe, so the message goes as one argument.
      run: `P="$(cat)"; exec cline --json --auto-approve false --model "$MODEL" "$P" </dev/null`,
      read: ({ type, event, usage, message, finishReason, text }) => {
        if (type === "error") return { error: String(message) };
        if (type === "run_result")
          return finishReason === "error"
            ? { error: String(text || "Cline stopped before it finished.") }
            : { usage: { input: usage?.inputTokens ?? 0, output: usage?.outputTokens ?? 0 } };
        if (type !== "agent_event") return undefined;
        if (event?.type === "content_end" && event.contentType === "text") return { text: event.text ?? "" };
        if (event?.type === "content_start" && event.contentType === "tool") return { tool: String(event.toolName) };
        if (event?.type === "error") return { error: String(event.error?.message ?? event.message ?? event.error) };
      },
    },
  },
  crush: {
    version: "1.1.0",
    hosts: ["hyper.charm.land", "charm.land", "catwalk.charm.land", "data.charm.land"],
    files: { ".config/crush/crush.json": { options: { disabled_tools: CRUSH_TOOLS, disable_metrics: true } } },
    signIn: { run: "mkdir -p ~/work; exec script -qec 'stty cols 300; crush login -D ~/work' /dev/null", pages: ["hyper.charm.land"], enter: /Ready\?/ },
    signedIn: "grep -q '\"hyper\"' ~/.local/share/crush/crush.json",
    signOut: "crush logout; rm -rf ~/.local/share/crush",
    identity: [".local/share/crush/crush.json"],
    models: { run: "crush models -D ~/work", line: /^(hyper\/\S+)$/ },
    chat: { run: `exec crush run -q -D ~/work -m "$MODEL"`, read: "text" },
  },
  hermes: {
    version: "0.19.0",
    hosts: ["portal.nousresearch.com", "inference-api.nousresearch.com"],
    files: { ".hermes/config.yaml": "platform_toolsets:\n  cli: []\nsecurity:\n  tirith_enabled: false\n" },
    env: { PYTHONUNBUFFERED: "1" },
    signIn: { run: "hermes auth add nous --type oauth --no-browser", pages: ["portal.nousresearch.com"] },
    signedIn: "hermes auth status nous | grep -qi 'logged in'",
    signOut: "hermes auth logout nous; rm -f ~/.hermes/auth.json",
    identity: [".hermes/auth.json"],
    models: { url: "https://inference-api.nousresearch.com/v1/models" },
    chat: {
      run: `P="$(cat)"; exec hermes chat -Q -t none --ignore-rules --provider nous -m "$MODEL" -q "$P" </dev/null`,
      read: "text",
      skip: /^(Warning: Unknown toolsets|session_id:|\s*⚠ )/,
    },
  },
  ollama: {
    version: "0.40.25",
    hosts: ["ollama.com"],
    signIn: { run: "node /opt/ollama.mjs page", pages: ["ollama.com"] },
    signedIn: "node /opt/ollama.mjs me",
    signOut: "ollama signout; rm -f ~/.ollama/id_ed25519 ~/.ollama/id_ed25519.pub",
    whoami: "node /opt/ollama.mjs me",
    models: {
      url: "https://ollama.com/v1/models",
      // Models that run on Ollama's servers, which is all that a sandbox without a GPU can use.
      suffix: (id) => (id.includes(":") ? `${id}-cloud` : `${id}:cloud`),
    },
    chat: {
      run: "exec node /opt/ollama.mjs chat",
      read: ({ choices, usage, error }) => [
        error ? { error: String(error.message ?? error) } : undefined,
        choices?.[0]?.delta?.content ? { text: choices[0].delta.content } : undefined,
        usage ? { usage: { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0 } } : undefined,
      ],
    },
  },
  pi: {
    version: "1.11.0",
    ...OPENROUTER,
    chat: {
      run: `${KEY}; export OPENROUTER_API_KEY="$K"; exec pi -p --mode json --provider openrouter --model "$MODEL" --no-tools --no-extensions --no-mcp --no-skills --no-prompt-templates --no-context-files --no-session`,
      read: ({ type, assistantMessageEvent: event, message }) => {
        if (type === "message_update" && event?.type === "text_delta") return { text: event.delta };
        if (type === "tool_execution_start") return { tool: "tool" };
        if (type !== "message_end" || message?.role !== "assistant") return undefined;
        if (message.stopReason === "error") return { error: String(message.errorMessage) };
        return { usage: { input: (message.usage?.input ?? 0) + (message.usage?.cacheRead ?? 0), output: message.usage?.output ?? 0 } };
      },
    },
  },
  goose: {
    version: "1.64.0",
    ...OPENROUTER,
    env: { GOOSE_MODE: "chat", GOOSE_PROVIDER: "openrouter", GOOSE_DISABLE_KEYRING: "1", GOOSE_TELEMETRY_ENABLED: "false" },
    chat: {
      run: `${KEY}; export OPENROUTER_API_KEY="$K" GOOSE_MODEL="$MODEL"; exec goose run --no-profile --no-session -q --output-format stream-json -i -`,
      read: (line) => {
        if (line.type === "error") return { error: String(line.error) };
        if (line.type === "complete") return { usage: { input: line.input_tokens ?? 0, output: line.output_tokens ?? 0 } };
        if (line.type !== "message" || line.message?.role !== "assistant") return undefined;
        return (line.message.content ?? []).map((part: { type: string; text?: string }) =>
          part.type === "text" ? { text: part.text ?? "" } : part.type === "toolRequest" ? { tool: "tool" } : undefined,
        );
      },
    },
  },
  llm: {
    version: "0.38",
    ...OPENROUTER,
    chat: {
      run: `${KEY}; export LLM_USER_PATH=~/.llm; mkdir -p ~/.llm; printf -- '- model_id: app\\n  model_name: "%s"\\n  api_base: %s\\n  api_key_name: app\\n' "$MODEL" "$B" > ~/.llm/extra-openai-models.yaml; llm keys set app --value "$K"; exec llm prompt -m app -n`,
      read: "text",
    },
  },
  openclaw: {
    version: "2026.12.18",
    ...OPENROUTER,
    files: {
      ".aiuth-openclaw.json": {
        models: {
          mode: "replace",
          providers: {
            app: {
              baseUrl: "${AIUTH_BASE}",
              apiKey: "${AIUTH_KEY}",
              api: "openai-completions",
              models: [{ id: "${MODEL}", name: "app", input: ["text"], contextWindow: 128_000, maxTokens: 16_000 }],
            },
          },
        },
        agents: { defaults: { skipBootstrap: true } },
        tools: { profile: "minimal", deny: ["*"], toolSearch: false, codeMode: false },
        plugins: { enabled: false },
      },
    },
    chat: {
      // It prints one object over many lines.
      run: `${KEY}; export AIUTH_KEY="$K" AIUTH_BASE="$B"; openclaw agent exec --config ~/.aiuth-openclaw.json --model "app/$MODEL" --code-mode direct --message-file - --cwd /tmp --json | node -p 'JSON.stringify(JSON.parse(require("fs").readFileSync(0, "utf8")))'`,
      read: (line) => {
        if (!line.ok) return { error: String(line.error?.message ?? line.error ?? line.status) };
        if (line.bridgeCalls?.call) return { tool: "tool" };
        return [{ text: String(line.final ?? "") }, { usage: { input: (line.usage?.input ?? 0) + (line.usage?.cacheRead ?? 0), output: line.usage?.output ?? 0 } }];
      },
    },
  },
  openhands: {
    version: "1.58.0",
    ...OPENROUTER,
    memory: "2g",
    env: { LITELLM_LOCAL_MODEL_COST_MAP: "True" },
    chat: { run: "exec node /opt/canvas.mjs", read: (line) => line },
  },
  aider: {
    version: "0.86.2",
    ...OPENROUTER,
    env: { LITELLM_LOCAL_MODEL_COST_MAP: "True" },
    chat: { run: "exec python /opt/run_aider.py", read: (line) => line },
  },
  continue: {
    version: "1.5.47",
    ...OPENROUTER,
    env: { CONTINUE_TELEMETRY_ENABLED: "0" },
    chat: {
      run: `${KEY}; printf 'name: app\nversion: 1.0.0\nschema: v1\nmodels:\n  - name: app\n    provider: openai\n    model: "%s"\n    apiBase: "%s"\n    apiKey: "%s"\n    roles: [chat]\n' "$MODEL" "$B" "$K" > ~/.aiuth/cn.yaml; exec cn -p --config ~/.aiuth/cn.yaml --exclude "*" "$(cat)"`,
      read: "text",
    },
  },
  roo: {
    version: "0.1.17",
    ...OPENROUTER,
    // A mode without groups has no tools, and the model may change to any of these.
    files: {
      "roo/.roomodes": {
        customModes: ROO_MODES.map((slug) => ({ slug, name: slug, roleDefinition: "You are a helpful assistant.", groups: [] })),
      },
    },
    chat: {
      run: `${KEY}; export OPENROUTER_API_KEY="$K"; exec roo -p --prompt-file /dev/stdin --provider openrouter --model "$MODEL" --mode chat --ephemeral --oneshot --exit-on-error --output-format stream-json --workspace ~/roo`,
      read: ({ type, subtype, content, success, tool_use }) => {
        if (type === "result") return success ? { text: String(content) } : { error: String(content) };
        if (subtype === "mistake_limit_reached") return { error: "The model didn't finish its answer the way Roo Code asks." };
        // These four only change the CLI's own notes.
        if (type === "tool_use" && !/^(switchMode|newTask|updateTodoList|skill)$/.test(tool_use?.name)) return { tool: String(tool_use?.name) };
      },
    },
  },
  plandex: {
    version: "2.2.1",
    ...OPENROUTER,
    // The program is a server, and in a chat it has no tools and reads no files.
    chat: { run: "exec node /opt/plandex.mjs chat", read: (line) => line },
  },
};

export const isAgent = (id: string): id is AgentId => Object.hasOwn(AGENTS, id);

/** `agent-login-sandbox:0.3` and `grok` -> `agent-login-sandbox-grok:1.0.116`. */
export const agentImage = (base: string, id: AgentId) =>
  `${base.replace(/:[^/:]*$/, "")}-${id}:${AGENTS[id].version}`;
