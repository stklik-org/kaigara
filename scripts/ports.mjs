#!/usr/bin/env node
/**
 * "Is this port free?", used two ways.
 *
 * As a module by `scripts/dev.mjs`, and as a `pre*` hook by the backend workspace so that starting
 * a server on its own refuses just as loudly as starting the whole stack does:
 *
 *   node scripts/ports.mjs 5174 backend
 *
 * It exists because the failure it replaces is silent. The backend runs under `node --watch`, which
 * keeps the supervisor alive after a failed `listen` and sits there waiting for a file to change —
 * so a second copy looks exactly like a running server, right down to the terminal not returning,
 * and the first sign of trouble is a request going to the *other* one.
 */
import { connect, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import process from "node:process";

/** Resolves true when something accepts a TCP connection on `host:port` within `ms`. */
function answers(port, host, ms = 300) {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(ms, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/**
 * Resolves false when something already holds the port on loopback — on *either* IP stack.
 *
 * Binding 127.0.0.1 alone is not enough: on macOS that succeeds even while another process (Docker
 * Desktop publishing a BaSyx container, say) holds the same port on the IPv6 wildcard. The two then
 * split "localhost" between them by resolver — Node's fetch reaches one, k6 the other — so the
 * backend harvests identifiers from the real server and k6 sends its requests to the stub. Asking
 * both loopback addresses whether anything answers catches that.
 */
export async function portFree(port) {
  const bindable = await new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
  if (!bindable) return false;
  const [v4, v6] = await Promise.all([answers(port, "127.0.0.1"), answers(port, "::1")]);
  return !v4 && !v6;
}

/** The repository root: a process whose working directory is inside it is one of Kaigara's own. */
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/+$/, "");

/** Whether `pid` runs from inside this repository — a dev server `npm run dev` started — rather
 *  than something else on the machine that happens to hold the same port (Docker Desktop, a BaSyx
 *  you started yourself). Best-effort: unknown counts as "not ours", so nothing is stopped blindly. */
export function isOurs(pid) {
  try {
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const cwd = out.split("\n").find((line) => line.startsWith("n"))?.slice(1);
    return Boolean(cwd) && (cwd === REPO_ROOT || cwd.startsWith(`${REPO_ROOT}/`));
  } catch {
    return false;
  }
}

/** Who holds it, as "pid command" lines. Best-effort: `lsof` is not on every machine, and not
 *  having it costs a nicer message, not the check itself. */
export function whoHolds(port) {
  try {
    const out = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const holders = [];
    let pid = null;
    for (const line of out.split("\n")) {
      if (line.startsWith("p")) pid = line.slice(1);
      if (line.startsWith("c") && pid) holders.push(`pid ${pid} (${line.slice(1)})`);
    }
    return holders;
  } catch {
    return [];
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2]);
  const label = process.argv[3] ?? "server";
  if (!Number.isFinite(port)) {
    console.error("usage: node scripts/ports.mjs <port> [label]");
    process.exit(2);
  }
  if (!(await portFree(port))) {
    const holders = whoHolds(port);
    console.error(`\n  ${label}: port ${port} is already in use — one is already running.`);
    for (const holder of holders) console.error(`    held by ${holder}`);
    console.error(
      label.includes("stub")
        ? `  If that is a real AAS server, aim Kaigara at it and leave the stub out (npm run dev -- --no-stub).\n  If it is an old stub, stop it with:  npm run stop\n`
        : `  Stop it with:  npm run stop\n`,
    );
    process.exit(1);
  }
}
