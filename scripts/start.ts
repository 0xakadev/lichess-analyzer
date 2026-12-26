import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = dirname(import.meta.dir);
const BACKEND_DIR = join(ROOT, "backend");
const FRONTEND_DIR = join(ROOT, "frontend");
const BUILD_ID_PATH = join(FRONTEND_DIR, ".next", "BUILD_ID");

const args = new Set(process.argv.slice(2));
const forceBuild = args.has("--build");
const noRestart = args.has("--no-restart");

const BACKEND_PORT = Number(process.env.BACKEND_PORT || process.env.PORT || 4000);
const FRONTEND_PORT = Number(process.env.FRONTEND_PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const FRONTEND_LOCAL_URL = `http://127.0.0.1:${FRONTEND_PORT}`;

let shuttingDown = false;

interface ManagedChild {
  name: string;
  proc: Bun.Subprocess | null;
  restarts: number[];
  intentionalRestart?: boolean;
}

const managed: ManagedChild[] = [];

function readBuildId(): string | null {
  try {
    if (!existsSync(BUILD_ID_PATH)) return null;
    const id = readFileSync(BUILD_ID_PATH, "utf8").trim();
    return id || null;
  } catch {
    return null;
  }
}

async function pipePrefixed(
  stream: ReadableStream<Uint8Array> | null,
  prefix: string,
  target: NodeJS.WriteStream
): Promise<void> {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx = buf.indexOf("\n");
      while (idx !== -1) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        target.write(`${prefix} ${line}\n`);
        idx = buf.indexOf("\n");
      }
    }
    const tail = buf.trim();
    if (tail) {
      target.write(`${prefix} ${tail}\n`);
    }
  } catch {
    // Stream closed during shutdown
  }
}

async function waitForHttp(url: string, label: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) throw new Error("Shutdown requested");
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // Not ready yet
    }
    await Bun.sleep(250);
  }
  throw new Error(`${label} did not respond with HTTP 200 at ${url} within ${timeoutMs}ms`);
}

function spawnService(
  entry: ManagedChild,
  cmd: string[],
  cwd: string,
  extraEnv: Record<string, string>
): void {
  const proc = Bun.spawn(cmd, {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: "production",
      ...extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  entry.proc = proc;

  void pipePrefixed(proc.stdout, `[${entry.name}]`, process.stdout);
  void pipePrefixed(proc.stderr, `[${entry.name}]`, process.stderr);

  void proc.exited.then(async (code) => {
    if (shuttingDown) return;
    if (entry.intentionalRestart) {
      entry.intentionalRestart = false;
      console.log(`[supervisor] Reloading ${entry.name} with new production build...`);
      spawnService(entry, cmd, cwd, extraEnv);
      return;
    }
    console.error(`[supervisor] ${entry.name} exited unexpectedly with code ${code}`);
    if (noRestart) {
      await shutdown(code || 1);
      return;
    }
    const now = Date.now();
    entry.restarts = entry.restarts.filter((t) => now - t < 60_000);
    if (entry.restarts.length >= 3) {
      console.error(`[supervisor] ${entry.name} crashed 3+ times within 60s; aborting.`);
      await shutdown(1);
      return;
    }
    entry.restarts.push(now);
    console.log(`[supervisor] Restarting ${entry.name} in 1.5s...`);
    await Bun.sleep(1500);
    if (!shuttingDown) {
      spawnService(entry, cmd, cwd, extraEnv);
    }
  });
}

async function shutdown(exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[supervisor] Shutting down services cleanly...");
  for (const entry of managed) {
    if (entry.proc) {
      try {
        entry.proc.kill("SIGTERM");
      } catch {
        // already exited
      }
    }
  }
  await Promise.race([
    Promise.all(managed.map((e) => e.proc?.exited ?? Promise.resolve(0))),
    Bun.sleep(5000),
  ]);
  for (const entry of managed) {
    if (entry.proc && entry.proc.exitCode === null) {
      try {
        entry.proc.kill("SIGKILL");
      } catch {
        // already exited
      }
    }
  }
  console.log("[supervisor] Stopped.");
  process.exit(exitCode);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

async function main(): Promise<void> {
  console.log("[supervisor] Starting PostgreSQL...");
  const pg = Bun.spawn(["bun", "run", "scripts/ensure-postgres.ts", "start"], {
    cwd: ROOT,
    stdout: "inherit",
    stderr: "inherit",
  });
  const pgCode = await pg.exited;
  if (pgCode !== 0) {
    process.exit(pgCode);
  }

  if (forceBuild || !existsSync(BUILD_ID_PATH)) {
    console.log(
      forceBuild
        ? "[supervisor] --build flag set; building frontend for production..."
        : "[supervisor] Production build missing (frontend/.next/BUILD_ID); running next build..."
    );
    const build = Bun.spawn(["bun", "run", "build"], {
      cwd: FRONTEND_DIR,
      env: { ...process.env, NODE_ENV: "production" },
      stdout: "inherit",
      stderr: "inherit",
    });
    const buildCode = await build.exited;
    if (buildCode !== 0) {
      console.error("[supervisor] Frontend production build failed.");
      process.exit(buildCode);
    }
  }

  const backendEntry: ManagedChild = { name: "backend", proc: null, restarts: [] };
  const frontendEntry: ManagedChild = { name: "frontend", proc: null, restarts: [] };
  managed.push(backendEntry, frontendEntry);

  console.log(`[supervisor] Starting backend API on ${BACKEND_URL}...`);
  spawnService(backendEntry, ["bun", "src/index.ts"], BACKEND_DIR, {
    PORT: String(BACKEND_PORT),
  });
  await waitForHttp(`${BACKEND_URL}/api/health`, "Backend API", 60_000);
  console.log(`[supervisor] Backend healthy at ${BACKEND_URL}/api/health`);

  console.log(`[supervisor] Starting Next.js production server on http://${HOST}:${FRONTEND_PORT}...`);
  spawnService(
    frontendEntry,
    ["./node_modules/.bin/next", "start", "--hostname", HOST, "--port", String(FRONTEND_PORT)],
    FRONTEND_DIR,
    {
      BACKEND_URL,
      PORT: String(FRONTEND_PORT),
    }
  );
  await waitForHttp(FRONTEND_LOCAL_URL, "Frontend Next.js server", 30_000);

  console.log("");
  console.log("============================================================");
  console.log("  Lichess Analyzer is LIVE (Production Mode)");
  console.log(`  Website:  http://localhost:${FRONTEND_PORT}`);
  console.log(`  API:      ${BACKEND_URL}/api/health`);
  console.log("  Press Ctrl+C to stop both services.");
  console.log("============================================================");
  console.log("");

  const reloadChild = (entry: ManagedChild) => {
    if (!entry.proc || entry.proc.exitCode !== null) return;
    const targetProc = entry.proc;
    entry.intentionalRestart = true;
    try {
      targetProc.kill("SIGTERM");
      setTimeout(() => {
        if (targetProc.exitCode === null) {
          try {
            targetProc.kill("SIGKILL");
          } catch {
            // already exited
          }
        }
      }, 1500);
    } catch {
      entry.intentionalRestart = false;
    }
  };

  // Watch BUILD_ID so running `bun run build` cleanly reloads backend & frontend without serving stale code/CSS
  let activeBuildId = readBuildId();
  const buildWatcher = setInterval(() => {
    if (shuttingDown) {
      clearInterval(buildWatcher);
      return;
    }
    const nextBuildId = readBuildId();
    if (nextBuildId && activeBuildId && nextBuildId !== activeBuildId) {
      activeBuildId = nextBuildId;
      console.log(`[supervisor] Detected new build (${nextBuildId}); restarting backend & frontend...`);
      reloadChild(backendEntry);
      reloadChild(frontendEntry);
    } else if (nextBuildId && !activeBuildId) {
      activeBuildId = nextBuildId;
    }
  }, 2000);

  await new Promise(() => {
    // Keep supervisor alive until SIGINT / SIGTERM or child abort
  });
}

main().catch(async (err) => {
  console.error("[supervisor] Startup error:", err);
  await shutdown(1);
});
