"use client";

import React from "react";
import { BADGE_CONFIG, SPECIAL_BADGE_CONFIG } from "@/lib/format";
import type { MoveClassification, SpecialBadgeType } from "@/lib/types";

const EXCL_BAR_PATH =
  "M13.0 5.3C13.0 4.6 13.5 4.1 14.2 4.1H17.8C18.5 4.1 19.0 4.6 19.0 5.3L18.1 19.0C18.1 19.6 17.6 20.1 17.0 20.1H15.0C14.4 20.1 13.9 19.6 13.9 19.0Z";

const QMARK_PATH =
  "M15.8 4.8C11.3 4.8 8.5 7.2 8.5 11.2H13.1C13.1 9.5 14.1 8.6 15.7 8.6C17.2 8.6 18.2 9.4 18.2 10.7C18.2 11.8 17.5 12.6 16.0 13.5C14.1 14.6 13.2 15.9 13.2 18.3V19.6H17.8V18.6C17.8 17.1 18.4 16.4 19.9 15.5C22.0 14.2 23.2 12.6 23.2 10.2C23.2 6.8 20.3 4.8 15.8 4.8Z";

const STAR_PATH =
  "M16 4.4l3.32 6.72 7.42 1.08-5.37 5.23 1.27 7.39L16 21.33l-6.64 3.49 1.27-7.39-5.37-5.23 7.42-1.08L16 4.4Z";

const BOOK_LEFT_PATH =
  "M15.1 9.2c-2.0-1.2-5.0-1.5-8.2-.7-.7.18-1.2.8-1.2 1.52v11.85c0 .9.84 1.55 1.72 1.32 2.65-.68 5.25-.45 7.68.86V9.2Z";
const BOOK_RIGHT_PATH =
  "M16.9 9.2c2.0-1.2 5.0-1.5 8.2-.7.7.18 1.2.8 1.2 1.52v11.85c0 .9-.84 1.55-1.72 1.32-2.65-.68-5.25-.45-7.68.86V9.2Z";

const CROWN_PATH =
  "M6.0 21.4L4.7 11.4c-.1-.8.82-1.32 1.46-.82l4.46 3.5 4.65-6.2c.36-.48 1.1-.48 1.46 0l4.65 6.2 4.46-3.5c.64-.5 1.56.02 1.46.82L26.0 21.4c-.1.76-.75 1.32-1.52 1.32H7.52c-.77 0-1.42-.56-1.52-1.32ZM7.4 24.4h17.2c.66 0 1.2.54 1.2 1.2s-.54 1.2-1.2 1.2H7.4c-.66 0-1.2-.54-1.2-1.2s.54-1.2 1.2-1.2Z";

const BOLT_PATH =
  "M17.8 6.4L9.8 17.1h5.1l-1.5 8.1 8.8-10.9h-5.2l.8-7.9Z";

function ExclamationGlyph() {
  return (
    <>
      <path d={EXCL_BAR_PATH} />
      <rect x="13.3" y="21.9" width="5.4" height="5.4" rx="1.05" />
    </>
  );
}

function QuestionGlyph() {
  return (
    <>
      <path d={QMARK_PATH} />
      <rect x="13.1" y="21.5" width="4.9" height="4.9" rx="0.95" />
    </>
  );
}

function ClassificationGlyph({ classification }: { classification: MoveClassification }) {
  switch (classification) {
    case "brilliant":
      return (
        <g transform="rotate(-8 16 16)">
          <g transform="translate(-0.7, 2.5) scale(0.84)">
            <ExclamationGlyph />
          </g>
          <g transform="translate(8.4, 2.5) scale(0.84)">
            <ExclamationGlyph />
          </g>
        </g>
      );

    case "great":
      return (
        <g transform="rotate(-8 16 16)">
          <ExclamationGlyph />
        </g>
      );

    case "best":
      return (
        <path
          d={STAR_PATH}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      );

    case "excellent":
      return (
        <>
          <rect x="5.4" y="13.6" width="5.2" height="11.4" rx="1.6" />
          <path d="M12.6 13.7l3.2-7.3a2.1 2.1 0 0 1 4.0.95l-.6 4.75h4.75c1.45 0 2.5 1.32 2.2 2.75l-1.45 6.8a2.75 2.75 0 0 1-2.68 2.2H12.6V13.7Z" />
        </>
      );

    case "good":
      return (
        <path
          d="M7.2 16.9l5.9 5.9L24.8 9.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="4.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case "interesting":
      return (
        <g transform="rotate(-7 16 16)">
          <g transform="translate(-2.4, 3.8) scale(0.76)">
            <ExclamationGlyph />
          </g>
          <g transform="translate(9.4, 4.1) scale(0.76)">
            <QuestionGlyph />
          </g>
        </g>
      );

    case "book":
      return (
        <>
          <path d={BOOK_LEFT_PATH} />
          <path d={BOOK_RIGHT_PATH} />
        </>
      );

    case "inaccuracy":
      return (
        <g transform="rotate(-7 16 16)">
          <g transform="translate(-1.3, 4.1) scale(0.76)">
            <QuestionGlyph />
          </g>
          <g transform="translate(9.8, 3.8) scale(0.76)">
            <ExclamationGlyph />
          </g>
        </g>
      );

    case "mistake":
      return (
        <g transform="rotate(-7 16 16)">
          <QuestionGlyph />
        </g>
      );

    case "miss":
      return (
        <path
          d="M9.0 9.0l14.0 14.0M23.0 9.0L9.0 23.0"
          fill="none"
          stroke="currentColor"
          strokeWidth="4.8"
          strokeLinecap="round"
        />
      );

    case "blunder":
      return (
        <g transform="rotate(-7 16 16)">
          <g transform="translate(-1.3, 4.4) scale(0.74)">
            <QuestionGlyph />
          </g>
          <g transform="translate(10.0, 4.4) scale(0.74)">
            <QuestionGlyph />
          </g>
        </g>
      );
  }
}

export function MoveBadgeIcon({
  classification,
  className = "w-full h-full",
}: {
  classification: MoveClassification;
  className?: string;
}) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <g
        transform="translate(0, 1.75)"
        fill="rgba(0,0,0,0.25)"
        style={{ color: "rgba(0,0,0,0.25)" }}
      >
        <ClassificationGlyph classification={classification} />
      </g>
      <g fill="#ffffff" style={{ color: "#ffffff" }}>
        <ClassificationGlyph classification={classification} />
      </g>
    </svg>
  );
}

function SpecialGlyph({ type }: { type: Exclude<SpecialBadgeType, "critical"> }) {
  switch (type) {
    case "free_piece":
      return (
        <>
          {/* Twin ribbon bow loops */}
          <path d="M15.1 11.4c-1.1-3.2-4.4-4.7-5.9-3.0-1.2 1.35.1 3.7 3.7 3.7h2.2v-.7Z" />
          <path d="M16.9 11.4c1.1-3.2 4.4-4.7 5.9-3.0 1.2 1.35-.1 3.7-3.7 3.7h-2.2v-.7Z" />
          {/* Lid halves split by vertical ribbon gap */}
          <rect x="6.5" y="12.0" width="8.2" height="4.2" rx="0.9" />
          <rect x="17.3" y="12.0" width="8.2" height="4.2" rx="0.9" />
          {/* Box body halves split by vertical ribbon gap */}
          <rect x="8.0" y="17.4" width="6.7" height="7.6" rx="1.0" />
          <rect x="17.3" y="17.4" width="6.7" height="7.6" rx="1.0" />
        </>
      );

    case "fork":
      return (
        <>
          {/* Bottom vertical shaft */}
          <path
            d="M16 25.0V16.6L9.4 10.0M16 16.6L22.6 10.0"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Left arrowhead */}
          <path d="M6.7 7.3L13.5 8.1L8.1 13.5Z" />
          {/* Right arrowhead */}
          <path d="M25.3 7.3L23.9 13.5L18.5 8.1Z" />
        </>
      );

    case "winner":
      return <path d={CROWN_PATH} />;

    case "checkmate_dark":
    case "checkmate_light":
      return (
        <g transform="rotate(-7 16 16)">
          <rect x="10.4" y="6.6" width="3.4" height="18.8" rx="1.2" />
          <rect x="18.2" y="6.6" width="3.4" height="18.8" rx="1.2" />
          <rect x="6.6" y="10.9" width="18.8" height="3.2" rx="1.2" />
          <rect x="6.6" y="17.9" width="18.8" height="3.2" rx="1.2" />
        </g>
      );
  }
}

export function SpecialBadgeIcon({
  type,
  className = "w-full h-full",
}: {
  type: SpecialBadgeType;
  className?: string;
}) {
  if (type === "critical") {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        {/* Darker 3D bottom lip of downward-pointing inverted triangle */}
        <path
          d="M3.2 7.2C2.3 5.7 3.4 3.8 5.2 3.8H26.8C28.6 3.8 29.7 5.7 28.8 7.2L18.0 27.6C17.1 29.2 14.9 29.2 14.0 27.6L3.2 7.2Z"
          transform="translate(0, 1.4)"
          fill="#533cc4"
        />
        {/* Primary purple rounded inverted triangle */}
        <path
          d="M3.2 6.6C2.3 5.1 3.4 3.2 5.2 3.2H26.8C28.6 3.2 29.7 5.1 28.8 6.6L18.0 26.8C17.1 28.4 14.9 28.4 14.0 26.8L3.2 6.6Z"
          fill="#7961f2"
        />
        {/* White lightning bolt with inner 3D shadow */}
        <path d={BOLT_PATH} transform="translate(0, 1.4)" fill="rgba(0,0,0,0.25)" />
        <path d={BOLT_PATH} fill="#ffffff" />
      </svg>
    );
  }

  const isLightMate = type === "checkmate_light";
  const fg = isLightMate ? "#262522" : "#ffffff";
  const shadow = isLightMate ? "rgba(0,0,0,0.14)" : "rgba(0,0,0,0.25)";

  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <g transform="translate(0, 1.75)" fill={shadow} style={{ color: shadow }}>
        <SpecialGlyph type={type} />
      </g>
      <g fill={fg} style={{ color: fg }}>
        <SpecialGlyph type={type} />
      </g>
    </svg>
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
      className={`${circleSize} rounded-full inline-flex items-center justify-center shrink-0 select-none leading-none overflow-hidden ${
        isBoard
          ? "shadow-[0_3px_10px_rgba(0,0,0,0.55)] ring-2 ring-white/90 dark:ring-neutral-950/90"
          : "shadow-[inset_0_-2px_0_rgba(0,0,0,0.18),0_1px_2px_rgba(0,0,0,0.28)]"
      }`}
      style={{ backgroundColor: cfg.color }}
    >
      <MoveBadgeIcon classification={classification} className="w-[92%] h-[92%]" />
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
  const isTriangle = type === "critical";
  const boxSize = isBoard
    ? "w-full h-full"
    : size === "xs"
      ? "w-4 h-4"
      : size === "sm"
        ? "w-5 h-5"
        : size === "md"
          ? "w-6 h-6"
          : "w-7 h-7";

  const ringClass = isTriangle
    ? "drop-shadow-[0_2px_4px_rgba(0,0,0,0.38)]"
    : type === "checkmate_dark"
      ? isBoard
        ? "rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.6)] ring-2 ring-white/90"
        : "rounded-full ring-1 ring-black/20 dark:ring-white/20 shadow-[inset_0_-2px_0_rgba(0,0,0,0.35),0_1px_2px_rgba(0,0,0,0.28)]"
      : type === "checkmate_light"
        ? isBoard
          ? "rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.45)] ring-2 ring-neutral-900/20"
          : "rounded-full ring-1 ring-black/15 shadow-[inset_0_-2px_0_rgba(0,0,0,0.14),0_1px_2px_rgba(0,0,0,0.2)]"
        : isBoard
          ? "rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.55)] ring-2 ring-white/90 dark:ring-neutral-950/90"
          : "rounded-full shadow-[inset_0_-2px_0_rgba(0,0,0,0.18),0_1px_2px_rgba(0,0,0,0.28)]";

  const badgeEl = (
    <span
      title={`${cfg.label}: ${cfg.desc}`}
      aria-label={`${cfg.label} (${cfg.symbol})`}
      data-symbol={cfg.symbol}
      data-special-badge={type}
      className={`${boxSize} inline-flex items-center justify-center shrink-0 select-none leading-none ${ringClass}`}
      style={{ backgroundColor: isTriangle ? "transparent" : cfg.color }}
    >
      <SpecialBadgeIcon
        type={type}
        className={isTriangle ? "w-full h-full" : "w-[92%] h-[92%]"}
      />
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
        style={{ color: type === "checkmate_light" ? "#262522" : cfg.color }}
      >
        {cfg.label}
      </span>
    </span>
  );
}
