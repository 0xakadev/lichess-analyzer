import { Chess } from "chess.js";
import { normalizeFen4 } from "./evalMath";

/**
 * Curated ECO opening theory lines so Book (📖) badges work reliably even when
 * Lichess's opening.ply is missing or stops early (e.g. 1. d4 London vs Caro-Kann).
 */
const OPENING_LINES: string[] = [
  // Open Games (1. e4 e5) — Italian / Giuoco Piano / Two Knights / Evans
  "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O a6",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 Nc3 d6 Bg5 h6",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 O-O Nxe4 Re1 d5",
  "e4 e5 Nf3 Nc6 Bc4 Be7 d4 exd4 Nxd4",
  // Ruy Lopez
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O b5 Bb3 Bb7",
  "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5",
  "e4 e5 Nf3 Nc6 Bb5 Nf6 d3 Bc5 c3 O-O O-O",
  "e4 e5 Nf3 Nc6 Bb5 f5 Nc3 fxe4 Nxe4 d5 Nxe5",
  "e4 e5 Nf3 Nc6 Bb5 Bc5 c3 Nf6 O-O O-O",
  "e4 e5 Nf3 Nc6 Bb5 d6 d4 Bd7 Nc3 Nf6",
  // Scotch / Four Knights / Petrov / Vienna / King's Gambit / Philidor
  "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4 Nxc6 bxc6 Bd3 d5",
  "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7",
  "e4 e5 Nf3 Nc6 d4 exd4 c3 dxc3 Bc4",
  "e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6",
  "e4 e5 Nf3 Nc6 Nc3 Nf6 d4 exd4 Nxd4 Bb4",
  "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Bd6 O-O O-O",
  "e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7",
  "e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7",
  "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7",
  "e4 e5 Nc3 Nf6 Bc4 Nxe4 Qh5 Nd6 Bb3 Nc6",
  "e4 e5 Nc3 Nc6 f4 exf4 Nf3 g5",
  "e4 e5 f4 exf4 Nf3 d6 d4 g5",
  "e4 e5 f4 d5 exd5 exf4 Nf3 Nf6",
  "e4 e5 Bc4 Nf6 d3 Nc6 Nf3 Bc5",
  "e4 e5 d4 exd4 Qxd4 Nc6 Qa4 Nf6",

  // Sicilian Defense
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Be3 a6 f3 b5",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 a6 O-O-O",
  "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5",
  "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Be3 Nf6 Nc3",
  "e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 c3 Nf6 Re1 O-O",
  "e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6",
  "e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O d6 c4",
  "e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 e6",
  "e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6",
  "e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6",
  "e4 c5 Nc3 d6 f4 Nc6 Nf3 g6 Bb5",
  "e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6",
  "e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 c4 Nc6",

  // French Defense
  "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6",
  "e4 e6 d4 d5 exd5 exd5 Nf3 Bd6 Bd3 Nf6 O-O O-O",
  "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7",
  "e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6",
  "e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6",
  "e4 e6 d4 d5 Nd2 c5 exd5 Qxd5 Ngf3 cxd4 Bc4",
  "e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6",
  "e4 e6 Nf3 d5 Nc3 Nf6 e5 Nfd7 d4 c5",

  // Caro-Kann Defense
  "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3",
  "e4 c6 d4 d5 e5 c5 dxc5 Nc6 Nf3 Bg4",
  "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7",
  "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Nxf6+ exf6 c3 Bd6",
  "e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4",
  "e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6",
  "e4 c6 Nf3 d5 Nc3 Bg4 h3 Bxf3 Qxf3 e6 d4",
  "e4 c6 c4 d5 exd5 cxd5 cxd5 Nf6",

  // Scandinavian / Pirc / Modern / Alekhine / Nimzowitsch / Owen
  "e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6",
  "e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 c6",
  "e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 Be2 Bg7",
  "e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O",
  "e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O",
  "e4 g6 d4 Bg7 Nc3 d6 Nf3 a6 Be2 b5",
  "e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6",
  "e4 Nf6 e5 Nd5 c4 Nb6 d4 d6 f4",
  "e4 Nc6 d4 d5 Nc3 dxe4 d5 Ne5",
  "e4 b6 d4 Bb7 Bd3 e6 Nf3 c5",

  // Queen's Gambit / Slav / Semi-Slav / London / Colle / Catalan / Trompowsky
  "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6",
  "d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Bf5",
  "d4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O",
  "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O",
  "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4",
  "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5",
  "d4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6",
  "d4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6",
  "d4 d5 Bf4 Nf6 Nf3 e6 e3 c5 c3 Nc6 Nbd2 Bd6",
  "d4 Nf6 Bf4 d5 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6",
  "d4 Nf6 Bf4 c5 e3 Qb6 Nc3 d6 Nf3",
  "d4 c6 Bf4 d5 e3 Nf6 Nf3 Bf5 c4 e6 Nc3",
  "d4 c6 Bf4 d5 e3 Bf5 c4 e6 Nc3 Nf6",
  "d4 d5 Nf3 Nf6 e3 e6 Bd3 c5 b3",
  "d4 Nf6 Bg5 Ne4 Bf4 d5 e3 c5",
  "d4 d5 c4 Nc6 Nc3 Nf6 Nf3 Bg4",

  // Indian Defenses / Dutch / Benoni / Benko
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6",
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 c5",
  "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7",
  "d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O",
  "d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3",
  "d4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O",
  "d4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Bxd2+ Qxd2",
  "d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O",
  "d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6",
  "d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6",
  "d4 f5 c4 Nf6 g3 e6 Bg2 Be7 Nf3 O-O O-O",
  "d4 f5 Nf3 Nf6 g3 e6 Bg2 d5 O-O",

  // Flank Openings (English / Réti / Bird / Polish)
  "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2",
  "c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5 Bg2 Nb6",
  "c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3",
  "c4 Nf6 Nc3 e6 e4 d5 e5 d4 exf6 dxc3 bxc3 Qxf6",
  "c4 c6 Nf3 d5 b3 Nf6 g3 Bf5 Bg2 e6",
  "Nf3 d5 d4 Nf6 c4 e6 Nc3 c6 e3",
  "Nf3 d5 g3 Nf6 Bg2 c6 O-O Bf5 d3",
  "Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O",
  "f4 d5 Nf3 Nf6 e3 g6 b3 Bg7 Bb2 O-O",
  "b4 e5 Bb2 Bxb4 Bxe5 Nf6",
  "g3 d5 Bg2 e5 d3 Nf6 Nf3 Nc6",
];

let bookFens: Set<string> | null = null;

function getBookFens(): Set<string> {
  if (bookFens) return bookFens;
  const set = new Set<string>();
  for (const line of OPENING_LINES) {
    const chess = new Chess();
    const moves = line.split(" ");
    for (const san of moves) {
      try {
        const mv = chess.move(san);
        if (!mv) break;
        set.add(normalizeFen4(chess.fen()));
      } catch {
        break;
      }
    }
  }
  bookFens = set;
  return set;
}

export function isOpeningBookFen(fen4: string): boolean {
  return getBookFens().has(fen4);
}
