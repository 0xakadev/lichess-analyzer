import { existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { createConnection } from "node:net";

const ROOT = dirname(import.meta.dir);
const PGDATA = join(ROOT, "backend", "data", "pgdata");
const PGLOG = join(ROOT, "backend", "data", "postgres.log");
const PG_HOST = process.env.PGHOST || "127.0.0.1";
const PG_PORT = Number(process.env.PGPORT || 5432);

function checkPortOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(1000);
    sock.on("connect", () => done(true));
    sock.on("error", () => done(false));
    sock.on("timeout", () => done(false));
  });
}

async function runCmd(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

async function ensureDatabase(dbName: string): Promise<void> {
  const check = await runCmd([
    "psql",
    "-h",
    PG_HOST,
    "-p",
    String(PG_PORT),
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-tAc",
    `SELECT 1 FROM pg_database WHERE datname='${dbName}'`,
  ]);
  if (check.code === 0 && check.stdout.trim() === "1") {
    return;
  }
  const create = await runCmd([
    "psql",
    "-h",
    PG_HOST,
    "-p",
    String(PG_PORT),
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-c",
    `CREATE DATABASE "${dbName}"`,
  ]);
  if (create.code !== 0 && !create.stderr.includes("already exists")) {
    throw new Error(`Failed to create database ${dbName}: ${create.stderr}`);
  }
}

async function main() {
  const action = process.argv[2] || "start";
  if (action === "stop") {
    if (existsSync(join(PGDATA, "postmaster.pid"))) {
      const res = await runCmd(["pg_ctl", "-D", PGDATA, "-m", "fast", "stop"]);
      console.log(res.stdout.trim() || res.stderr.trim() || "[postgres] Stopped.");
    } else {
      console.log("[postgres] Not running.");
    }
    return;
  }

  let running = await checkPortOpen(PG_HOST, PG_PORT);
  if (!running) {
    mkdirSync(join(ROOT, "backend", "data"), { recursive: true });
    if (!existsSync(join(PGDATA, "PG_VERSION"))) {
      console.log(`[postgres] Initializing local PostgreSQL cluster at ${PGDATA}...`);
      const init = await runCmd([
        "initdb",
        "--username=postgres",
        "--auth=trust",
        "--encoding=UTF8",
        "--locale=C",
        "-D",
        PGDATA,
      ]);
      if (init.code !== 0) {
        throw new Error(`initdb failed: ${init.stderr}`);
      }
    }

    console.log(`[postgres] Starting PostgreSQL on ${PG_HOST}:${PG_PORT}...`);
    const start = await runCmd([
      "pg_ctl",
      "-D",
      PGDATA,
      "-l",
      PGLOG,
      "-o",
      `-k /tmp -h ${PG_HOST} -p ${PG_PORT}`,
      "start",
    ]);
    if (start.code !== 0) {
      throw new Error(`pg_ctl start failed: ${start.stderr}\n${start.stdout}`);
    }

    for (let i = 0; i < 20; i++) {
      running = await checkPortOpen(PG_HOST, PG_PORT);
      if (running) break;
      await Bun.sleep(250);
    }
    if (!running) {
      throw new Error(`PostgreSQL did not become reachable on ${PG_HOST}:${PG_PORT}`);
    }
  } else {
    console.log(`[postgres] Already listening on ${PG_HOST}:${PG_PORT}.`);
  }

  await ensureDatabase("lichess_analyzer");
  await ensureDatabase("lichess_analyzer_test");
  console.log("[postgres] Ready (databases: lichess_analyzer, lichess_analyzer_test).");
}

main().catch((err) => {
  console.error("[postgres] Error:", err);
  process.exit(1);
});
