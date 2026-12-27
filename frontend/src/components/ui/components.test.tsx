import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "./button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./card";
import { Badge } from "./badge";
import { Input } from "./input";
import { Select } from "./select";
import { Skeleton } from "./skeleton";
import { Progress } from "./progress";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";
import { ExpandablePanel, PageHeader } from "./expandable-panel";
import { ChessFeatureIcon, TimeControlIcon } from "@/components/chess/ChessComIcon";
import { MoveBadge, SpecialChessBadge } from "@/components/chess/MoveBadge";
import { EvalBar } from "@/components/chess/EvalBar";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { CoachPanel } from "@/components/review/CoachPanel";
import type { AnalyzedMove } from "@/lib/types";

describe("shadcn/ui Neutral + Inter & Chess UI components", () => {
  test("Button renders brand, outline, and destructive variants", () => {
    const html = renderToStaticMarkup(
      <div>
        <Button variant="brand">Sync Now</Button>
        <Button variant="outline" size="sm">
          Filter
        </Button>
        <Button variant="destructive">Reset</Button>
      </div>
    );
    expect(html).toContain("Sync Now");
    expect(html).toContain("bg-brand");
    expect(html).toContain("data-slot=\"button\"");
    expect(html).toContain("active:scale-[0.97]");
    expect(html).not.toContain("transition-all");
    expect(html).toContain("bg-destructive");
  });

  test("CardTitle applies Inter font-heading class and neutral card slots", () => {
    const html = renderToStaticMarkup(
      <Card>
        <CardHeader>
          <CardTitle>Opening Repertoire</CardTitle>
          <CardDescription>Caro-Kann Defense performance</CardDescription>
        </CardHeader>
        <CardContent>
          <Badge variant="brand">B10</Badge>
          <Badge variant="success">Win</Badge>
          <Badge variant="destructive">Loss</Badge>
        </CardContent>
      </Card>
    );
    expect(html).toContain("font-heading");
    expect(html).toContain("Opening Repertoire");
    expect(html).toContain("Caro-Kann Defense performance");
    expect(html).toContain("text-emerald-700 dark:text-emerald-400");
    expect(html).toContain("text-red-700 dark:text-red-400");
  });

  test("Input, Select, Skeleton, Progress, and Table render accessible markup", () => {
    const html = renderToStaticMarkup(
      <div>
        <Input placeholder="Search opponent..." aria-label="Search opponent" />
        <Select defaultValue="blitz" aria-label="Speed">
          <option value="blitz">Blitz</option>
          <option value="bullet">Bullet</option>
        </Select>
        <Tabs defaultValue="moves">
          <TabsList>
            <TabsTrigger value="moves">Moves</TabsTrigger>
            <TabsTrigger value="report">Report</TabsTrigger>
          </TabsList>
        </Tabs>
        <Skeleton className="h-6 w-24" />
        <Progress value={68} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Opening</TableHead>
              <TableHead>Games</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Sicilian Defense</TableCell>
              <TableCell>42</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    );
    expect(html).toContain("data-slot=\"input\"");
    expect(html).toContain("data-slot=\"select\"");
    expect(html).toContain("[&amp;_option]:bg-card");
    expect(html).toContain("hover:text-foreground");
    expect(html).toContain("data-slot=\"skeleton\"");
    expect(html).toContain("role=\"progressbar\"");
    expect(html).toContain("aria-valuenow=\"68\"");
    expect(html).toContain("scaleX(0.68)");
    expect(html).toContain("Sicilian Defense");
  });

  test("MoveBadge, EvalBar, and BarBreakdown render accurate chess metrics", () => {
    const html = renderToStaticMarkup(
      <div>
        <MoveBadge classification="book" size="sm" />
        <MoveBadge classification="forced" size="sm" />
        <MoveBadge classification="great" size="md" />
        <MoveBadge classification="interesting" size="sm" />
        <MoveBadge classification="blunder" size="sm" />
        <SpecialChessBadge type="critical" size="sm" showLabel />
        <SpecialChessBadge type="free_piece" size="sm" showLabel />
        <SpecialChessBadge type="fork" size="sm" showLabel />
        <SpecialChessBadge type="winner" size="sm" showLabel />
        <SpecialChessBadge type="checkmate_dark" size="sm" showLabel />
        <SpecialChessBadge type="checkmate_light" size="sm" showLabel />
        <TimeControlIcon speed="bullet" size={16} />
        <TimeControlIcon speed="blitz" size={16} />
        <TimeControlIcon speed="rapid" size={16} />
        <TimeControlIcon speed="classical" size={16} />
        <ChessFeatureIcon kind="puzzles" size={16} />
        <ChessFeatureIcon kind="learn" size={16} />
        <EvalBar cpWhite={230} mateWhite={null} orientation="white" />
        <BarBreakdown wins={6} draws={1} losses={3} showLegend />
      </div>
    );
    expect(html).toContain("Book");
    expect(html).toContain("/badges/book.svg");
    expect(html).toContain("Forced");
    expect(html).toContain("/badges/forced.svg");
    expect(html).toContain("Great");
    expect(html).toContain("Interesting");
    expect(html).toContain("!?");
    expect(html).toContain("Blunder");
    expect(html).toContain("??");
    expect(html).toContain("Critical");
    expect(html).toContain("Free Piece");
    expect(html).toContain("Fork");
    expect(html).toContain("Winner");
    expect(html).toContain("Checkmate");
    expect(html).toContain("/icons/chesscom/bullet.svg");
    expect(html).toContain("/icons/chesscom/blitz.svg");
    expect(html).toContain("/icons/chesscom/rapid.svg");
    expect(html).toContain("/icons/chesscom/classical.svg");
    expect(html).toContain("/icons/chesscom/puzzles.svg");
    expect(html).toContain("/icons/chesscom/learn.svg");
    expect(html).toContain("Evaluation: +2.3");
    expect(html).toContain("role=\"meter\"");
    expect(html).toContain("scaleY(");
    expect(html).toContain("6W (60%)");
    expect(html).toContain("3L (30%)");
  });

  test("CoachPanel renders PostgreSQL Stockfish prompt and mistake coach feedback", () => {
    const noAnalysisHtml = renderToStaticMarkup(
      <CoachPanel
        move={null}
        hasAnalysis={false}
        retryState="idle"
        onStartRetry={() => {}}
        onCancelRetry={() => {}}
        onShowBestLine={() => {}}
        showingBestLine={false}
        onRunStockfish={() => {}}
        stockfishProgress={null}
      />
    );
    expect(noAnalysisHtml).toContain("Run Stockfish Review");
    expect(noAnalysisHtml).toContain("PostgreSQL");
    expect(noAnalysisHtml).not.toContain("SQLite");

    const sampleMove: AnalyzedMove = {
      ply: 18,
      moveNumber: 10,
      color: "white",
      san: "Qh5",
      uci: "d1h5",
      from: "d1",
      to: "h5",
      fenBefore: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1",
      evalBeforeCp: 50,
      evalAfterCp: -320,
      mateBefore: null,
      mateAfter: null,
      winPctBefore: 55,
      winPctAfter: 20,
      winPctLoss: 35,
      cpLoss: 370,
      accuracy: 15,
      classification: "blunder",
      bestUci: "g1f3",
      bestSan: "Nf3",
      variationMovesSan: ["Nf3", "Nc6", "Bb5"],
      clockRemainingSec: 120,
      timeSpentSec: 8,
      phase: "middlegame",
      isCapture: false,
      capturedPiece: null,
      materialWhite: 39,
      materialBlack: 39,
      coachNote: "Qh5 hangs a piece to g6. Nf3 was much better.",
    };

    const mistakeHtml = renderToStaticMarkup(
      <CoachPanel
        move={sampleMove}
        hasAnalysis={true}
        retryState="idle"
        onStartRetry={() => {}}
        onCancelRetry={() => {}}
        onShowBestLine={() => {}}
        showingBestLine={false}
        onRunStockfish={() => {}}
        stockfishProgress={null}
      />
    );
    expect(mistakeHtml).toContain("Blunder");
    expect(mistakeHtml).toContain("Retry Mistake");
    expect(mistakeHtml).toContain("Show Best");
    expect(mistakeHtml).toContain("Nf3 Nc6 Bb5");
  });

  test("PageHeader and ExpandablePanel render title, preview content, and expand trigger", () => {
    const html = renderToStaticMarkup(
      <div>
        <PageHeader title="Reports" subtitle="Compare time controls." />
        <ExpandablePanel title="Clock Presets" footerHint="Open full view">
          <div>Compact preview row</div>
        </ExpandablePanel>
      </div>
    );
    expect(html).toContain("<h1");
    expect(html).toContain("Reports");
    expect(html).toContain("Compare time controls.");
    expect(html).toContain("Clock Presets");
    expect(html).toContain("Compact preview row");
    expect(html).toContain('data-slot="expand-trigger"');
    expect(html).toContain("Open full view");
  });
});
