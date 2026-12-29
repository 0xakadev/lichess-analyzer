import { Chess, type Square } from "chess.js";
import { normalizeFen4 } from "./evalMath";

/**
 * Curated ECO opening theory lines so Book (📖) badges work reliably even when
 * Lichess's opening.ply is missing or stops early (e.g. 1. d4 London vs Caro-Kann).
 */
const OPENING_LINES: string[] = [
  // Open Games (1. e4 e5) — Italian / Giuoco Piano / Two Knights / Evans / Hungarian
  "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O a6 a4 Ba7",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 e5 d5 Bb5 Ne4 cxd4 Bb4+",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 Nc3 d6 Bg5 h6 Bh4 g5 Bg3",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O d6 c3 a6 Re1 Ba7",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O d6 cxd4",
  "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Be7 d4 Na5",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O h3 a6",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Be2 h6 Nf3 e4",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7 Kxf7 Qf3+ Ke6",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 Bc5 Nxf7 Bxf2+ Kf1 Qe7",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 O-O Nxe4 Re1 d5 Bxd5 Qxd5 Nc3",
  "e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 e5 d5 Bb5 Ne4 Nxd4",
  "e4 e5 Nf3 Nc6 Bc4 Be7 d4 exd4 Nxd4 Nf6 Nc3 O-O",

  // Ruy Lopez
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 exd5 Nxd5 Nxe5",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O h3 Bb7 d3 d6",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6 c3",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O b5 Bb3 Bb7 d3 Be7",
  "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 d3 b5 Bb3 Bc5",
  "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Qd6 d3 f6",
  "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 d4 exd4 Qxd4 Qxd4 Nxd4",
  "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8",
  "e4 e5 Nf3 Nc6 Bb5 Nf6 d3 Bc5 c3 O-O O-O d6",
  "e4 e5 Nf3 Nc6 Bb5 f5 Nc3 fxe4 Nxe4 d5 Nxe5 dxe4 Nxc6 Qd5",
  "e4 e5 Nf3 Nc6 Bb5 Bc5 c3 Nf6 O-O O-O d4",
  "e4 e5 Nf3 Nc6 Bb5 d6 d4 Bd7 Nc3 Nf6 Bxc6 Bxc6 Qd3",

  // Scotch / Four Knights / Petrov / Vienna / King's Gambit / Philidor / Ponziani / Center
  "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4 Nxc6 bxc6 Bd3 d5 exd5 cxd5 O-O O-O",
  "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4",
  "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Qh4 Nc3 Bb4 Be2 Qxe4",
  "e4 e5 Nf3 Nc6 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2",
  "e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6 Bg5 Bxc3 bxc3",
  "e4 e5 Nf3 Nc6 Nc3 Nf6 d4 exd4 Nxd4 Bb4 Nxc6 bxc6 Bd3 d5",
  "e4 e5 Nf3 Nc6 c3 Nf6 d4 Nxe4 d5 Ne7 Nxe5",
  "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Bd6 O-O O-O c4",
  "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 Nc3 Nxc3 dxc3 Be7",
  "e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7 Nxd7 Bxd7 O-O",
  "e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Bf4 O-O",
  "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O",
  "e4 e5 Nc3 Nf6 Bc4 Nxe4 Qh5 Nd6 Bb3 Nc6 Nb5 g6 Qf3 f5 Qd5",
  "e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3",
  "e4 e5 Nc3 Nc6 f4 exf4 Nf3 g5 d4 g4 Bc4",
  "e4 e5 f4 exf4 Nf3 d6 d4 g5 h4 g4 Ng1",
  "e4 e5 f4 d5 exd5 exf4 Nf3 Nf6 Bc4 Nxd5 O-O",
  "e4 e5 Bc4 Nf6 d3 Nc6 Nf3 Bc5 c3 d6",
  "e4 e5 Bc4 Nf6 d3 c6 Nf3 d5 Bb3",
  "e4 e5 d4 exd4 Qxd4 Nc6 Qa4 Nf6 Nf3 Bc5",
  "e4 e5 d4 exd4 c3 d5 exd5 Qxd5 cxd4 Nc6 Nf3 Bg4",

  // Sicilian Defense
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O Be3 Be6",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bc4 e6 Bb3 b5",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 f3 e5 Nb3 Be6 Be3",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be2 Bg7 O-O O-O Be3 Nc6",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Be3 a6 f3 b5 Qd2",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 g4 h6",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 a6 O-O-O Bd7",
  "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bc4 e6 Be3",
  "e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 c4 Nc6 Nc3 Nf6 d4 cxd4 Nxd4 g6",
  "e4 c5 Nf3 d6 Bb5+ Nd7 d4 cxd4 Qxd4 a6 Bxd7+ Bxd7",
  "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Nd5",
  "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Be3 Nf6 Nc3 O-O Be2 d6",
  "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 e5 Nb5 d6 N1c3 a6 Na3 b5",
  "e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 c3 Nf6 Re1 O-O d4 cxd4 cxd4 d5",
  "e4 c5 Nf3 Nc6 Bb5 e6 O-O Nge7 Re1 a6 Bf1",
  "e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6 Bd3 Nf6 O-O",
  "e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 a6 Nxc6 bxc6 Bd3 d5",
  "e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O d6 c4 Be7",
  "e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Nxc6 bxc6 e5 Nd5",
  "e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 e6 Bd3 Nc6 O-O",
  "e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 Bc4 Nb6 Bb3",
  "e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 e5 Qd2",
  "e4 c5 Nc3 d6 f4 Nc6 Nf3 g6 Bb5 Bd7 O-O Bg7 d3",
  "e4 c5 Nc3 e6 g3 d5 exd5 exd5 Bg2 d4",
  "e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6 O-O Nf6",
  "e4 c5 b4 cxb4 a3 d5 exd5 Qxd5 Nf3",

  // French Defense
  "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4",
  "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Bd7 Be2 Nge7",
  "e4 e6 d4 d5 exd5 exd5 Nf3 Bd6 Bd3 Nf6 O-O O-O Bg5",
  "e4 e6 d4 d5 exd5 exd5 c4 Nf6 Nc3 Bb4",
  "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4",
  "e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6 Be3",
  "e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7",
  "e4 e6 d4 d5 Nc3 Nf6 Bg5 Bb4 e5 h6 Bd2 Bxc3 bxc3 Ne4 Qg4",
  "e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6+ Nxf6",
  "e4 e6 d4 d5 Nd2 c5 exd5 Qxd5 Ngf3 cxd4 Bc4 Qd6 O-O Nf6 Nb3 Nc6 Nbxd4",
  "e4 e6 d4 d5 Nd2 c5 exd5 exd5 Ngf3 Nc6 Bb5 Bd6",
  "e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6 Ne2",
  "e4 e6 Nf3 d5 Nc3 Nf6 e5 Nfd7 d4 c5",

  // Caro-Kann Defense
  "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 cxd4 Nxd4 Ne7",
  "e4 c6 d4 d5 e5 Bf5 h4 h5 Bd3 Bxd3 Qxd3 e6",
  "e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4 Bg6 Nge2 c5 h4 h6",
  "e4 c6 d4 d5 e5 c5 dxc5 Nc6 Nf3 Bg4 c3 e6",
  "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3",
  "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Nxf6+ exf6 c3 Bd6 Bd3 O-O",
  "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Ng5 Ngf6 Bd3 e6 N1f3 Bd6",
  "e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4 Qb3",
  "e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6 Bg5",
  "e4 c6 d4 d5 f3 dxe4 fxe4 e5 Nf3",
  "e4 c6 Nf3 d5 Nc3 Bg4 h3 Bxf3 Qxf3 e6 d4 Nf6",
  "e4 c6 Nf3 d5 Nc3 dxe4 Nxe4 Nf6 Nxf6+ exf6",
  "e4 c6 c4 d5 exd5 cxd5 cxd5 Nf6 Nc3 Nxd5",

  // Scandinavian / Pirc / Modern / Alekhine / Nimzowitsch / Owen
  "e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5",
  "e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 c6 g3 Bf5",
  "e4 d5 exd5 Qxd5 Nc3 Qa5 Bc4 Nf6 d3 c6",
  "e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 Be2 Bg7 O-O O-O",
  "e4 d5 exd5 Nf6 c4 c6 dxc6 Nxc6",
  "e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O c6",
  "e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3",
  "e4 d6 d4 Nf6 Nc3 g6 Be3 c6 Qd2 b5",
  "e4 g6 d4 Bg7 Nc3 d6 Nf3 a6 Be2 b5 O-O Bb7",
  "e4 g6 d4 Bg7 Nf3 d6 c3 Nf6 Nbd2 O-O",
  "e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7",
  "e4 Nf6 e5 Nd5 c4 Nb6 d4 d6 f4 dxe5 fxe5 Nc6",
  "e4 Nc6 d4 d5 Nc3 dxe4 d5 Ne5 Qd4 Ng6",
  "e4 b6 d4 Bb7 Bd3 e6 Nf3 c5 c3 Nf6",

  // Queen's Gambit / Slav / Semi-Slav / London / Colle / Catalan / Trompowsky / Jobava
  "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6",
  "d4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 e3 c6 Nf3 Qa5",
  "d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Bf5 Qf3 Bg6",
  "d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3",
  "d4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O dxc4 Qc2",
  "d4 d5 c4 e6 Nf3 Nf6 Nc3 c5 cxd5 Nxd5 e4 Nxc3 bxc3",
  "d4 d5 c4 e6 Nf3 Nf6 Nc3 Bb4 Bg5 h6 Bxf6 Qxf6",
  "d4 d5 c4 e6 Nf3 c5 cxd5 exd5 g3 Nc6 Bg2 Nf6 O-O",
  "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6",
  "d4 d5 c4 dxc4 e4 e5 Nf3 exd4 Bxc4 Nc6 O-O",
  "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4",
  "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 a6",
  "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 Bg5 h6 Bh4 dxc4 e4 g5 Bg3 b5",
  "d4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6 Nh4 Bg6",
  "d4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Bf4 Nc6 e3",
  "d4 d5 c4 Nc6 Nc3 Nf6 Nf3 Bg4 cxd5 Nxd5 e4",
  "d4 d5 c4 e5 dxe5 d4 Nf3 Nc6",
  "d4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O",
  "d4 d5 Bf4 Nf6 Nf3 e6 e3 c5 c3 Nc6 Nbd2 Bd6 Bg3",
  "d4 d5 Bf4 c5 e3 Nc6 c3 Nf6 Nd2 Qb6",
  "d4 Nf6 Bf4 d5 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3",
  "d4 Nf6 Bf4 c5 e3 Qb6 Nc3 d6 Nf3 g6",
  "d4 c6 Bf4 d5 e3 Nf6 Nf3 Bf5 c4 e6 Nc3",
  "d4 c6 Bf4 d5 e3 Bf5 c4 e6 Nc3 Nf6",
  "d4 d5 Nc3 Nf6 Bf4 e6 e3 Bd6",
  "d4 Nf6 Nc3 d5 Bf4 a6 e3 c5",
  "d4 d5 Nf3 Nf6 e3 e6 Bd3 c5 b3 Nc6 Bb2 Bd6 O-O",
  "d4 d5 Nf3 Nf6 e3 c5 c3 Nc6 Bd3 Bg4",
  "d4 Nf6 Bg5 Ne4 Bf4 d5 e3 c5 Bd3 Nf6 c3",
  "d4 Nf6 Bg5 d5 e3 c5 Bxf6 gxf6",

  // Indian Defenses / Dutch / Benoni / Benko
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7",
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 d5 a5",
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 c5 d5 e6 Qd2",
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f4 O-O Nf3 c5 d5 e6",
  "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Be2 O-O Nf3 e5",
  "d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nc6 O-O",
  "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2",
  "d4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4 Qxc4 O-O e4",
  "d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O dxc4 Bxc4",
  "d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 d5",
  "d4 Nf6 c4 e6 Nc3 Bb4 f3 d5 a3 Bxc3+ bxc3 c5 cxd5 Nxd5",
  "d4 Nf6 c4 e6 Nc3 Bb4 Nf3 c5 g3 cxd4 Nxd4 O-O",
  "d4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O Nc3 Ne4",
  "d4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Bxd2+ Qxd2 O-O Nc3 d5",
  "d4 Nf6 c4 e6 Nf3 c5 d5 exd5 cxd5 d6 Nc3 g6",
  "d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6",
  "d4 Nf6 c4 e6 g3 c5 d5 exd5 cxd5 d6 Nc3 g6",
  "d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7",
  "d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4 Bxf1 Kxf1 g6",
  "d4 f5 c4 Nf6 g3 e6 Bg2 Be7 Nf3 O-O O-O d5",
  "d4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6",
  "d4 f5 Nf3 Nf6 g3 e6 Bg2 d5 O-O Bd6 c4 c6",

  // Flank Openings (English / Réti / Bird / Polish / Larsen / KIA)
  "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7",
  "c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5 Bg2 Nb6 Nf3 Nc6 O-O",
  "c4 e5 g3 Nf6 Bg2 d5 cxd5 Nxd5 Nc3 Nb6",
  "c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 Nf6 O-O O-O d4",
  "c4 c5 Nf3 Nc6 Nc3 e5 g3 g6 Bg2 Bg7 O-O",
  "c4 Nf6 Nc3 e6 e4 d5 e5 d4 exf6 dxc3 bxc3 Qxf6 d4",
  "c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7 Bg5 O-O e3",
  "c4 Nf6 g3 e5 Bg2 d5 cxd5 Nxd5 Nc3",
  "c4 e6 Nf3 d5 g3 Nf6 Bg2 Be7 O-O O-O",
  "c4 c6 Nf3 d5 b3 Nf6 g3 Bf5 Bg2 e6 O-O",
  "Nf3 d5 d4 Nf6 c4 e6 Nc3 c6 e3 Nbd7",
  "Nf3 d5 g3 Nf6 Bg2 c6 O-O Bf5 d3 e6 Nbd2",
  "Nf3 d5 g3 c5 Bg2 Nc6 d4 e6 O-O Nf6 c4",
  "Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O Be2 e5",
  "f4 d5 Nf3 Nf6 e3 g6 b3 Bg7 Bb2 O-O Be2 c5",
  "b4 e5 Bb2 Bxb4 Bxe5 Nf6 Nf3 O-O e3",
  "b3 e5 Bb2 Nc6 e3 d5 Bb5 Bd6",
  "g3 d5 Bg2 e5 d3 Nf6 Nf3 Nc6 O-O Be7",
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

export type OpeningCharacter = "Open" | "Semi-Open" | "Closed" | "Semi-Closed" | "Flank" | "Hypermodern";

export interface OpeningFamilyPlan {
  id: string;
  ecoPrefixes: string[];
  nameKeywords: string[];
  familyName: string;
  pawnStructure: string;
  character: OpeningCharacter;
  whitePlan: string;
  blackPlan: string;
  typicalPieces: string;
  pawnBreaks: string[];
  keySquares: string[];
  commonTraps: string[];
  principles: string[];
}

export const OPENING_FAMILY_PLANS: OpeningFamilyPlan[] = [
  {
    id: "italian",
    ecoPrefixes: ["C50", "C51", "C52", "C53", "C54", "C55", "C56", "C57", "C58", "C59"],
    nameKeywords: ["italian", "giuoco", "two knights", "evans", "fried liver"],
    familyName: "Italian Game",
    pawnStructure: "Symmetrical e4/e5 center with c3–d3 or c3–d4 tension",
    character: "Open",
    whitePlan: "Castle quickly, build a central pawn duo with c3 and d4, and maneuver Nb1–d2–f1–g3 toward the kingside.",
    blackPlan: "Develop harmoniously, retreat the bishop to a7 if challenged, contest d5, and counter-attack e4.",
    typicalPieces: "White: Bc4/b3, Nf3, c3, Nbd2, Re1, O-O · Black: Bc5/a7, Nf6, Nc6, d6, O-O",
    pawnBreaks: ["d4 (White)", "d5 (Black)", "f5 (Black counterplay)"],
    keySquares: ["f7", "d5", "f5"],
    commonTraps: ["Ignoring Ng5 hitting f7 in Two Knights", "Allowing early Nxe4–d5 fork tricks after Bg5/O-O", "Pinning Nf6 with Bg5 before castling and running into h6/g5"],
    principles: ["Develop minors toward the center before pushing wing pawns", "Castle before launching f-file attacks", "Protect f7/f2 diagonals early"],
  },
  {
    id: "ruy_lopez",
    ecoPrefixes: ["C6", "C7", "C8", "C9"],
    nameKeywords: ["ruy lopez", "spanish"],
    familyName: "Ruy Lopez",
    pawnStructure: "Classical closed or tension-rich e4/e5 chain (c3–d4 vs c5–d6)",
    character: "Open",
    whitePlan: "Pressure the e5 pawn indirectly, play c3 and d4, tuck the bishop on c2, and maneuver Nd2–f1–g3/e3.",
    blackPlan: "Reposition the knight via Na5 to push c5, defend e5 solidly, and fight for dark-square counterplay (Marshall d5 or Chigorin Na5).",
    typicalPieces: "White: Bb5→a4→b3→c2, Re1, c3, d4, Nbd2 · Black: a6, Be7, O-O, b5, Bb7/d6, c5",
    pawnBreaks: ["d4 (White)", "c5 (Black)", "d5 (Marshall/Black)"],
    keySquares: ["d5", "f5", "e5"],
    commonTraps: ["Noah's Ark Trap trapping the b3 bishop with c5–c4", "Taking Bxc6+ without a concrete reason to part with the bishop pair", "Leaving e4 undefended after O-O Nxe4"],
    principles: ["Respect the bishop pair and retreat to b3/c2 instead of trading prematurely", "Secure the center with Re1 before expanding", "Avoid weakening b3–g8 diagonals"],
  },
  {
    id: "scotch_four_knights",
    ecoPrefixes: ["C44", "C45", "C46", "C47", "C48", "C49"],
    nameKeywords: ["scotch", "four knights", "ponziani"],
    familyName: "Scotch & Central Open Games",
    pawnStructure: "Open central files after d4 exd4 Nxd4",
    character: "Open",
    whitePlan: "Exploit central space and active piece development after opening the d-file; target f7/c6 weaknesses.",
    blackPlan: "Strike back immediately with Bc5, Qf6, or d5 after Nxc6 bxc6; neutralize White's space.",
    typicalPieces: "White: Nd4, Nc3, Be3, Qd2/c4 · Black: Bc5/Bb4, Nf6, d6/d5, O-O",
    pawnBreaks: ["d5 (Black)", "e5 (White)", "f4 (White)"],
    keySquares: ["d4", "d5", "f7"],
    commonTraps: ["Leaving the d4 knight under-defended against Bc5/Qf6", "Blindly trading knights on c6 without checking central control"],
    principles: ["Fight for the center with tempo", "Keep pieces coordinated on open lines", "Castle early before chasing pawns"],
  },
  {
    id: "petrov_philidor",
    ecoPrefixes: ["C41", "C42", "C43"],
    nameKeywords: ["petrov", "petroff", "russian", "philidor"],
    familyName: "Petrov & Philidor Defenses",
    pawnStructure: "Solid central symmetry (Petrov) or cramped e5/d6 wedge (Philidor)",
    character: "Open",
    whitePlan: "Maintain a space advantage, open lines with d4/c4, and pressure Black's cramped coordination or d5 outpost.",
    blackPlan: "Hold e5 solidly, complete kingside castling without dropping f7, and free the position with d5 or c6.",
    typicalPieces: "White: d4, Bd3/c4, Nc3, O-O, Re1 · Black: d5/d6, Nf6, Be7/d6, Nbd7, O-O",
    pawnBreaks: ["d5 (Black)", "c4 (White)", "f4 (White)"],
    keySquares: ["e5", "d5", "f7"],
    commonTraps: ["Mirroring Nxe5 Nxe4?? Qe2 trapping the knight in the Petrov", "Legal's Mate tactics on f7/e5 after Bg4 in the Philidor"],
    principles: ["Do not copycat moves blindly without checking checks and pins", "Break out cleanly with d5 before falling behind in development"],
  },
  {
    id: "sicilian",
    ecoPrefixes: ["B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"],
    nameKeywords: ["sicilian", "najdorf", "dragon", "scheveningen", "sveshnikov", "alapin", "kan", "taimanov"],
    familyName: "Sicilian Defense",
    pawnStructure: "Asymmetrical Open Sicilian (Black 2 center pawns vs 1, semi-open c-file)",
    character: "Semi-Open",
    whitePlan: "Use faster development and kingside space (f4/f3–g4–h4 or Bc4/Be3) to attack Black's king before counterplay arrives.",
    blackPlan: "Generate rapid queenside counterplay along the c-file (Rc8, b5–b4) and time the liberating d5 or e5 break.",
    typicalPieces: "White: Nd4, Nc3, Be3, Qd2, O-O-O or O-O · Black: Nf6, Nc6/d7, a6/g6, Qc7, Rc8",
    pawnBreaks: ["d5 (Black)", "e5 (White/Black)", "f5 (White)", "b5 (Black)"],
    keySquares: ["d5", "d4", "c4", "e5"],
    commonTraps: ["Leaving the d6 pawn backward or forgetting Nd5 sacrifices", "Delaying castling in sharp opposite-side castling races", "Pushing f4/g4 without securing the center against d5"],
    principles: ["In asymmetrical fights, tempo is everything", "Counter a wing attack by striking in the center", "Control the critical d5 outpost"],
  },
  {
    id: "french",
    ecoPrefixes: ["C0", "C1"],
    nameKeywords: ["french", "winawer", "tarrasch", "advance french", "rubinstein"],
    familyName: "French Defense",
    pawnStructure: "Locked central chain (White e5–d4 vs Black e6–d5–c5)",
    character: "Semi-Open",
    whitePlan: "Clamp down with e5, protect the d4 base, attack Black's kingside (Qg4, f4–f5), and keep Black's c8 bishop hemmed in.",
    blackPlan: "Hammer the d4 base immediately with c5, Nc6, Qb6, and follow up with f6 to undermine White's e5 spearhead.",
    typicalPieces: "White: c3, Bd3, Nf3, O-O, f4 · Black: c5, Nc6, Qb6, Nge7–f5, Bd7",
    pawnBreaks: ["c5 (Black)", "f6 (Black)", "f5 (White)", "c4 (Black)"],
    keySquares: ["d4", "e5", "f5"],
    commonTraps: ["Blocking the c-pawn break by putting Nc6 before c5", "Allowing Qg4 hitting g7 when Black trades off dark-square bishop", "Neglecting the d4 pawn after Qb6"],
    principles: ["Attack the base of the pawn chain (d4)", "Never block the c-pawn in closed e6/d5 chains", "Look to trade off your bad light-squared bishop"],
  },
  {
    id: "caro_kann",
    ecoPrefixes: ["B1"],
    nameKeywords: ["caro-kann", "caro kann", "panov"],
    familyName: "Caro-Kann Defense",
    pawnStructure: "Solid Slav-like chain (c6–d5 vs d4–e5) with light-squared bishop outside the chain",
    character: "Semi-Open",
    whitePlan: "Seize space with e5 or open lines against the bishop (h4–h5, Ng3), aiming for central initiative and kingside threats.",
    blackPlan: "Develop Bf5/Bg4 outside the pawn chain before playing e6, then undermine White's center with c5 and achieve an endgame edge.",
    typicalPieces: "White: d4, e5/Bd3, Nf3, h4, c3 · Black: Bf5/g6, e6, c5, Nc6, Ne7",
    pawnBreaks: ["c5 (Black)", "f6 (Black)", "f4 (White)", "h5 (White)"],
    keySquares: ["d5", "e5", "e4", "f5"],
    commonTraps: ["Leaving the Bf5 trapped after h4 without creating the h6/h5 escape square", "Playing e6 before getting the light-squared bishop outside"],
    principles: ["Solve the light-squared bishop early", "Challenge the center with c5 before White consolidates", "Be careful of quick mating patterns on e6/f7"],
  },
  {
    id: "scandinavian_pirc_modern",
    ecoPrefixes: ["B0"],
    nameKeywords: ["scandinavian", "pirc", "modern", "alekhine", "owen", "nimzowitsch"],
    familyName: "Scandinavian & Hypermodern Defenses",
    pawnStructure: "Open early queen confrontation (Scandinavian) or compact fianchetto shell (Pirc/Modern)",
    character: "Hypermodern",
    whitePlan: "Occupy the center boldly with pawns, gain tempos against the early queen or knight, and castle safely before attacking.",
    blackPlan: "Stay resilient without dropping tempos, reposition the queen safely (Qa5/Qd6 + c6), or strike the overextended center with c5/e5.",
    typicalPieces: "White: e4, d4, Nc3, Nf3, Be3/Bc4 · Black: Bg7, d6/c6, Nf6, Nbd7, O-O",
    pawnBreaks: ["c5 (Black)", "e5 (Black)", "e5/f5 (White)"],
    keySquares: ["d5", "e5", "c5"],
    commonTraps: ["Leaving the queen exposed to tempo attacks like Nc3, Bd2, Nf3", "Pushing f4/e5 recklessly before castling"],
    principles: ["Avoid moving the same piece repeatedly in the opening", "Challenge an oversized pawn center with pawn breaks, not hopes"],
  },
  {
    id: "queens_gambit_slav",
    ecoPrefixes: ["D0", "D1", "D2", "D3", "D4", "D5", "D6"],
    nameKeywords: ["queen's gambit", "slav", "semi-slav", "tarrasch", "ragozin", "albin", "chigorin"],
    familyName: "Queen's Gambit & Slav Complex",
    pawnStructure: "Central d4/d5 tension with c4 lever (Carlsbad, Slav, or IQP structures)",
    character: "Closed",
    whitePlan: "Keep central pressure, develop smoothly, execute the minority attack (b4–b5) or central e4 break.",
    blackPlan: "Solidly support d5, free the light-squared bishop, and equalize with timely c5 or e5 breaks.",
    typicalPieces: "White: c4, Nc3, Nf3, Bg5/f4, e3, Rc1 · Black: d5, e6/c6, Nf6, Nbd7, Be7, O-O",
    pawnBreaks: ["e4 (White)", "c5 (Black)", "e5 (Black)", "b5 (White minority attack)"],
    keySquares: ["c5", "e4", "d5"],
    commonTraps: ["Blocking the c-pawn in QGD with Nc6 before c5", "Greedily trying to cling to the c4 gambit pawn and getting crushed in development"],
    principles: ["Contest the center with c-pawn breaks, don't trap your own c-pawn", "Respect the strength of the f1/c4 bishop pair", "Transition favorably into endgame pawn structures"],
  },
  {
    id: "london_colle",
    ecoPrefixes: ["D02", "D03", "D04", "D05"],
    nameKeywords: ["london", "colle", "torre", "trompowsky", "jobava", "stonewall"],
    familyName: "London & d4 Systems",
    pawnStructure: "Solid d4–e3–c3 pyramid targeting the e5 outpost",
    character: "Closed",
    whitePlan: "Establish a harmonious triangle (c3–d4–e3), clamp onto e5 with Ne5, and build a kingside attack.",
    blackPlan: "Challenge immediately with c5 and Nc6, hit the b2 pawn with Qb6, or fight for the e5 square with Bd6.",
    typicalPieces: "White: Bf4, e3, c3, Nf3, Nbd2, Bd3 · Black: d5, c5, Nc6, Nf6, Bd6/Qb6",
    pawnBreaks: ["c5 (Black)", "e4 (White)", "e5 (Black)"],
    keySquares: ["e5", "b2", "c5"],
    commonTraps: ["Playing autopilot London moves against c5+Qb6 leaving b2 undefended", "Trading the Bf4 bishop poorly without keeping e5 control"],
    principles: ["Play actively—don't treat system openings as autopilot", "Watch the b2 square once the dark-squared bishop leaves c1"],
  },
  {
    id: "indian_defenses",
    ecoPrefixes: ["E0", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9"],
    nameKeywords: ["king's indian", "grunfeld", "grünfeld", "nimzo", "queen's indian", "catalan", "bogo"],
    familyName: "Indian Defenses & Catalan",
    pawnStructure: "Dynamic fight for the center (space vs piece pressure & fianchetto diagonals)",
    character: "Hypermodern",
    whitePlan: "Claim the center with pawns, restrain Black's breaks, and break through on the queenside (c5) or center (e4–e5).",
    blackPlan: "Pressure the center with pieces (Bb4, Bg7, Nf6), avoid passive defense, and launch a thematic counter-break (e5, c5, or d5).",
    typicalPieces: "White: d4, c4, Nc3, Nf3, e4/g3 · Black: Nf6, g6/e6, Bg7/Bb4, O-O, d6/d5",
    pawnBreaks: ["e5 (Black KID)", "f5 (Black KID)", "c5 (White/Black)", "d5 (Grünfeld/Nimzo)"],
    keySquares: ["e4", "d5", "c5", "e5"],
    commonTraps: ["Allowing White a completely uncontested e4+d4+c4 center with no pawn break", "Forgetting to castle before starting a kingside f5 pawn storm"],
    principles: ["Give up central pawns only in exchange for concrete pressure against them", "In closed King's Indian chains, attack where your pawns point"],
  },
  {
    id: "benoni_dutch",
    ecoPrefixes: ["A4", "A5", "A6", "A7", "A8", "A9"],
    nameKeywords: ["benoni", "benko", "dutch"],
    familyName: "Benoni, Benko & Dutch",
    pawnStructure: "Asymmetrical space imbalances (d5 wedge or weakened f-file/e5)",
    character: "Semi-Closed",
    whitePlan: "Exploit the central space advantage (e4–e5) or weakened dark squares around Black's king (Dutch).",
    blackPlan: "Push b5/a6 for queenside activity (Benoni/Benko) or build a kingside attack via e5/g5 (Dutch).",
    typicalPieces: "White: d4/d5, c4, Nc3, Nf3, e4/g3 · Black: Nf6, c5/f5, g6/e6, Bg7/Be7, O-O",
    pawnBreaks: ["e5 (White/Black)", "b5 (Black Benoni)", "f5 (Black Dutch)"],
    keySquares: ["e5", "e6", "b5", "d6"],
    commonTraps: ["Weakening the a2–g8 / e1–h4 king diagonals carelessly in the Dutch", "Allowing White's central e5 breakthrough while uncastled"],
    principles: ["Ensure king safety whenever pushing the f-pawn", "Create immediate counterplay on your active wing"],
  },
  {
    id: "flank",
    ecoPrefixes: ["A0", "A1", "A2", "A3"],
    nameKeywords: ["english", "reti", "réti", "bird", "polish", "larsen", "king's indian attack", "zuke"],
    familyName: "Flank & Réti Openings",
    pawnStructure: "Flexible transpositional control via c4, g3, b3, or Nf3",
    character: "Flank",
    whitePlan: "Control the center from the flanks, keep structural flexibility, and fianchetto Bg2/Bb2 to exert long-diagonal pressure.",
    blackPlan: "Occupy the center solidly with d5/e5 when allowed, develop harmoniously, and avoid giving White an unopposed long diagonal.",
    typicalPieces: "White: g3, Bg2, Nf3, c4, Nc3, O-O · Black: d5/e5, Nf6, Nc6, Be7/Bg7, O-O",
    pawnBreaks: ["d4 (White)", "c4 (White)", "d5 (Black)", "e5 (Black)"],
    keySquares: ["d5", "e4", "c5"],
    commonTraps: ["Losing central control completely by delaying d- and e-pawns too long", "Hanging the rook on a1/h1 on the opened fianchetto diagonal"],
    principles: ["Flank setups must still fight for central squares", "Stay flexible and exploit transpositions"],
  },
];

const DEFAULT_OPENING_PLAN: OpeningFamilyPlan = {
  id: "general",
  ecoPrefixes: [],
  nameKeywords: [],
  familyName: "Classical Opening Principles",
  pawnStructure: "Open fight for central space and piece coordination",
  character: "Open",
  whitePlan: "Occupy the center, develop knights before bishops, castle early, and connect rooks.",
  blackPlan: "Equalize by contesting the center, developing efficiently without duplicate piece moves, and securing king safety.",
  typicalPieces: "Central pawns on e/d files, knights on c3/f3 (c6/f6), active bishops, castled king",
  pawnBreaks: ["d4 / d5", "e4 / e5", "c4 / c5"],
  keySquares: ["e4", "d4", "e5", "d5"],
  commonTraps: ["Early queen raids losing tempos", "Leaving the king stuck in the center past move 8–10"],
  principles: ["Control the center", "Develop every minor piece before repeating moves", "Castle early to safeguard the king"],
};

export function lookupOpeningPlan(eco?: string | null, openingName?: string | null): OpeningFamilyPlan {
  const nameLower = (openingName ?? "").toLowerCase();
  const ecoNorm = (eco ?? "").trim().toUpperCase();

  if (nameLower) {
    for (const plan of OPENING_FAMILY_PLANS) {
      if (plan.nameKeywords.some((kw) => nameLower.includes(kw))) {
        return plan;
      }
    }
  }

  if (ecoNorm) {
    // Prefer longer (more specific) ECO prefixes first
    const bySpecificity = [...OPENING_FAMILY_PLANS].sort(
      (a, b) => Math.max(0, ...b.ecoPrefixes.map((p) => p.length)) - Math.max(0, ...a.ecoPrefixes.map((p) => p.length))
    );
    for (const plan of bySpecificity) {
      if (plan.ecoPrefixes.some((p) => ecoNorm.startsWith(p))) {
        return plan;
      }
    }
  }

  return DEFAULT_OPENING_PLAN;
}

export type DeviationPrincipleCode =
  | "premature_queen"
  | "moving_same_piece_twice"
  | "neglecting_king_safety"
  | "ceding_center"
  | "blocking_pawn_break"
  | "passive_development"
  | "tactical_blunder";

export interface DeviationPrincipleDiagnostic {
  code: DeviationPrincipleCode;
  label: string;
  severity: "high" | "medium" | "low";
  summary: string;
  advice: string;
}

export function classifyOpeningDeviation(input: {
  fenBefore: string;
  moveSan: string;
  moveUci: string;
  bestSan: string | null;
  bestUci: string | null;
  ply: number;
  avgCpLoss: number;
  openingName?: string | null;
}): DeviationPrincipleDiagnostic {
  const { fenBefore, moveSan, moveUci, bestSan, bestUci, ply, avgCpLoss, openingName } = input;
  const moveNum = Math.floor(ply / 2) + 1;
  const from = moveUci.slice(0, 2);
  const to = moveUci.slice(2, 4);
  const isCapture = moveSan.includes("x");
  const isCastle = moveSan === "O-O" || moveSan === "O-O-O";
  const bestIsCastle = bestSan === "O-O" || bestSan === "O-O-O";

  let movedPieceType: string | null = null;
  let movedColor: "w" | "b" = "w";
  let kingInCenter = false;
  let bestDevelops = false;
  try {
    const chess = new Chess(fenBefore);
    movedColor = chess.turn();
    const p = chess.get(from as Square);
    movedPieceType = p?.type ?? null;
    const kingSq = chess.findPiece({ type: "k", color: movedColor })[0];
    if (kingSq === "e1" || kingSq === "e8") kingInCenter = true;
    if (bestUci && bestUci.length >= 4) {
      const bp = chess.get(bestUci.slice(0, 2) as Square);
      if (bp && (bp.type === "n" || bp.type === "b")) {
        const homeRank = movedColor === "w" ? "1" : "8";
        if (bestUci[1] === homeRank) bestDevelops = true;
      }
    }
  } catch {
    // ignore malformed FEN
  }

  // 1. Tactical blunder out of the opening
  if (avgCpLoss >= 180) {
    return {
      code: "tactical_blunder",
      label: "Tactical Oversight",
      severity: "high",
      summary: `${moveSan} drops roughly ${(avgCpLoss / 100).toFixed(2)} pawns immediately on move ${moveNum}.`,
      advice: bestSan
        ? `Check opponent forcing replies (checks, captures, threats) before committing; ${bestSan} keeps the position sound.`
        : "Slow down after leaving theory and scan opponent checks, captures, and threats first.",
    };
  }

  // 2. Premature queen sortie
  if (movedPieceType === "q" && moveNum <= 6 && !isCapture) {
    return {
      code: "premature_queen",
      label: "Premature Queen Sortie",
      severity: "high",
      summary: `Bringing the queen out on move ${moveNum} (${moveSan}) hands your opponent free development tempos.`,
      advice: bestSan
        ? `Develop knights and bishops first (${bestSan}) and bring the queen out once your minor pieces are active.`
        : "Develop minor pieces toward the center before moving the queen.",
    };
  }

  // 3. Neglecting king safety (weakening f-pawn or ignoring castling)
  const weakensFPawn =
    movedPieceType === "p" &&
    ((movedColor === "w" && (from === "f2" || to === "f3" || to === "f4")) ||
      (movedColor === "b" && (from === "f7" || to === "f6" || to === "f5")));
  if ((bestIsCastle && !isCastle) || (weakensFPawn && kingInCenter && moveNum <= 9)) {
    return {
      code: "neglecting_king_safety",
      label: "Neglecting King Safety",
      severity: "high",
      summary: weakensFPawn
        ? `Pushing the f-pawn (${moveSan}) with the king still on ${movedColor === "w" ? "e1" : "e8"} exposes dangerous diagonals.`
        : `Delaying castling with ${moveSan} leaves your king exposed in the center.`,
      advice: bestIsCastle
        ? `Prioritize ${bestSan} to tuck your king away and connect the rooks.`
        : `Secure king safety before launching flank attacks${bestSan ? ` — prefer ${bestSan}.` : "."}`,
    };
  }

  // 4. Blocking critical c/d pawn break
  const opLower = (openingName ?? "").toLowerCase();
  const isClosedChain =
    opLower.includes("french") ||
    opLower.includes("caro") ||
    opLower.includes("queen's gambit") ||
    opLower.includes("slav") ||
    opLower.includes("london");
  if (
    isClosedChain &&
    movedPieceType === "n" &&
    ((movedColor === "w" && to === "c3") || (movedColor === "b" && to === "c6"))
  ) {
    return {
      code: "blocking_pawn_break",
      label: "Blocking Key Pawn Break",
      severity: "medium",
      summary: `Placing the knight on ${to} (${moveSan}) can block your thematic c-pawn break against the center.`,
      advice: bestSan
        ? `Preserve the c-pawn lever (c4/c5) by playing ${bestSan} first.`
        : "Keep your c-pawn flexible so you can challenge the center with c4 or c5.",
    };
  }

  // 5. Moving the same piece twice
  const homeRank = movedColor === "w" ? "1" : "8";
  if (
    moveNum <= 9 &&
    movedPieceType &&
    (movedPieceType === "n" || movedPieceType === "b") &&
    from[1] !== homeRank &&
    !isCapture &&
    bestDevelops
  ) {
    return {
      code: "moving_same_piece_twice",
      label: "Moving Same Piece Twice",
      severity: "medium",
      summary: `${moveSan} moves an already-developed minor piece again while others remain on the back rank.`,
      advice: bestSan
        ? `Complete development with ${bestSan} before repositioning active pieces.`
        : "Develop a new piece each turn unless forced by a direct threat.",
    };
  }

  // 6. Ceding the center
  const isCenterTarget = ["e4", "d4", "e5", "d5", "c4", "c5"].includes(to);
  const isEdgePawn =
    movedPieceType === "p" &&
    ["a", "b", "g", "h"].includes(from[0]) &&
    moveNum <= 8;
  if ((bestSan && ["e4", "d4", "e5", "d5", "c4", "c5"].some((sq) => bestSan.includes(sq)) && !isCenterTarget) || isEdgePawn) {
    return {
      code: "ceding_center",
      label: "Ceding the Center",
      severity: "medium",
      summary: `${moveSan} concedes central initiative instead of fighting for the key e4/d4/e5/d5 squares.`,
      advice: bestSan
        ? `Challenge the center actively with ${bestSan}.`
        : "Contest the center early before starting wing pawn pushes.",
    };
  }

  return {
    code: "passive_development",
    label: "Passive Development",
    severity: avgCpLoss >= 90 ? "medium" : "low",
    summary: `${moveSan} misses the most active continuation on move ${moveNum}, losing ${(avgCpLoss / 100).toFixed(2)} pawns of edge.`,
    advice: bestSan
      ? `Prefer ${bestSan} to maximize piece activity and keep pressure.`
      : "Aim for active moves that develop pieces and fight for central squares.",
  };
}
