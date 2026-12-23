// The Docker socket controls the whole server. This sits in front of it and lets the API do only
// what the sandboxes need: use containers with our prefix, from our images, with fixed limits.
// Request bodies are rebuilt from known fields, never passed on.
import { chownSync, chmodSync, rmSync } from "node:fs";
import net from "node:net";

const { GUARD_SOCKET, GUARD_PREFIX: PREFIX, GUARD_IMAGES = "", GUARD_UID } = process.env;
/** The first one has Claude, Codex and the network filter. Each of the others has one more CLI. */
const IMAGES = GUARD_IMAGES.split(",").filter(Boolean);
const DOCKER = process.env.GUARD_DOCKER ?? "/var/run/docker.sock";
const NETWORK = `${PREFIX}-sandbox`;
const EGRESS = `${PREFIX}-egress`;
const BOX = new RegExp(`^${PREFIX}-box-[\\w-]{24}$`);
const MAX = 1024 * 1024;
const ours = (name) => name === EGRESS || BOX.test(name);
/** Containers and commands that were created through here. Docker's IDs can't be guessed. */
const known = new Set();

const strings = (value) => (Array.isArray(value) ? value.map(String) : []);
const shared = { CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"] };

/** Returns the body to send, `true` for a request without one, or undefined to refuse. */
function check(method, path, query, body) {
  const route = `${method} ${path}`;
  if (/^(GET|HEAD) \/_ping$/.test(route) || route === "GET /version") return true;
  if (route === "GET /networks") return true;
  if (route === "POST /networks/create")
    return { Name: NETWORK, Driver: "bridge", Internal: true };
  if (route === `POST /networks/${NETWORK}/connect`) return { Container: EGRESS };
  if (route === "POST /containers/create") {
    const name = query.get("name") ?? "";
    if (!ours(name)) return undefined;
    const image = name === EGRESS ? IMAGES[0] : IMAGES.find((item) => item === body.Image);
    if (!image) return undefined;
    const common = { Image: image, Env: strings(body.Env), Labels: { aiuth: "sandbox", allow: String(body.Labels?.allow ?? "") } };
    if (name === EGRESS)
      return {
        ...common,
        Cmd: ["node", "/opt/egress.mjs"],
        HostConfig: { ...shared, ReadonlyRootfs: true, Memory: 128 * MAX, RestartPolicy: { Name: "unless-stopped" } },
      };
    // One of the CLIs needs 2 GB. Nothing gets more than that.
    const memory = body.HostConfig?.Memory === 2048 * MAX ? 2048 * MAX : 1024 * MAX;
    return {
      ...common,
      HostConfig: { ...shared, Init: true, NetworkMode: NETWORK, PidsLimit: 256, Memory: memory, NanoCpus: 1e9 },
    };
  }
  const [, kind, id = "", action = ""] = path.match(/^\/(containers|exec)\/([\w.-]+)(?:\/(\w+))?$/) ?? [];
  if (kind === "exec" && known.has(id)) {
    if (method === "GET" && action === "json") return true;
    if (method === "POST" && action === "start") return { Detach: false, Tty: false };
  }
  if (kind === "containers" && (ours(id) || known.has(id))) {
    if (method === "GET" && action === "json") return true;
    if (method === "DELETE" && !action) return true;
    if (method === "POST" && ["start", "stop"].includes(action)) return true;
    if (method === "POST" && action === "rename") return BOX.test(query.get("name") ?? "") || undefined;
    if (method === "POST" && action === "exec")
      return {
        AttachStdin: Boolean(body.AttachStdin),
        AttachStdout: true,
        AttachStderr: true,
        Cmd: strings(body.Cmd),
        Env: strings(body.Env),
      };
  }
  return undefined;
}

const refuse = (socket, status, message) => {
  const text = JSON.stringify({ message });
  socket.end(`HTTP/1.1 ${status} Refused\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(text)}\r\nconnection: close\r\n\r\n${text}`);
};

// One request per connection, which keeps a second one from slipping through unchecked.
const server = net.createServer({ allowHalfOpen: true }, (client) => {
  let input = Buffer.alloc(0);
  client.on("error", () => {});
  const read = (chunk) => {
    input = Buffer.concat([input, chunk]);
    const end = input.indexOf("\r\n\r\n");
    if (end < 0) return void (input.length > 64 * 1024 && client.destroy());
    const [first, ...lines] = input.subarray(0, end).toString("latin1").split("\r\n");
    const headers = new Map(lines.map((line) => [line.slice(0, line.indexOf(":")).trim().toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]));
    const length = Number(headers.get("content-length") ?? 0);
    if (headers.has("transfer-encoding") || !Number.isInteger(length) || length < 0 || length > MAX) {
      client.off("data", read);
      return refuse(client, 400, "aiuth guard: unsupported request body");
    }
    if (input.length < end + 4 + length) return;
    client.off("data", read);
    client.pause();

    const [method, target] = first.split(" ");
    const url = new URL(target, "http://docker");
    const version = url.pathname.match(/^\/v[\d.]+(?=\/)/)?.[0] ?? "";
    let allowed;
    try {
      const body = length ? JSON.parse(input.subarray(end + 4, end + 4 + length).toString()) : {};
      allowed = check(method, url.pathname.slice(version.length), url.searchParams, body ?? {});
    } catch {}
    if (!allowed) {
      console.error(`docker-guard refused ${method} ${url.pathname}`);
      return refuse(client, 403, "aiuth guard: not allowed");
    }

    const upgrade = headers.has("upgrade") && /\/exec\/\w+\/start$/.test(url.pathname);
    const body = allowed === true ? "" : JSON.stringify(allowed);
    const upstream = net.connect({ path: DOCKER, allowHalfOpen: true });
    const close = () => (client.destroy(), upstream.destroy());
    upstream.on("error", close);
    client.on("error", close);
    client.on("close", () => upstream.destroy());
    upstream.write(
      `${method} ${url.pathname}${url.search} HTTP/1.1\r\nhost: docker\r\n` +
        (upgrade ? "connection: Upgrade\r\nupgrade: tcp\r\n" : "connection: close\r\n") +
        (body ? `content-type: application/json\r\n` : "") +
        `content-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
    if (/\/(create|exec)$/.test(url.pathname) && !upgrade) {
      let answer = "";
      upstream.on("data", (part) => {
        if (answer.length > 16_384) return;
        answer += part.toString("latin1");
        const id = answer.match(/"Id":\s*"([a-f0-9]{64})"/)?.[1];
        if (id) known.add(id);
      });
    }
    upstream.pipe(client);
    if (upgrade) {
      const rest = input.subarray(end + 4 + length);
      if (rest.length) upstream.write(rest);
      client.pipe(upstream);
    } else client.resume();
  };
  client.on("data", read);
});

rmSync(GUARD_SOCKET, { force: true });
process.umask(0o177);
server.listen(GUARD_SOCKET, () => {
  chownSync(GUARD_SOCKET, Number(GUARD_UID), 0);
  chmodSync(GUARD_SOCKET, 0o600);
  console.log("docker-guard ready");
});
