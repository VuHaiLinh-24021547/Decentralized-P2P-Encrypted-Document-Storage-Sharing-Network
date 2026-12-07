import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const RPC_URL = "http://127.0.0.1:8545";
const STORAGE_PORTS = [5001, 5002, 5003];
const PRE_PORTS = [7001, 7002, 7003];
const procs = [];

function start(label, cmd, args, opts = {}) {
  const child = spawn(cmd, args, {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
    ...opts,
  });
  const prefix = `[${label}] `;
  const pipe = (stream, out) => {
    let buf = "";
    stream.on("data", (chunk) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) out.write(prefix + line + "\n");
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  procs.push(child);
  return child;
}

function runOnce(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit" });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`))));
  });
}

async function waitFor(url, body) {
  for (let i = 0; i < 150; i++) {
    try {
      const res = await fetch(
        url,
        body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      );
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function shutdown() {
  for (const p of procs) {
    if (p.pid) {
      try {
        process.kill(-p.pid, "SIGTERM");
      } catch {}
    }
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Fresh Hardhat chain starts at docId 0, so drop stale kfrag caches from prior runs.
await Promise.all(PRE_PORTS.map((p) => rm(join(root, `.data/pre-${p}`), { recursive: true, force: true })));

start("chain", "npx", ["hardhat", "node"], { cwd: join(root, "packages/contracts") });
await waitFor(RPC_URL, { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] });

await runOnce("npx", ["hardhat", "run", "scripts/deploy.ts", "--network", "localhost"], join(root, "packages/contracts"));

for (const port of STORAGE_PORTS) {
  const peers = STORAGE_PORTS.filter((p) => p !== port)
    .map((p) => `http://127.0.0.1:${p}`)
    .join(",");
  start(`storage:${port}`, "npx", ["tsx", "src/index.ts"], {
    cwd: join(root, "services/storage-node"),
    env: { ...process.env, PORT: String(port), PEERS: peers, DATA_DIR: join(root, `.data/storage-${port}`) },
  });
}

for (const port of PRE_PORTS) {
  start(`pre:${port}`, "npx", ["tsx", "src/index.ts"], {
    cwd: join(root, "services/pre-node"),
    env: { ...process.env, PORT: String(port), RPC_URL, DATA_DIR: join(root, `.data/pre-${port}`) },
  });
}

await Promise.all([
  ...STORAGE_PORTS.map((p) => waitFor(`http://127.0.0.1:${p}/health`)),
  ...PRE_PORTS.map((p) => waitFor(`http://127.0.0.1:${p}/health`)),
]);

console.log("\nAll backend services ready. Starting web app...\n");
start("web", "npm", ["run", "dev", "-w", "@dvault/web"]);
