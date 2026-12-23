import { AGENTS, type AgentId } from "./agents";

type Archive = { url: string; sha256: string };
type Install =
  /** From npm, in the version that `agents.ts` names. `node`: when it needs one newer than 22. */
  | { npm: string; bin: string; node?: string }
  /** From PyPI, likewise. */
  | { pip: string; bin: string }
  /** With a Dockerfile of its own. `server`: the image that it takes the server from, by digest. */
  | { file: string; server?: string }
  /** The company's own download, checked against the sum it had when this version was added. */
  | { bin: string; path: string; only?: string; /** From npm, next to it. */ packages?: string; x64: Archive; arm64: Archive };

const GITHUB = "https://github.com";

export const INSTALL: Record<AgentId, Install> = {
  antigravity: {
    bin: "antigravity",
    path: "antigravity",
    x64: {
      url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.2-5702762789470208/linux-x64/cli_linux_x64.tar.gz",
      sha256: "5d27b2b25f8a142815bf412d9a0bbde5e0cba4839f04616e6032f142b190736a",
    },
    arm64: {
      url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.2-5702762789470208/linux-arm/cli_linux_arm64.tar.gz",
      sha256: "857296f25ea145a2f435690a67bb9b5ffabcf1d6d9841be3d03a3a0cd0b25a69",
    },
  },
  copilot: { npm: "@github/copilot", bin: "copilot" },
  grok: { npm: "@xai-official/grok", bin: "grok" },
  kimi: { npm: "@moonshot-ai/kimi-code", bin: "kimi" },
  qwen: { npm: "@qwen-code/qwen-code", bin: "qwen" },
  minimax: { npm: "@minimax-ai/code", bin: "mcode" },
  mimo: { npm: "@mimo-ai/cli", bin: "mimo" },
  mistral: {
    bin: "vibe-acp",
    path: "vibe-acp",
    x64: {
      url: `${GITHUB}/mistralai/mistral-vibe/releases/download/v3.2.8/vibe-acp-linux-x86_64-3.2.8.tar.gz`,
      sha256: "4a07c2ac9741ba27055e121c6d52bc4786944f114f3b75e4092f856d36b8283e",
    },
    arm64: {
      url: `${GITHUB}/mistralai/mistral-vibe/releases/download/v3.2.8/vibe-acp-linux-aarch64-3.2.8.tar.gz`,
      sha256: "e44903ab505c67b34d331745ad62225ab45750a707d03f064b9191c1c4b2b8e0",
    },
  },
  codebuddy: { npm: "@tencent-ai/codebuddy-code", bin: "codebuddy" },
  kiro: {
    bin: "kiro-cli",
    path: "kirocli/bin/kiro-cli",
    x64: {
      url: "https://prod.download.cli.kiro.dev/stable/3.14.0/kirocli-x86_64-linux.tar.gz",
      sha256: "bd4b2664823f832994701aca7658d58ba6fd438c35f1146b6e34f5feed424852",
    },
    arm64: {
      url: "https://prod.download.cli.kiro.dev/stable/3.14.0/kirocli-aarch64-linux.tar.gz",
      sha256: "91f0f9c65e30308d8b59a509ddcecda9f0c3c71cfa93750bff03468b53f4d02b",
    },
  },
  qoder: { npm: "@qoder-ai/qodercli", bin: "qodercli" },
  devin: {
    bin: "devin",
    path: "bin/devin",
    x64: {
      url: "https://static.devin.ai/cli/3000.18.2/devin-3000.18.2-x86_64-unknown-linux.tar.gz",
      sha256: "62ce560074330aee1276a6823c1793660f040e91ecd3b289fbf70f8bcc8fe8a4",
    },
    arm64: {
      url: "https://static.devin.ai/cli/3000.18.2/devin-3000.18.2-aarch64-unknown-linux.tar.gz",
      sha256: "e882c8fec54338cbb93cbe1c56e3d6c107c7c620d07f3f983ba7d3dc2990c2eb",
    },
  },
  droid: { npm: "droid", bin: "droid" },
  auggie: { npm: "@augmentcode/auggie", bin: "auggie" },
  amp: { npm: "@ampcode/cli", bin: "amp" },
  deepseek: { npm: "@deepseek-ai/dsh", bin: "dsh", node: "24" },
  opencode: {
    bin: "opencode",
    path: "opencode",
    x64: {
      url: `${GITHUB}/anomalyco/opencode/releases/download/v2.6.7/opencode-linux-x64.tar.gz`,
      sha256: "528ca8f31e1260ac12e3a1898227637fec5254fd0286f0b56dbe740b8ba87217",
    },
    arm64: {
      url: `${GITHUB}/anomalyco/opencode/releases/download/v2.6.7/opencode-linux-arm64.tar.gz`,
      sha256: "0dfa90d9c80b232d017b6d14432306e47ed491eb9e99efdf2a8c2b4e261ee184",
    },
  },
  cline: { npm: "cline", bin: "cline" },
  crush: { npm: "@charmland/crush", bin: "crush" },
  hermes: { pip: "hermes-agent", bin: "hermes" },
  ollama: {
    bin: "ollama",
    path: "bin/ollama",
    only: "bin/ollama", // the rest is for GPUs
    x64: {
      url: `${GITHUB}/ollama/ollama/releases/download/v0.40.25/ollama-linux-amd64.tar.zst`,
      sha256: "48dae470e2cf4a5d42d36dcf8a9364facef4bd277bf2a7a5e7518a9991d4ef99",
    },
    arm64: {
      url: `${GITHUB}/ollama/ollama/releases/download/v0.40.25/ollama-linux-arm64.tar.zst`,
      sha256: "cdc2e8b70f6550fc42979eafc2dc1b8d1d2ed9343f430660696bb0a81027c373",
    },
  },
  pi: { npm: "@earendil-works/pi-coding-agent", bin: "pi" },
  goose: {
    bin: "goose",
    path: "goose",
    x64: {
      url: `${GITHUB}/block/goose/releases/download/v1.64.0/goose-x86_64-unknown-linux-gnu.tar.bz2`,
      sha256: "60d18abe7a93a38b4986192e317e11346761c4d25a5bd6faf831a1fc3246f4ad",
    },
    arm64: {
      url: `${GITHUB}/block/goose/releases/download/v1.64.0/goose-aarch64-unknown-linux-gnu.tar.bz2`,
      sha256: "0249f932e4018d6989e6ab5333c4fbfc6c886e1e2fffe9f250610008737da0f2",
    },
  },
  llm: { pip: "llm", bin: "llm" },
  openclaw: { npm: "openclaw", bin: "openclaw", node: "24" },
  openhands: { file: "agent-canvas.Dockerfile" },
  aider: { pip: "aider-chat", bin: "aider" },
  continue: { npm: "@continuedev/cli", bin: "cn" },
  roo: {
    bin: "roo",
    path: "*/bin/roo",
    // Its last release left out the packages that it needs, all but one.
    packages:
      "@inkjs/ui@2.0.0 @trpc/client@11.37.2 commander@12.1.0 fuzzysort@3.1.0 ink@6.8.0 p-wait-for@5.0.2 react@19.1.10 superjson@2.2.7 zustand@5.1.1",
    x64: {
      url: `${GITHUB}/RooCodeInc/Roo-Code/releases/download/cli-v0.1.17/roo-cli-linux-x64.tar.gz`,
      sha256: "4f007b9016bb0792943680890f5aa0b52279ee168437100b9f4d32240be5b538",
    },
    arm64: {
      url: `${GITHUB}/RooCodeInc/Roo-Code/releases/download/cli-v0.1.17/roo-cli-linux-arm64.tar.gz`,
      sha256: "d22cf06ccbaf3e9eaed8a9ccebbc4df700e00469390381dfcb33e6af5c672d53",
    },
  },
  plandex: {
    // server-v2.2.1
    server: "plandexai/plandex-server@sha256:1654a5d8ba267889c08ee26fa19f24517136af8bbbb548a53c775c684be53f59",
    file: "agent-plandex.Dockerfile",
  },
};

/** The arguments of `docker build` for one CLI's image, to run in `sandbox-image`. */
export function agentBuild(id: AgentId, arch: string = process.arch) {
  const install = INSTALL[id];
  const { version } = AGENTS[id];
  if ("file" in install)
    return { file: install.file, args: ["--build-arg", install.server ? `SERVER=${install.server}` : `VERSION=${version}`] };
  const args: Record<string, string> = { BIN: install.bin };
  if ("npm" in install) Object.assign(args, { NPM: `${install.npm}@${version}`, NODE: install.node ?? "22" });
  else if ("pip" in install) args.PIP = `${install.pip}==${version}`;
  else {
    const { url, sha256 } = install[arch === "arm64" ? "arm64" : "x64"];
    Object.assign(args, { ARCHIVE: url, SHA256: sha256, BIN_PATH: install.path });
    Object.assign(args, { ONLY: install.only ?? "", PACKAGES: install.packages ?? "" });
  }
  return {
    file: "pip" in install ? "agent-python.Dockerfile" : "agent.Dockerfile",
    args: Object.entries(args).flatMap(([name, value]) => ["--build-arg", `${name}=${value}`]),
  };
}
