"use client";

import React from "react";
import { speedLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export type ChessFeatureIconKind =
  | "play"
  | "puzzles"
  | "learn"
  | "watch"
  | "news"
  | "rush"
  | "battle";

const TIME_CONTROL_SRC: Record<string, string> = {
  bullet: "/icons/chesscom/bullet.svg",
  ultraBullet: "/icons/chesscom/ultrabullet.svg",
  ultrabullet: "/icons/chesscom/ultrabullet.svg",
  blitz: "/icons/chesscom/blitz.svg",
  rapid: "/icons/chesscom/rapid.svg",
  classical: "/icons/chesscom/classical.svg",
  correspondence: "/icons/chesscom/classical.svg",
  daily: "/icons/chesscom/classical.svg",
};

const FEATURE_ICON_SRC: Record<ChessFeatureIconKind, string> = {
  play: "/icons/chesscom/play.svg",
  puzzles: "/icons/chesscom/puzzles.svg",
  learn: "/icons/chesscom/learn.svg",
  watch: "/icons/chesscom/watch.svg",
  news: "/icons/chesscom/news.svg",
  rush: "/icons/chesscom/puzzle-rush.svg",
  battle: "/icons/chesscom/puzzle-battle.svg",
};

export function TimeControlIcon({
  speed,
  size = 16,
  className,
  decorative = true,
}: {
  speed: string;
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  const src = TIME_CONTROL_SRC[speed] ?? TIME_CONTROL_SRC.rapid;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={decorative ? "" : speedLabel(speed)}
      width={size}
      height={size}
      aria-hidden={decorative ? true : undefined}
      draggable={false}
      style={{ width: size, height: size }}
      className={cn("inline-block shrink-0 object-contain select-none", className)}
    />
  );
}

export function ChessFeatureIcon({
  kind,
  size = 16,
  className,
  alt = "",
}: {
  kind: ChessFeatureIconKind;
  size?: number;
  className?: string;
  alt?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={FEATURE_ICON_SRC[kind]}
      alt={alt}
      width={size}
      height={size}
      aria-hidden={alt === "" ? true : undefined}
      draggable={false}
      style={{ width: size, height: size }}
      className={cn("inline-block shrink-0 object-contain select-none", className)}
    />
  );
}
