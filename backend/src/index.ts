import { ANALYSIS_ENGINE_VERSION } from "./analyzer/gameAnalyzer";
import { createApp } from "./routes/api";
import { getGameStore } from "./services/gameStore";

const store = getGameStore();
await store.connectRedis();

const app = createApp({ store });
const port = Number(process.env.PORT || 4000);
const stats = store.getStats();
console.log(
  `[backend] Lichess Analyzer API (${stats.storage}, engine v${ANALYSIS_ENGINE_VERSION}) running on http://127.0.0.1:${port}`
);

export default {
  port,
  idleTimeout: 255,
  fetch: (req: Request, server?: { requestIP?: (req: Request) => { address: string } | null }) =>
    app.fetch(req, { remoteAddress: server?.requestIP?.(req)?.address }),
};
