export type Speed = "ultraBullet" | "bullet" | "blitz" | "rapid" | "classical" | "correspondence";
export type Color = "white" | "black";
export type Result = "win" | "loss" | "draw";
export type Phase = "opening" | "middlegame" | "endgame";

export type MoveClassification =
  | "book"
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "forced"
  | "interesting"
  | "inaccuracy"
  | "mistake"
  | "miss"
  | "blunder";

export type MistakePatternType =
  | "hanging_piece"
  | "missed_threat"
  | "king_safety"
  | "back_rank_vuln"
  | "time_trouble_blunder"
  | "bad_trade_blunder"
  | "greedy_pawn_grab"
  | "endgame_error";

export type MissedPatternType =
  | "missed_mate"
  | "missed_fork"
  | "missed_hanging_capture"
  | "missed_pin_skewer"
  | "missed_discovered_attack"
  | "missed_simplification"
  | "missed_back_rank"
  | "missed_promotion";

export type PatternType = MistakePatternType | MissedPatternType;

export type TradeType =
  | "queen_trade"
  | "bishop_for_knight"
  | "knight_for_bishop"
  | "bishop_for_bishop"
  | "knight_for_knight"
  | "rook_trade"
  | "exchange_sacrifice"
  | "unequal_trade"
  | "missed_simplification";

export type TradeQuality = "good" | "neutral" | "bad" | "blunder";

export type LossReason =
  | "blunder_throw"
  | "tactical_collapse"
  | "time_flag"
  | "time_trouble_blunder"
  | "opening_disaster"
  | "endgame_throw"
  | "positional_squeeze"
  | "bad_trade"
  | "other";

export interface LichessEvalEntry {
  eval?: number;
  mate?: number;
  secondEval?: number;
  secondMate?: number;
  best?: string;
  variation?: string;
  judgment?: {
    name: "Inaccuracy" | "Mistake" | "Blunder";
    comment: string;
  };
}

export interface LichessGameRaw {
  id: string;
  rated: boolean;
  variant: string;
  speed: string;
  perf: string;
  createdAt: number;
  lastMoveAt: number;
  status: string;
  source?: string;
  players: {
    white: {
      user?: { name: string; id: string; flair?: string };
      rating?: number;
      ratingDiff?: number;
      aiLevel?: number;
      analysis?: {
        inaccuracy: number;
        mistake: number;
        blunder: number;
        acpl: number;
        accuracy?: number;
        phases?: {
          opening?: number;
          middlegame?: number;
          endgame?: number;
        };
      };
    };
    black: {
      user?: { name: string; id: string; flair?: string };
      rating?: number;
      ratingDiff?: number;
      aiLevel?: number;
      analysis?: {
        inaccuracy: number;
        mistake: number;
        blunder: number;
        acpl: number;
        accuracy?: number;
        phases?: {
          opening?: number;
          middlegame?: number;
          endgame?: number;
        };
      };
    };
  };
  winner?: "white" | "black";
  opening?: {
    eco: string;
    name: string;
    ply: number;
  };
  moves?: string;
  clocks?: number[];
  analysis?: LichessEvalEntry[];
  clock?: {
    initial: number;
    increment: number;
    totalTime?: number;
  };
  division?: {
    middle?: number;
    end?: number;
  };
}

export interface AnalyzedMove {
  ply: number; // 0-indexed ply
  moveNumber: number; // 1-indexed full move
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  phase: Phase;
  clockRemainingSec: number | null;
  timeSpentSec: number | null;
  evalBeforeCp: number | null;
  evalAfterCp: number | null;
  mateBefore: number | null;
  mateAfter: number | null;
  winPctBefore: number | null;
  winPctAfter: number | null;
  winPctLoss: number | null;
  cpLoss: number | null;
  accuracy: number | null;
  classification: MoveClassification | null;
  bestSan: string | null;
  bestUci: string | null;
  variation: string | null;
  variationMovesSan: string[];
  lichessJudgment: string | null;
  coachNote: string;
  isUserMove: boolean;
  captured: string | null;
  piece: string;
  isCheck: boolean;
  isCapture: boolean;
  materialWhite: number;
  materialBlack: number;
}

export interface PatternEvent {
  game_id: string;
  username_lower: string;
  speed: string;
  user_color: Color;
  created_at: number;
  category: "mistake" | "missed_pattern";
  pattern_type: PatternType;
  ply: number;
  phase: Phase;
  fen_before: string;
  played_san: string;
  played_uci: string;
  best_san: string;
  best_uci: string;
  variation: string | null;
  eval_before_cp: number;
  eval_after_cp: number;
  cp_loss: number;
  win_pct_loss: number;
  clock_remaining_sec: number | null;
  explanation: string;
}

export interface TradeEvent {
  game_id: string;
  username_lower: string;
  speed: string;
  user_color: Color;
  game_result: Result;
  created_at: number;
  ply: number;
  phase: Phase;
  trade_type: TradeType;
  initiator: "user" | "opponent";
  material_context: "ahead" | "equal" | "behind";
  material_diff_before: number;
  quality: TradeQuality;
  eval_before_cp: number;
  eval_after_cp: number;
  eval_delta_cp: number;
  fen_before: string;
  played_san: string;
  played_uci: string;
  best_san: string | null;
  best_uci: string | null;
  recapture_san: string | null;
  explanation: string;
}

export interface OpeningPositionEvent {
  game_id: string;
  username_lower: string;
  speed: string;
  user_color: Color;
  game_result: Result;
  created_at: number;
  ply: number;
  fen_before: string;
  move_san: string;
  move_uci: string;
  fen_after: string;
  is_user_move: number;
  eval_after_cp: number | null;
  cp_loss: number | null;
  best_san: string | null;
  best_uci: string | null;
  classification: MoveClassification | null;
}

export interface BadgeCounts {
  book: number;
  brilliant: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  forced: number;
  interesting: number;
  inaccuracy: number;
  mistake: number;
  miss: number;
  blunder: number;
}

export interface AnalyzedGamePayload {
  moves: AnalyzedMove[];
  division: { middle: number | null; end: number | null };
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteEstimatedRating: number | null;
  blackEstimatedRating: number | null;
  whiteBadges: BadgeCounts;
  blackBadges: BadgeCounts;
  whitePhases: { opening: number | null; middlegame: number | null; endgame: number | null };
  blackPhases: { opening: number | null; middlegame: number | null; endgame: number | null };
  lossDiagnosis: {
    reason: LossReason | null;
    phase: Phase | null;
    turningPointPly: number | null;
    maxAdvantageCp: number | null;
    summary: string | null;
  };
  openingStats: {
    evalAtMove10Cp: number | null;
    castledMove: number | null;
    developedMinorsM10: number;
    earlyQueenMove: number | null;
  };
  clockStats: {
    timeTroubleBlunders: number;
    avgMoveTimeSec: number | null;
  };
  analysisSource: "lichess" | "stockfish" | "none";
}

export interface GameRow {
  id: string;
  username_lower: string;
  rated: number;
  variant: string;
  speed: string;
  perf: string;
  created_at: number;
  last_move_at: number;
  status: string;
  user_color: Color;
  result: Result;
  user_rating: number | null;
  user_rating_diff: number | null;
  opponent_name: string;
  opponent_rating: number | null;
  opening_eco: string | null;
  opening_name: string | null;
  opening_ply: number | null;
  clock_initial: number | null;
  clock_increment: number | null;
  ply_count: number;
  has_analysis: number;
  user_accuracy: number | null;
  opponent_accuracy: number | null;
  user_acpl: number | null;
  opening_accuracy: number | null;
  middlegame_accuracy: number | null;
  endgame_accuracy: number | null;
  estimated_rating: number | null;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
  misses: number;
  brilliants: number;
  greats: number;
  books: number;
  bests: number;
  excellents: number;
  goods: number;
  loss_reason: LossReason | null;
  loss_phase: Phase | null;
  turning_point_ply: number | null;
  max_advantage_cp: number | null;
  eval_at_move10_cp: number | null;
  castled_move: number | null;
  developed_minors_m10: number | null;
  early_queen_move: number | null;
  time_trouble_blunders: number;
  raw_json: string;
  analyzed_json: string;
}

export interface GameAnalysisResult {
  game: GameRow;
  patternEvents: PatternEvent[];
  tradeEvents: TradeEvent[];
  openingPositions: OpeningPositionEvent[];
  analyzed: AnalyzedGamePayload;
}

export interface FilterParams {
  speed?: string;
  color?: string;
  days?: number | null;
  since?: number | null;
  until?: number | null;
}

export const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export const PIECE_NAMES: Record<string, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};
