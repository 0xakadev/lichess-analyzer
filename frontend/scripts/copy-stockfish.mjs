import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "node_modules", "stockfish.js");
const dstDir = join(root, "public", "stockfish");

if (!existsSync(srcDir)) {
  console.warn("[copy-stockfish] stockfish.js package not found at", srcDir);
  process.exit(0);
}

mkdirSync(dstDir, { recursive: true });
for (const file of ["stockfish.wasm.js", "stockfish.wasm", "stockfish.js"]) {
  const src = join(srcDir, file);
  if (existsSync(src)) {
    copyFileSync(src, join(dstDir, file));
  }
}
console.log("[copy-stockfish] Copied stockfish.js assets to public/stockfish/");
