import React from "react";
import { DistrictInfo } from "@/game/generation/CityGenerator";

interface DistrictViewBasicProps {
  districtId: string;
  districtInfo?: DistrictInfo;
}

// Token aliases (BandsView convention) so this reads in the canonical language.
const C = {
  void: "var(--snes-void)",
  ink: "var(--snes-ink)",
  dim: "var(--snes-ink-dim)",
  mute: "var(--snes-ink-mute)",
  cyan: "var(--snes-cyan)",
  gold: "var(--snes-gold)",
  green: "var(--snes-green)",
};
const SANS = "'Inter', system-ui, -apple-system, sans-serif";

/**
 * District detail body — a clean, on-brand read of the ONE district you tapped,
 * rendered inside CityView's district SnesModal sheet (which supplies the title).
 * (Rebuilt 2026-07-01: the old version was raw Tailwind grays with hardcoded fake
 * data — '0' venues, '3' jobs, generic district types that don't match the demo.
 * districtInfo actually arrives with cells:[]/neighbors:[] too, so size/connections
 * were always 0. Now it shows only the real, reliable fields.)
 */
export const DistrictViewBasic: React.FC<DistrictViewBasicProps> = ({ districtInfo }) => {
  const scene = Math.max(0, Math.min(100, Math.round(districtInfo?.sceneStrength ?? 0)));
  const rent = districtInfo?.rentMultiplier ?? 1;

  return (
    <div>
      <p style={{ fontFamily: SANS, fontSize: "13px", color: C.dim, margin: "0 0 12px", lineHeight: 1.5 }}>
        The scene here is only as loud as you make it. Book the rooms, work the block, and watch this corner of the Island grow.
      </p>

      <div style={{ display: "flex", gap: "10px" }}>
        <div className="snes-panel-inset" style={{ flex: 1, padding: "12px" }}>
          <div className="snes-pixel" style={{ fontSize: "11px", color: C.dim, letterSpacing: 0, marginBottom: "8px" }}>
            SCENE STRENGTH
          </div>
          <div className="snes-progress" style={{ height: "10px", marginBottom: "6px" }}>
            <div className="snes-progress__fill" style={{ width: `${scene}%`, background: C.cyan }} />
          </div>
          <div className="snes-pixel" style={{ fontSize: "12px", color: C.cyan, letterSpacing: 0 }}>{scene}%</div>
        </div>

        <div className="snes-panel-inset" style={{ flex: 1, padding: "12px" }}>
          <div className="snes-pixel" style={{ fontSize: "11px", color: C.dim, letterSpacing: 0, marginBottom: "8px" }}>
            RENT
          </div>
          <div className="snes-pixel" style={{ fontSize: "18px", color: rent > 1 ? C.gold : C.green, letterSpacing: 0 }}>
            {+rent.toFixed(2)}×
          </div>
          <div style={{ fontFamily: SANS, fontSize: "11px", color: C.dim, marginTop: "4px" }}>
            {rent > 1 ? "pricier rooms" : "affordable rooms"}
          </div>
        </div>
      </div>

      <p style={{ fontFamily: SANS, fontSize: "12px", color: C.dim, margin: "12px 0 0", lineHeight: 1.5 }}>
        Tap a venue on the map to book it, or a shop to pick up work.
      </p>
    </div>
  );
};
