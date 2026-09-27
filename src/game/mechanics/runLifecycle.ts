/**
 * runLifecycle - THE single way a run starts.
 *
 * App's main menu and the run-end "Play Again" button both go through
 * startNewRun so every run gets the same treatment: full state reset,
 * run-config starting resources, and meta-progression bonuses. (Before this
 * existed, "Try Again" silently restarted with the bare store defaults.)
 */

import { useGameStore } from '@stores/gameStore';
import { runManager, RunState } from './RunManager';
import { metaProgressionManager } from './MetaProgressionManager';
import { turnResolutionEngine } from './TurnResolutionEngine';
import { factionSystem } from './FactionSystem';
import { bandRelationships } from './BandRelationships';
import { dayJobSystem } from './DayJobSystem';
import { synergyManager, STARTER_SYNERGIES } from './SynergyManager';
import { persistDiscoveredCombos } from './SynergyEngine';
import { eventCardSystem } from './EventCardSystem';
import { objectiveManager } from './ObjectiveManager';
import { progressionPathSystem } from './ProgressionPathSystem';
import { stakesManager } from './StakesManager';
import { GamePhase, type RunMode } from '@game/types';
import { captureRuntimeSnapshot } from '@game/persistence/runtimeSnapshot';
import { cityRosterSlotBonus } from '@game/world/cityUnlocks';
import { recordBandUnlocks } from '@game/world/bandUnlocks';
import { BASE_ROSTER_SLOTS, ROSTER_SLOT_FLOOR } from '@game/constants/runConstants';

let lastConfigId = 'classic';

/**
 * Is there a run the title's Continue can resume? A persisted store that is
 * mid-run: past MENU (a turn has resolved) OR holding the run-start runtime
 * snapshot (a turn-1 run — startNewRun snapshots before the first turn), and
 * never a finished GAME_OVER board. The snapshot arm also rescues turn-1 runs
 * that builds before the PLANNING fix persisted with phase still MENU.
 */
export function isResumableRun(
  state: { phase: GamePhase; runtimeSnapshot: unknown },
  hasStorage: boolean,
): boolean {
  return (
    hasStorage &&
    (state.phase !== GamePhase.MENU || state.runtimeSnapshot != null) &&
    state.phase !== GamePhase.GAME_OVER
  );
}

export interface RunStartInfo {
  run: RunState;
  bonuses: {
    startingMoney: number;
    startingReputation: number;
  };
}

export async function startNewRun(
  configId: string = lastConfigId,
  stakeTier = 0,
): Promise<RunStartInfo> {
  lastConfigId = configId;
  stakesManager.select(stakeTier);

  // Bank the outgoing run's combo discoveries into the cross-run codex BEFORE
  // the wipe below (SynergyView renders the union; the store copy stays
  // run-scoped because it feeds in-run balance gates).
  persistDiscoveredCombos(useGameStore.getState().discoveredSynergies);

  // Wipe any previous run so a finished (GAME_OVER) run can't bleed through
  useGameStore.getState().resetGame();
  turnResolutionEngine.reset();
  progressionPathSystem.reset(); // run-scoped path must not bleed into the new run
  // The faction + band-relationship singletons accrue standings/memberBands/drift
  // across runs; the store field auto-resets via resetGame() but these don't.
  factionSystem.reset();
  bandRelationships.clearRelationships();
  // The event deck's history (draw dedup) + active events are an app-lifetime
  // singleton; without this a run inherits the prior run's drawn-card set.
  eventCardSystem.reset();
  // A held day job is a singleton too: without this, a job kept at run 1's end
  // keeps paying out (and draining rep/fans/stress) every turn of run 2.
  dayJobSystem.setJob(null);

  const run = runManager.startRun(configId, stakeTier);
  const bonuses = metaProgressionManager.getRunStartBonuses();

  // Roll this run's optional challenges (meta-fame rewards only — see
  // ObjectiveManager). Seeded fresh each run; persisted via the store.
  useGameStore.setState({ runObjectives: objectiveManager.selectForRun(configId as RunMode) });

  // Set starting resources: run config + earned meta bonuses
  const store = useGameStore.getState();
  store.addMoney(
    -store.money + run.config.startingMoney + bonuses.startingMoney,
  );
  store.addReputation(
    -store.reputation +
      run.config.startingReputation +
      bonuses.startingReputation,
  );
  // Seed the venue-ladder high-water mark so a mode that starts with rep
  // already past a tier (e.g. Festival) opens those venues from turn 1.
  useGameStore.setState({ peakReputation: useGameStore.getState().reputation });
  store.addConnections(-store.connections + run.config.startingConnections);
  // Earned meta fanbase (Demo Tape Buzz) — fans drive attendance + win targets.
  if (bonuses.startingFans) store.addFans(bonuses.startingFans);

  await store.loadInitialGameData();
  // Catch up any band unlocks already earned by prior runs' cumulative totals.
  // Idempotent (recordUnlock dedupes), so this is a no-op after a normal run-end
  // — it only matters for a save written before band unlocks existed, and for
  // letting a threshold crossed last run make the band signable from turn 1. The
  // run-END ceremony still celebrates only bands crossed DURING the run.
  recordBandUnlocks(useGameStore.getState().allBands);
  dayJobSystem.refreshJobs();

  // Roster slot cap = base + this mode's delta
  // (Hardcore −1, Festival +1) + permanent Scene Expansion meta upgrade +
  // city-unlock bonuses. Floored at the per-show bill cap so you can always
  // field a full lineup.
  const rosterSlotSources = {
    base: BASE_ROSTER_SLOTS,
    mode: runManager.getRosterSlotDelta(),
    meta: bonuses.rosterSlotBonus,
    city: cityRosterSlotBonus(),
  };
  const maxRosterSize = Math.max(
    ROSTER_SLOT_FLOOR,
    rosterSlotSources.base + rosterSlotSources.mode + rosterSlotSources.meta + rosterSlotSources.city,
  );
  useGameStore.setState({ maxRosterSize, rosterSlotSources });

  // Starting band quality: a flat run-modifier shift (Hardcore −10) plus the
  // meta Talent Scout multiplier (+10%/level). Apply once to the roster.
  const bandQualityShift = runManager.getStartingBandQualityModifier();
  const bandQualityMult = bonuses.bandQualityMultiplier;
  if (bandQualityShift !== 0 || bandQualityMult !== 1) {
    const fresh = useGameStore.getState();
    const adjust = (stat: number) =>
      Math.max(1, Math.round((stat + bandQualityShift) * bandQualityMult));
    fresh.allBands.forEach((band) => {
      fresh.updateBand(band.id, {
        popularity: adjust(band.popularity),
        technicalSkill: adjust(band.technicalSkill),
      });
    });
  }

  // Grant a starter equipped synergy ("instinct") so the synergy loop is live
  // from turn 1 (synergyManager was just cleared by turnResolutionEngine.reset()).
  // A brand-new player (no completed runs — the tutorial-run proxy; the
  // TutorialManager doesn't expose its "done" bit) gets the deterministic gentle
  // COMMON (DIY Hustle, +$10/turn) so onboarding stays stable; after that the
  // slot-1 seed is a random COMMON so every run's build opens differently.
  const starterPool = STARTER_SYNERGIES.filter((s) => s.rarity === 'COMMON');
  const starter =
    metaProgressionManager.getProgression().totalRuns === 0
      ? STARTER_SYNERGIES[0]
      : starterPool[Math.floor(Math.random() * starterPool.length)];
  synergyManager.acquireSynergy(starter, 1);
  // Snapshot NOW so a refresh before the first turn keeps the starter (snapshots
  // are otherwise only captured at end-of-turn / on booking). The run is live
  // from here: leave MENU so the title offers Continue for a turn-1 run too.
  useGameStore.setState({ runtimeSnapshot: captureRuntimeSnapshot(), phase: GamePhase.PLANNING });

  return {
    run,
    bonuses: {
      startingMoney: bonuses.startingMoney,
      startingReputation: bonuses.startingReputation,
    },
  };
}
