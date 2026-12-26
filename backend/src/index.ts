import { ANALYSIS_ENGINE_VERSION } from "./analyzer/gameAnalyzer";
import { ensureDbReady } from "./db/postgres";
import { migrateSqliteToPostgresIfEmpty } from "./db/migrateFromSqlite";
import { getAppMeta, reanalyzeStoredGames, setAppMeta } from "./db/queries";
import { createApp } from "./routes/api";

const pool = await ensureDbReady();
await migrateSqliteToPostgresIfEmpty(pool);

const currentEngineVersion = await getAppMeta(pool, "analysis_engine_version");
if (currentEngineVersion !== String(ANALYSIS_ENGINE_VERSION)) {
  const startMs = Date.now();
  console.log(
    `[backend] Upgrading stored games to analysis engine v${ANALYSIS_ENGINE_VERSION} (was ${currentEngineVersion ?? "v1"})...`
  );
  const count = await reanalyzeStoredGames(pool);
  await setAppMeta(pool, "analysis_engine_version", String(ANALYSIS_ENGINE_VERSION));
  console.log(
    `[backend] Engine v${ANALYSIS_ENGINE_VERSION} re-analysis complete: ${count} games updated in ${Date.now() - startMs}ms.`
  );
}

const app = createApp({ pool });
const port = Number(process.env.PORT || 4000);
console.log(`[backend] Lichess Analyzer API (PostgreSQL, engine v${ANALYSIS_ENGINE_VERSION}) running on http://127.0.0.1:${port}`);

export default {
  port,
  idleTimeout: 255,
  fetch: (req: Request, server?: { requestIP?: (req: Request) => { address: string } | null }) =>
    app.fetch(req, { remoteAddress: server?.requestIP?.(req)?.address }),
};
