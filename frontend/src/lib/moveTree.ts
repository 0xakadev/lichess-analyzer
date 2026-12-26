import { Chess } from "chess.js";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface MoveNode {
  id: string;
  parentId: string | null;
  fen: string;
  san: string | null;
  uci: string | null;
  from: string | null;
  to: string | null;
  ply: number;
  moveNumber: number;
  color: "white" | "black" | null;
  children: string[];
}

export interface AnalysisTree {
  rootId: string;
  startFen: string;
  nodes: Record<string, MoveNode>;
}

let nodeSeq = 1;
function nextNodeId(): string {
  return `n_${nodeSeq++}`;
}

export function createTree(startFen: string = START_FEN): AnalysisTree {
  const chess = new Chess(startFen);
  const canonicalFen = chess.fen();
  const fullMove = chess.moveNumber();
  const turn = chess.turn();
  // Root ply represents the state just BEFORE the next move
  const rootPly = (fullMove - 1) * 2 + (turn === "b" ? 1 : 0);

  return {
    rootId: "root",
    startFen: canonicalFen,
    nodes: {
      root: {
        id: "root",
        parentId: null,
        fen: canonicalFen,
        san: null,
        uci: null,
        from: null,
        to: null,
        ply: rootPly,
        moveNumber: fullMove,
        color: null,
        children: [],
      },
    },
  };
}

export function playMove(
  tree: AnalysisTree,
  activeNodeId: string,
  move: { from: string; to: string; promotion?: string } | string
): { tree: AnalysisTree; nodeId: string } | null {
  const parent = tree.nodes[activeNodeId];
  if (!parent) return null;

  let chess: Chess;
  try {
    chess = new Chess(parent.fen);
  } catch {
    return null;
  }

  let mv;
  try {
    mv = typeof move === "string" ? chess.move(move) : chess.move(move);
  } catch {
    return null;
  }
  if (!mv) return null;

  const uci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;

  // Reuse existing matching branch instead of creating duplicate sibling lines
  for (const childId of parent.children) {
    const child = tree.nodes[childId];
    if (child && child.uci === uci) {
      return { tree, nodeId: childId };
    }
  }

  const newId = nextNodeId();
  const color: "white" | "black" = mv.color === "w" ? "white" : "black";
  const nextPly = parent.ply + 1;
  const moveNumber = Math.floor((nextPly - 1) / 2) + 1;

  const newNode: MoveNode = {
    id: newId,
    parentId: parent.id,
    fen: chess.fen(),
    san: mv.san,
    uci,
    from: mv.from,
    to: mv.to,
    ply: nextPly,
    moveNumber,
    color,
    children: [],
  };

  const updatedNodes: Record<string, MoveNode> = {
    ...tree.nodes,
    [parent.id]: {
      ...parent,
      children: [...parent.children, newId],
    },
    [newId]: newNode,
  };

  return {
    tree: { ...tree, nodes: updatedNodes },
    nodeId: newId,
  };
}

export function playUciSequence(
  tree: AnalysisTree,
  activeNodeId: string,
  uciMoves: string[]
): { tree: AnalysisTree; nodeId: string } {
  let curTree = tree;
  let curId = activeNodeId;
  for (const u of uciMoves) {
    if (!u || u.length < 4) break;
    const res = playMove(curTree, curId, {
      from: u.slice(0, 2),
      to: u.slice(2, 4),
      promotion: u[4],
    });
    if (!res) break;
    curTree = res.tree;
    curId = res.nodeId;
  }
  return { tree: curTree, nodeId: curId };
}

export function getParentId(tree: AnalysisTree, nodeId: string): string | null {
  return tree.nodes[nodeId]?.parentId ?? null;
}

export function getMainChildId(tree: AnalysisTree, nodeId: string): string | null {
  return tree.nodes[nodeId]?.children[0] ?? null;
}

export function getStartNodeId(tree: AnalysisTree): string {
  return tree.rootId;
}

export function getEndNodeId(tree: AnalysisTree, fromNodeId: string = tree.rootId): string {
  let cur = fromNodeId;
  while (true) {
    const next = tree.nodes[cur]?.children[0];
    if (!next) return cur;
    cur = next;
  }
}

export function getPathToNode(tree: AnalysisTree, nodeId: string): MoveNode[] {
  const path: MoveNode[] = [];
  let cur: string | null = nodeId;
  while (cur) {
    const node: MoveNode | undefined = tree.nodes[cur];
    if (!node) break;
    path.push(node);
    cur = node.parentId;
  }
  path.reverse();
  return path;
}

export function promoteVariation(tree: AnalysisTree, nodeId: string): AnalysisTree {
  if (!tree.nodes[nodeId] || nodeId === tree.rootId) return tree;

  // Walk upward to find the nearest ancestor where this line branches off as a sideline (index > 0)
  let curId = nodeId;
  while (curId !== tree.rootId) {
    const node = tree.nodes[curId];
    if (!node || !node.parentId) break;
    const parent = tree.nodes[node.parentId];
    if (!parent) break;
    const idx = parent.children.indexOf(curId);
    if (idx > 0) {
      const nextChildren = [...parent.children];
      nextChildren.splice(idx, 1);
      nextChildren.unshift(curId);
      return {
        ...tree,
        nodes: {
          ...tree.nodes,
          [parent.id]: {
            ...parent,
            children: nextChildren,
          },
        },
      };
    }
    curId = parent.id;
  }
  return tree;
}

export function deleteBranch(
  tree: AnalysisTree,
  nodeId: string
): { tree: AnalysisTree; nextActiveId: string } {
  const target = tree.nodes[nodeId];
  if (!target || !target.parentId || nodeId === tree.rootId) {
    return { tree, nextActiveId: tree.rootId };
  }

  const parent = tree.nodes[target.parentId];
  if (!parent) return { tree, nextActiveId: tree.rootId };

  const toRemove = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (toRemove.has(id)) continue;
    toRemove.add(id);
    const n = tree.nodes[id];
    if (n) {
      for (const cid of n.children) {
        stack.push(cid);
      }
    }
  }

  const nextNodes: Record<string, MoveNode> = {};
  for (const [id, n] of Object.entries(tree.nodes)) {
    if (!toRemove.has(id)) {
      nextNodes[id] = n;
    }
  }
  nextNodes[parent.id] = {
    ...parent,
    children: parent.children.filter((cid) => cid !== nodeId),
  };

  return {
    tree: { ...tree, nodes: nextNodes },
    nextActiveId: parent.id,
  };
}

export function loadFen(fen: string): { ok: true; tree: AnalysisTree } | { ok: false; error: string } {
  const trimmed = fen.trim();
  if (!trimmed) {
    return { ok: false, error: "Please enter a FEN string." };
  }
  try {
    const tree = createTree(trimmed);
    return { ok: true, tree };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid FEN string.",
    };
  }
}

export function loadPgn(
  pgn: string
): { ok: true; tree: AnalysisTree; lastNodeId: string } | { ok: false; error: string } {
  const trimmed = pgn.trim();
  if (!trimmed) {
    return { ok: false, error: "Please enter a PGN string." };
  }

  try {
    const chess = new Chess();
    chess.loadPgn(trimmed, { strict: false });
    const headers = chess.getHeaders();
    const startFen = headers.FEN && headers.FEN.trim() ? headers.FEN.trim() : START_FEN;
    const history = chess.history();

    let tree = createTree(startFen);
    let lastNodeId = tree.rootId;
    for (const san of history) {
      const res = playMove(tree, lastNodeId, san);
      if (!res) break;
      tree = res.tree;
      lastNodeId = res.nodeId;
    }
    return { ok: true, tree, lastNodeId };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid PGN string.",
    };
  }
}

function serializeBranch(tree: AnalysisTree, nodeId: string, forceMoveNum: boolean): string[] {
  const tokens: string[] = [];
  let curId: string | undefined = nodeId;
  let needNum = forceMoveNum;

  while (curId) {
    const node: MoveNode | undefined = tree.nodes[curId];
    if (!node || !node.san) break;

    if (node.color === "white") {
      tokens.push(`${node.moveNumber}. ${node.san}`);
    } else if (needNum) {
      tokens.push(`${node.moveNumber}... ${node.san}`);
    } else {
      tokens.push(node.san);
    }

    const parent: MoveNode | null = node.parentId ? tree.nodes[node.parentId] : null;
    if (parent && parent.children.length > 1 && parent.children[0] === node.id) {
      for (let i = 1; i < parent.children.length; i++) {
        const varTokens = serializeBranch(tree, parent.children[i], true);
        if (varTokens.length > 0) {
          tokens.push(`(${varTokens.join(" ")})`);
        }
      }
      needNum = node.color === "white";
    } else {
      needNum = false;
    }

    curId = node.children[0];
  }

  return tokens;
}

export function exportPgn(tree: AnalysisTree): string {
  const root = tree.nodes[tree.rootId];
  if (!root) return "";

  const headers: string[] = [];
  if (tree.startFen !== START_FEN) {
    headers.push(`[SetUp "1"]`);
    headers.push(`[FEN "${tree.startFen}"]`);
  }

  const parts: string[] = [];
  if (root.children.length > 0) {
    const mainFirst = tree.nodes[root.children[0]];
    if (mainFirst && mainFirst.san) {
      if (mainFirst.color === "white") {
        parts.push(`${mainFirst.moveNumber}. ${mainFirst.san}`);
      } else {
        parts.push(`${mainFirst.moveNumber}... ${mainFirst.san}`);
      }
      for (let i = 1; i < root.children.length; i++) {
        const varTokens = serializeBranch(tree, root.children[i], true);
        if (varTokens.length > 0) {
          parts.push(`(${varTokens.join(" ")})`);
        }
      }
      if (mainFirst.children[0]) {
        parts.push(...serializeBranch(tree, mainFirst.children[0], root.children.length > 1 && mainFirst.color === "white"));
      }
    }
  }

  const body = parts.join(" ");
  if (headers.length > 0) {
    return body ? `${headers.join("\n")}\n\n${body}` : headers.join("\n");
  }
  return body;
}

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNTS: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const PIECE_ORDER = ["q", "r", "b", "n", "p"] as const;
const PIECE_GLYPHS: Record<"w" | "b", Record<string, string>> = {
  w: { q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};

export interface MaterialSummary {
  whiteDiff: number;
  blackDiff: number;
  capturedByWhite: string[];
  capturedByBlack: string[];
}

export function getMaterialSummary(fen: string): MaterialSummary {
  const boardPart = fen.split(" ")[0] ?? "";
  const wCounts: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const bCounts: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  let wMat = 0;
  let bMat = 0;

  for (let i = 0; i < boardPart.length; i++) {
    const ch = boardPart[i];
    const lower = ch.toLowerCase();
    const val = PIECE_VALUES[lower];
    if (!val) continue;
    if (ch === lower) {
      bCounts[lower]++;
      bMat += val;
    } else {
      wCounts[lower]++;
      wMat += val;
    }
  }

  const capturedByWhite: string[] = [];
  const capturedByBlack: string[] = [];
  for (const p of PIECE_ORDER) {
    const missingB = Math.max(0, START_COUNTS[p] - bCounts[p]);
    const missingW = Math.max(0, START_COUNTS[p] - wCounts[p]);
    for (let i = 0; i < missingB; i++) capturedByWhite.push(PIECE_GLYPHS.b[p]);
    for (let i = 0; i < missingW; i++) capturedByBlack.push(PIECE_GLYPHS.w[p]);
  }

  const diff = wMat - bMat;
  return {
    whiteDiff: diff > 0 ? diff : 0,
    blackDiff: diff < 0 ? -diff : 0,
    capturedByWhite,
    capturedByBlack,
  };
}

export function flipFenTurnForThreat(fen: string): string | null {
  try {
    const chess = new Chess(fen);
    if (chess.isCheck() || chess.isGameOver()) {
      return null;
    }
    const parts = chess.fen().split(" ");
    if (parts.length < 4) return null;
    parts[1] = parts[1] === "w" ? "b" : "w";
    parts[3] = "-";
    const flipped = parts.join(" ");
    // Verify flipped FEN is legal (opponent isn't left in check)
    new Chess(flipped);
    return flipped;
  } catch {
    return null;
  }
}

export function formatPvWithMoveNumbers(
  fen: string,
  pvSan: string[]
): Array<{ plyOffset: number; label: string; san: string }> {
  const parts = fen.split(" ");
  let turn: "w" | "b" = parts[1] === "b" ? "b" : "w";
  let moveNum = parseInt(parts[5] ?? "1", 10) || 1;
  const out: Array<{ plyOffset: number; label: string; san: string }> = [];

  for (let i = 0; i < pvSan.length; i++) {
    const san = pvSan[i];
    if (turn === "w") {
      out.push({ plyOffset: i, label: `${moveNum}. ${san}`, san });
      turn = "b";
    } else {
      out.push({ plyOffset: i, label: i === 0 ? `${moveNum}... ${san}` : san, san });
      turn = "w";
      moveNum++;
    }
  }
  return out;
}
