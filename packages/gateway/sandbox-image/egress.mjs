// The only way out of the sandbox network: a proxy that forwards to listed hosts and nothing else.
import http from "node:http";
import net from "node:net";

const allowed = new Set((process.env.ALLOW ?? "").split(",").filter(Boolean));
/** `*.example.com:443` covers every subdomain of example.com, but not example.com itself. */
const isAllowed = (target) => {
  if (allowed.has(target)) return true;
  for (let dot = target.indexOf("."); dot > 0; dot = target.indexOf(".", dot + 1))
    if (allowed.has(`*${target.slice(dot)}`)) return true;
  return false;
};
const log = (verdict, target) => console.log(`${new Date().toISOString()} ${verdict} ${target}`);

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const target = `${url.hostname}:${url.port || 80}`;
  if (url.protocol !== "http:" || !isAllowed(target)) {
    log("deny", target);
    res.writeHead(403).end("Blocked by the sandbox network policy\n");
    return;
  }
  const { "proxy-connection": _, ...headers } = req.headers;
  const upstream = http.request(url, { method: req.method, headers }, (reply) => {
    res.writeHead(reply.statusCode, reply.headers);
    reply.pipe(res);
  });
  upstream.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});

server.on("connect", (req, socket, head) => {
  socket.on("error", () => {});
  if (!isAllowed(req.url)) {
    log("deny", req.url);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }
  const [host, port] = req.url.split(":");
  const upstream = net.connect(Number(port), host, () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head);
    upstream.pipe(socket).pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
});

server.listen(3128, () => console.log("egress ready"));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
