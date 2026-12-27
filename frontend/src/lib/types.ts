export type SpeedFilter = "all" | "bullet" | "blitz" | "rapid" | "classical";
export type ColorFilter = "all" | "white" | "black";
export type DaysFilter = "all" | "30" | "90" | "365";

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

export type SpecialBadgeType =
  | "critical"
  | "free_piece"
  | "fork"
  | "winner"
  | "checkmate_dark"
  | "checkmate_light"
  | "draw_dark"
  | "draw_light"
  | "resign_dark"
  | "resign_light"
  | "timeout_dark"
  | "timeout_light";

export interface GlobalFilters {
  speed: SpeedFilter;
  color: ColorFilter;
  days: DaysFilter;
  from?: string | null;
  to?: string | null;
}

export type BoardTheme = "chesscom" | "walnut" | "slate" | "ocean" | "midnight";
export type PieceStyle = "staunty" | "flat" | "bold" | "vintage";
export type BoardBorderStyle = "clean" | "framed" | "minimal";
export type AnimationSpeed = "fast" | "normal" | "off";

export interface UserSettings {
  boardTheme: BoardTheme;
  pieceStyle: PieceStyle;
  boardBorder: BoardBorderStyle;
  showCoordinates: boolean;
  animationSpeed: AnimationSpeed;
  soundEnabled: boolean;
  soundVolume: number;
  defaultFilters: GlobalFilters;
  defaultDepth: number;
  defaultMultiPv: number;
  sidebarCollapsed: boolean;
}

export interface SyncState {
  username: string;
  usernameLower: string;
  status: "idle" | "running" | "done" | "error";
  mode: "quick" | "incremental" | "full";
  fetchedCount: number;
  analyzedCount: number;
  newGamesCount?: number;
  updatedGamesCount?: number;
  skippedCount: number;
  totalInDb?: number;
  totalExpected: number | null;
  hasMoreOnLichess?: boolean;
  fullAnalyzed?: boolean;
  message?: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
}

export interface BadgeCounts {
  book: number;
  brilliant: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  forced?: number;
  interesting: number;
  inaccuracy: number;
  mistake: number;
  miss: number;
  blunder: number;
}

export interface GameSummaryItem {
  id: string;
  rated?: number;
  speed: string;
  perf?: string;
  created_at: number;
  status: string;
  user_color: "white" | "black";
  result: "win" | "loss" | "draw";
  user_rating: number | null;
  user_rating_diff: number | null;
  opponent_name: string;
  opponent_rating: number | null;
  opening_eco: string | null;
  opening_name: string | null;
  clock_initial?: number | null;
  clock_increment?: number | null;
  ply_count: number;
  has_analysis: number;
  user_accuracy: number | null;
  opponent_accuracy: number | null;
  user_acpl: number | null;
  opening_accuracy?: number | null;
  middlegame_accuracy?: number | null;
  endgame_accuracy?: number | null;
  estimated_rating: number | null;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
  misses: number;
  brilliants: number;
  greats: number;
  books?: number;
  bests?: number;
  excellents?: number;
  goods?: number;
  loss_reason: string | null;
  loss_phase?: string | null;
  turning_point_ply: number | null;
  max_advantage_cp?: number | null;
  time_trouble_blunders?: number;
}

export interface RatingPoint {
  id: string;
  speed: string;
  created_at: number;
  user_rating: number;
  user_rating_diff: number | null;
  result: string;
  opponent_name: string;
}

export interface OverviewResponse {
  username: string;
  totalSyncedGames: number;
  lastSyncedAt: number | null;
  fullAnalyzed?: boolean;
  hasMoreOnLichess?: boolean;
  profile: {
    id: string;
    username: string;
    flair?: string;
    createdAt?: number;
    seenAt?: number;
    url?: string;
    profile?: { flag?: string; location?: string; bio?: string };
    playTime?: { total?: number; tv?: number };
    perfs?: Record<string, { games: number; rating: number; rd: number; prog: number; prov?: boolean }>;
    count?: { all: number; rated: number; win: number; loss: number; draw: number };
  } | null;
  perfs: Record<string, unknown>;
  summary: {
    total: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    analyzedCount: number;
    avgAccuracy: number | null;
    avgAcpl: number | null;
    avgOpeningAcc: number | null;
    avgMiddlegameAcc: number | null;
    avgEndgameAcc: number | null;
    blunders: number;
    mistakes: number;
    inaccuracies: number;
    misses: number;
    brilliants: number;
    greats: number;
    books?: number;
    bests?: number;
    excellents?: number;
    goods?: number;
    timeTroubleBlunders: number;
  };
  bySpeed: {
    speed: string;
    games: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    currentRating: number | null;
    avgAccuracy: number | null;
    avgAcpl: number | null;
    blunders: number;
    flags: number;
  }[];
  ratingHistory: RatingPoint[];
  insights: {
    id: string;
    title: string;
    stat: string;
    description: string;
    href: string;
    tone: "danger" | "warning" | "info" | "success";
  }[];
  recentGames: GameSummaryItem[];
}

export interface AnalyzedMove {
  ply: number;
  moveNumber: number;
  color: "white" | "black";
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  phase: "opening" | "middlegame" | "endgame";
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

export interface PatternEventItem {
  id?: number;
  game_id: string;
  speed: string;
  user_color: "white" | "black";
  created_at: number;
  category: "mistake" | "missed_pattern";
  pattern_type: string;
  label?: string;
  ply: number;
  phase: string;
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
  opponent_name?: string;
  opponent_rating?: number | null;
  opening_name?: string | null;
  game_result?: string;
}

export interface TradeEventItem {
  id?: number;
  game_id: string;
  speed: string;
  user_color: "white" | "black";
  game_result: "win" | "loss" | "draw";
  created_at: number;
  ply: number;
  phase: string;
  trade_type: string;
  trade_label?: string;
  initiator: "user" | "opponent";
  material_context: "ahead" | "equal" | "behind";
  material_diff_before: number;
  quality: "good" | "neutral" | "bad" | "blunder";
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
  opponent_name?: string;
  opponent_rating?: number | null;
  opening_name?: string | null;
}

export interface GameDetailResponse {
  meta: {
    id: string;
    username_lower: string;
    rated: boolean;
    variant: string;
    speed: string;
    perf: string;
    created_at: number;
    last_move_at: number;
    status: string;
    user_color: "white" | "black";
    result: "win" | "loss" | "draw";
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
    has_analysis: boolean;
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
    loss_reason: string | null;
    loss_reason_label: string | null;
    loss_phase: string | null;
    turning_point_ply: number | null;
    max_advantage_cp: number | null;
    eval_at_move10_cp: number | null;
    castled_move: number | null;
    developed_minors_m10: number | null;
    early_queen_move: number | null;
    time_trouble_blunders: number;
    whitePlayer?: { user?: { name: string }; rating?: number; ratingDiff?: number };
    blackPlayer?: { user?: { name: string }; rating?: number; ratingDiff?: number };
  };
  analyzed: {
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
      reason: string | null;
      phase: string | null;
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
  };
  patterns: PatternEventItem[];
  trades: TradeEventItem[];
}
