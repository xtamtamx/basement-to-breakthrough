import React, { useState } from "react";
import { runManager, RunConfig } from "@game/mechanics/RunManager";
import { stakesManager, STAKE_TIERS } from "@game/mechanics/StakesManager";
import { isModeUnlocked, modeUnlockRequiresId, modeOrderIndex } from "@game/mechanics/modeUnlocks";
import { TOURING_ENABLED } from "@/config/featureFlags";
import { BASE_ROSTER_SLOTS } from "@game/constants/runConstants";
import { haptics } from "@utils/mobile";
import { PixelIcon } from "@components/ui/PixelIcon";
import { SnesModal } from "@components/ui/SnesModal";

interface RunModeSelectorProps {
  onSelect: (config: RunConfig, stakeTier: number) => void;
  onClose: () => void;
}

const MODE_ICON: Record<string, string> = {
  classic: "guitar",
  speed: "energy",
  hardcore: "skull",
  festival: "building",
};

const MODE_ACCENT: Record<string, string> = {
  classic: "var(--snes-magenta)",
  speed: "var(--snes-cyan)",
  hardcore: "var(--snes-red)",
  festival: "var(--snes-gold)",
};

/** Total roster slots a mode opens with (base + its slot-delta modifiers). */
const rosterSlotsFor = (config: RunConfig): number =>
  BASE_ROSTER_SLOTS +
  config.modifiers.reduce((sum, m) => sum + (m.effects.rosterSlotDelta ?? 0), 0);

/** Short "what bends in this mode" chips, derived from the run modifiers. */
const perkChips = (config: RunConfig): { label: string; good: boolean }[] => {
  const chips: { label: string; good: boolean }[] = [];
  config.modifiers.forEach((m) => {
    const e = m.effects;
    if (e.reputationMultiplier && e.reputationMultiplier !== 1)
      chips.push({ label: `${e.reputationMultiplier}× rep`, good: e.reputationMultiplier > 1 });
    if (e.fansMultiplier && e.fansMultiplier !== 1)
      chips.push({ label: `${e.fansMultiplier}× fans`, good: e.fansMultiplier > 1 });
    if (e.stressMultiplier && e.stressMultiplier !== 1)
      chips.push({ label: `${e.stressMultiplier}× stress`, good: e.stressMultiplier < 1 });
    if (e.venueRentMultiplier && e.venueRentMultiplier !== 1)
      chips.push({ label: `${e.venueRentMultiplier}× rent`, good: e.venueRentMultiplier < 1 });
    if (e.startingBandQuality && e.startingBandQuality < 0)
      chips.push({ label: "weaker bands", good: false });
  });
  return chips;
};

/** What the chosen stake makes harder, as red "▼" chips (Open Mic = none). */
const stakeChips = (tier: number): string[] => {
  const s = STAKE_TIERS[tier];
  if (!s || s.tier === 0) return [];
  const chips: string[] = [];
  if (s.rentMult !== 1) chips.push(`${s.rentMult}× rent`);
  if (s.gainMult !== 1) chips.push(`${s.gainMult}× gains`);
  if (s.incidentMult !== 1) chips.push(`${s.incidentMult}× chaos`);
  if (s.turnMult !== 1) chips.push(`−${Math.round((1 - s.turnMult) * 100)}% turns`);
  return chips;
};

export const RunModeSelector: React.FC<RunModeSelectorProps> = ({ onSelect, onClose }) => {
  // Lay modes out in progression order; locked modes are gated behind wins.
  // The single-city demo holds Hardcore for the full game (it's tuned around travel).
  const configs = [...runManager.getRunConfigs()]
    .filter((c) => TOURING_ENABLED || c.id !== "hardcore")
    .sort((a, b) => modeOrderIndex(a.id) - modeOrderIndex(b.id));
  const nameById = Object.fromEntries(configs.map((c) => [c.id, c.name]));
  // Selected stake tier per mode. Defaults to each mode's FRONTIER (highest
  // unlocked = the next un-won climb; 0 for newcomers, so nobody is walled) —
  // the selector re-mounts every run, and always dropping back to Open Mic made
  // players re-pick their stake or silently burn a run at the wrong tier.
  const [tiers, setTiers] = useState<Record<string, number>>({});
  const [selectedModeId, setSelectedModeId] = useState(
    () => configs.find((config) => isModeUnlocked(config.id))?.id ?? configs[0]?.id,
  );
  const selectedConfig = configs.find((config) => config.id === selectedModeId);
  const selectedTier = selectedConfig
    ? tiers[selectedConfig.id] ?? stakesManager.getUnlockedTier(selectedConfig.id)
    : 0;

  const pick = (config: RunConfig, tier: number) => {
    haptics.success();
    onSelect(config, tier);
  };

  return (
    <SnesModal
      title="Pick Your Run"
      ariaLabel="Choose a run mode"
      maxWidth={720}
      onClose={onClose}
      footer={selectedConfig && (
        <button
          type="button"
          className="snes-btn"
          style={{ width: "100%", minHeight: "44px" }}
          onClick={() => pick(selectedConfig, selectedTier)}
        >
          <PixelIcon name="play" size={12} /> Play {selectedConfig.name} · {STAKE_TIERS[selectedTier].name}
        </button>
      )}
    >
      <p style={{ fontSize: "11px", color: "var(--snes-ink-dim)", margin: 0 }}>
        Win a run to unlock the next mode. Win a stake to unlock the next, harder one.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "12px" }}>
          {configs.map((config) => {
            const accent = MODE_ACCENT[config.id] ?? "var(--snes-magenta)";

            // Locked mode — gated behind beating the previous mode in the ladder.
            if (!isModeUnlocked(config.id)) {
              const reqId = modeUnlockRequiresId(config.id);
              const reqName = reqId ? (nameById[reqId] ?? reqId) : "a run";
              return (
                <div
                  key={config.id}
                  className="snes-panel"
                  aria-label={`${config.name}, locked. Win ${reqName} to unlock.`}
                  style={{
                    textAlign: "left",
                    padding: "12px",
                    border: "2px solid var(--snes-line)",
                    boxShadow: "inset 2px 2px 0 0 var(--snes-line), inset -2px -2px 0 0 var(--snes-void)",
                    borderRadius: 0,
                  }}
                >
                  {/* The lock icon carries "locked"; the words stay readable (ink-dim). */}
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                    <span style={{ lineHeight: 1, opacity: 0.5, color: "var(--snes-ink-mute)", display: "flex" }}><PixelIcon name={MODE_ICON[config.id] ?? "guitar"} size={18} /></span>
                    <h3 className="snes-pixel" style={{ fontSize: "11px", color: "var(--snes-ink-dim)", margin: 0, letterSpacing: 0, flex: 1 }}>{config.name}</h3>
                    <PixelIcon name="lock" size={14} color="var(--snes-ink-dim)" />
                  </div>
                  <p style={{ fontSize: "12px", color: "var(--snes-ink-dim)", margin: "0 0 8px", lineHeight: 1.4, fontStyle: "italic" }}>{config.description}</p>
                  <div className="snes-pixel" style={{ fontSize: "11px", letterSpacing: 0, color: "var(--snes-ink-dim)", backgroundColor: "var(--snes-bg-2)", border: "2px solid var(--snes-line)", padding: "7px 8px", display: "flex", alignItems: "center", gap: "6px", lineHeight: 1.5 }}>
                    <PixelIcon name="lock" size={12} color="var(--snes-gold)" style={{ flexShrink: 0 }} />
                    Win {reqName} to unlock this mode
                  </div>
                </div>
              );
            }

            const slots = rosterSlotsFor(config);
            const perks = perkChips(config);
            const tier = tiers[config.id] ?? stakesManager.getUnlockedTier(config.id);
            const stake = STAKE_TIERS[tier];
            const effTurns = Math.max(5, Math.round(config.maxTurns * stake.turnMult));
            const harder = stakeChips(tier);
            const isSelected = selectedModeId === config.id;
            return (
              <div
                key={config.id}
                className="snes-panel"
                style={{
                  textAlign: "left",
                  padding: "10px 12px 12px",
                  // Selection = accent frame + the filled SELECTED chip; an
                  // unselected card keeps its accent on the icon only.
                  border: `2px solid ${isSelected ? accent : "var(--snes-line)"}`,
                  boxShadow: isSelected
                    ? `inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void), 0 0 0 1px ${accent}`
                    : "inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void)",
                  borderRadius: 0,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px", minHeight: "26px" }}>
                  <span style={{ lineHeight: 1, color: accent, display: "flex" }}><PixelIcon name={MODE_ICON[config.id] ?? "guitar"} size={18} /></span>
                  <h3 className="snes-pixel" style={{ fontSize: "11px", color: "var(--snes-ink)", margin: 0, letterSpacing: 0 }}>{config.name}</h3>
                  {isSelected ? (
                    <span
                      className="snes-pixel"
                      style={{
                        marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "5px",
                        fontSize: "11px", letterSpacing: 0, textTransform: "uppercase", lineHeight: 1,
                        padding: "5px 8px", background: accent, color: "var(--skin-on-accent, #f7efe0)",
                        border: `2px solid ${accent}`,
                      }}
                    >
                      <PixelIcon name="check" size={11} /> Selected
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="snes-btn snes-btn--ghost"
                      aria-pressed={false}
                      onClick={() => { setSelectedModeId(config.id); haptics.light(); }}
                      style={{ marginLeft: "auto", padding: "6px 10px", minHeight: "44px", fontSize: "11px" }}
                    >
                      Choose
                    </button>
                  )}
                </div>

                {/* Landscape two-up: what the mode IS (left) beside what you're
                    staking on it (right), so the stake row is on screen at open —
                    including the after-win default of the newly unlocked stake. */}
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: "12px" }}>
                <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: "12px", color: "var(--snes-ink-dim)", margin: "0 0 8px", lineHeight: 1.4, fontStyle: "italic" }}>{config.description}</p>

                {/* Key stats (turns reflect the chosen stake). Hue on the icon/arrow +
                    border only; the numbers stay ink so they read on paper. */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: perks.length ? "6px" : "8px" }}>
                  <span className="snes-chip" style={{ fontSize: "11px", color: "var(--snes-ink)" }}>
                    <PixelIcon name="money" size={11} color="var(--snes-green)" />{config.startingMoney}
                  </span>
                  <span className="snes-chip" style={{ fontSize: "11px", color: "var(--snes-ink-dim)" }}>
                    <PixelIcon name="calendar" size={11} />{effTurns} turns
                  </span>
                  <span className="snes-chip" style={{ fontSize: "11px", color: "var(--snes-ink)", borderColor: accent }}>
                    <PixelIcon name="fans" size={11} color={accent} />{slots} slots
                  </span>
                </div>

                {/* Mode perks */}
                {perks.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" }}>
                    {perks.map((p, i) => (
                      <span key={i} className="snes-chip" style={{ fontSize: "11px", color: "var(--snes-ink)", borderColor: p.good ? "var(--snes-green)" : "var(--snes-red)" }}>
                        <span style={{ color: p.good ? "var(--snes-green)" : "var(--snes-red)" }}>{p.good ? "▲" : "▼"}</span> {p.label}
                      </span>
                    ))}
                  </div>
                )}

                {/* Win conditions */}
                <div style={{ display: "flex", alignItems: "start", gap: "6px", fontSize: "11px", color: "var(--snes-ink-dim)" }}>
                  <PixelIcon name="trophy" size={12} color="var(--snes-gold)" style={{ flexShrink: 0, marginTop: "1px" }} />
                  <span style={{ lineHeight: 1.4 }}>{config.winConditions.map((w) => w.description).join(" + ")}</span>
                </div>
                </div>

                {/* Stake selector */}
                <div style={{ minWidth: 0, borderLeft: "2px solid var(--snes-line)", paddingLeft: "12px" }}>
                  <div className="snes-pixel" style={{ fontSize: "11px", color: "var(--snes-purple)", letterSpacing: 0, marginBottom: "6px", display: "flex", alignItems: "center", gap: "5px" }}>
                    <PixelIcon name="fire" size={11} color="var(--snes-purple)" /> STAKE
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "6px", marginBottom: "6px" }}>
                    {STAKE_TIERS.map((s) => {
                      const unlocked = stakesManager.isUnlocked(config.id, s.tier);
                      const selected = s.tier === tier;
                      return (
                        <button
                          key={s.tier}
                          disabled={!unlocked}
                          onClick={() => { setTiers((t) => ({ ...t, [config.id]: s.tier })); setSelectedModeId(config.id); haptics.light(); }}
                          title={unlocked ? s.blurb : `${s.name} — locked. Win the previous stake on this mode to unlock it.`}
                          aria-label={unlocked ? s.name : `${s.name}, locked. Win the previous stake to unlock.`}
                          aria-pressed={unlocked ? selected : undefined}
                          className="snes-pixel"
                          style={{
                            fontSize: "11px",
                            letterSpacing: 0,
                            padding: "4px 8px",
                            minHeight: "44px",
                            minWidth: 0,
                            cursor: unlocked ? "pointer" : "not-allowed",
                            color: selected ? "var(--skin-on-accent, #f7efe0)" : unlocked ? "var(--snes-purple)" : "var(--snes-ink-mute)",
                            backgroundColor: selected ? "var(--snes-purple)" : "var(--snes-bg-2)",
                            border: selected
                              ? "2px solid var(--snes-purple)"
                              : unlocked ? "2px solid var(--snes-ink-dim)" : "2px dashed var(--snes-line)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "4px",
                            lineHeight: 1.2,
                          }}
                        >
                          {!unlocked && <PixelIcon name="lock" size={10} />}
                          {s.name}
                        </button>
                      );
                    })}
                  </div>
                  <p style={{ fontSize: "11px", color: "var(--snes-ink-dim)", margin: harder.length ? "0 0 6px" : 0, lineHeight: 1.4 }}>{stake.blurb}</p>
                  {harder.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
                      {harder.map((h, i) => (
                        <span key={i} className="snes-chip" style={{ fontSize: "11px", color: "var(--snes-ink)", borderColor: "var(--snes-red)" }}>
                          <span style={{ color: "var(--snes-red)" }}>▼</span> {h}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                </div>
              </div>
            );
          })}
      </div>
    </SnesModal>
  );
};
