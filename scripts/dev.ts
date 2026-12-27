const backend = Bun.spawn(["bun", "--cwd", "backend", "run", "dev"], {
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
});

const frontend = Bun.spawn(["bun", "--cwd", "frontend", "run", "dev"], {
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
});

function cleanup() {
  backend.kill();
  frontend.kill();
  process.exit(0);
}

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

await Promise.all([backend.exited, frontend.exited]);
