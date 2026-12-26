"use client";

import React from "react";
import { BADGE_CONFIG, SPECIAL_BADGE_CONFIG } from "@/lib/format";
import type { MoveClassification, SpecialBadgeType } from "@/lib/types";

export function MoveBadgeIcon({
  classification,
  className = "w-full h-full",
}: {
  classification: MoveClassification;
  className?: string;
}) {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={`/badges/${classification}.svg`}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`${className} object-contain select-none pointer-events-none`}
    />
  );
}

export function SpecialBadgeIcon({
  type,
  className = "w-full h-full",
}: {
  type: SpecialBadgeType;
  className?: string;
}) {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={`/badges/${type}.svg`}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`${className} object-contain select-none pointer-events-none`}
    />
  );
}

export function patternToSpecialBadge(patternType: string): SpecialBadgeType {
  if (
    patternType === "hanging_piece" ||
    patternType === "missed_hanging_capture" ||
    patternType === "greedy_pawn_grab"
  ) {
    return "free_piece";
  }
  if (
    patternType === "missed_fork" ||
    patternType === "missed_pin_skewer" ||
    patternType === "missed_discovered_attack" ||
    patternType === "missed_simplification" ||
    patternType === "bad_trade_blunder"
  ) {
    return "fork";
  }
  if (
    patternType === "missed_mate" ||
    patternType === "missed_back_rank" ||
    patternType === "back_rank_vuln"
  ) {
    return "checkmate_dark";
  }
  return "critical";
}

export function MoveBadge({
  classification,
  size = "sm",
  showLabel = true,
  variant = "inline",
}: {
  classification: MoveClassification | null | undefined;
  size?: "xs" | "sm" | "md" | "lg";
  showLabel?: boolean;
  variant?: "inline" | "board";
}) {
  if (!classification) return null;
  const cfg = BADGE_CONFIG[classification];
  if (!cfg) return null;

  const isBoard = variant === "board";
  const circleSize = isBoard
    ? "w-full h-full"
    : size === "xs"
      ? "w-4 h-4"
      : size === "sm"
        ? "w-5 h-5"
        : size === "md"
          ? "w-6 h-6"
          : "w-7 h-7";

  const badgeCircle = (
    <span
      title={`${cfg.label}: ${cfg.desc}`}
      aria-label={`${cfg.label} (${cfg.symbol})`}
      data-symbol={cfg.symbol}
      data-classification={classification}
      className={`${circleSize} inline-flex items-center justify-center shrink-0 select-none leading-none ${
        isBoard ? "drop-shadow-[0_3px_8px_rgba(0,0,0,0.5)]" : ""
      }`}
    >
      <MoveBadgeIcon classification={classification} className="w-full h-full" />
    </span>
  );

  if (isBoard || !showLabel) {
    return isBoard ? (
      badgeCircle
    ) : (
      <span className="inline-flex items-center shrink-0">{badgeCircle}</span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      {badgeCircle}
      <span className="font-semibold text-xs" style={{ color: cfg.color }}>
        {cfg.label}
      </span>
    </span>
  );
}

export function SpecialChessBadge({
  type,
  size = "sm",
  showLabel = false,
  variant = "inline",
}: {
  type: SpecialBadgeType;
  size?: "xs" | "sm" | "md" | "lg";
  showLabel?: boolean;
  variant?: "inline" | "board";
}) {
  const cfg = SPECIAL_BADGE_CONFIG[type];
  if (!cfg) return null;

  const isBoard = variant === "board";
  const isLightBadge =
    type === "checkmate_light" ||
    type === "draw_light" ||
    type === "resign_light" ||
    type === "timeout_light";
  const boxSize = isBoard
    ? "w-full h-full"
    : size === "xs"
      ? "w-4 h-4"
      : size === "sm"
        ? "w-5 h-5"
        : size === "md"
          ? "w-6 h-6"
          : "w-7 h-7";

  const badgeEl = (
    <span
      title={`${cfg.label}: ${cfg.desc}`}
      aria-label={`${cfg.label} (${cfg.symbol})`}
      data-symbol={cfg.symbol}
      data-special-badge={type}
      className={`${boxSize} inline-flex items-center justify-center shrink-0 select-none leading-none ${
        isBoard ? "drop-shadow-[0_3px_8px_rgba(0,0,0,0.5)]" : ""
      }`}
    >
      <SpecialBadgeIcon type={type} className="w-full h-full" />
    </span>
  );

  if (isBoard || !showLabel) {
    return isBoard ? (
      badgeEl
    ) : (
      <span className="inline-flex items-center shrink-0">{badgeEl}</span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      {badgeEl}
      <span
        className="font-semibold text-xs"
        style={{ color: isLightBadge ? "#312e2b" : cfg.color }}
      >
        {cfg.label}
      </span>
    </span>
  );
}
