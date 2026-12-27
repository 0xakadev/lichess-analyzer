import { ImageResponse } from "next/og";

export const alt = "lichess.coach — Chess Game Review & Analytics";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "#212121",
          color: "#f5f5f5",
          fontFamily: "Inter, system-ui, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: 14,
              background: "#eab308",
              color: "#1a1a1a",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 32,
              fontWeight: 800,
            }}
          >
            ♞
          </div>
          <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>
            lichess.coach
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div
            style={{
              fontSize: 64,
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
              color: "#ffffff",
            }}
          >
            Chess Game Review &amp; Analytics
          </div>
          <div style={{ fontSize: 28, color: "#a3a3a3", maxWidth: 940, lineHeight: 1.35 }}>
            Stockfish WASM review, CAPS2 accuracy, Chess.com-style move badges, MultiPV analysis board, opening leaks, and tactical drills.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {["Stockfish Review", "MultiPV Board", "Opening Explorer", "Tactical Drills"].map((tag) => (
            <div
              key={tag}
              style={{
                padding: "10px 20px",
                borderRadius: 999,
                background: "#2b2b2b",
                border: "1px solid #3d3d3d",
                color: "#facc15",
                fontSize: 20,
                fontWeight: 600,
              }}
            >
              {tag}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size }
  );
}
