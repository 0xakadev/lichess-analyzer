import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { LichessGameRaw } from "../analyzer/types";

declare var self: Worker;

interface AnalyzeRequest {
  id: number;
  raw: LichessGameRaw;
  username: string;
  source?: "lichess" | "stockfish";
}

self.onmessage = (ev: MessageEvent<AnalyzeRequest>) => {
  const { id, raw, username, source } = ev.data;
  try {
    const result = analyzeGame(raw, username, source);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({
      id,
      result: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
