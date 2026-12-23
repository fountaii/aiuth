// Ollama answers through a server of its own, so this starts it and asks it. Only models that run
// on ollama.com are used: the sandbox has no GPU.
import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

const base = "http://127.0.0.1:11434";
const alive = () => fetch(`${base}/api/version`).then((reply) => reply.ok, () => false);
if (!(await alive())) {
  spawn("ollama", ["serve"], { detached: true, stdio: "ignore" }).unref();
  for (let i = 0; i < 100 && !(await alive()); i++) await new Promise((done) => setTimeout(done, 100));
}
const me = () => fetch(`${base}/api/me`, { method: "POST" });
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const command = process.argv[2];
if (command === "me") {
  const reply = await me();
  if (!reply.ok) fail("Ollama is not signed in");
  console.log(await reply.text());
} else if (command === "page") {
  const reply = await me();
  if (!reply.ok) {
    const { signin_url: url } = await reply.json();
    if (!url) fail("Ollama gave no sign-in page");
    console.log(url);
    while (!(await me()).ok) await new Promise((done) => setTimeout(done, 3000));
  }
} else if (command === "chat") {
  const reply = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.MODEL,
      messages: [{ role: "user", content: await text(process.stdin) }],
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
  if (!reply.ok) fail(`${reply.status} ${await reply.text()}`);
  for await (const chunk of reply.body) process.stdout.write(chunk);
}
