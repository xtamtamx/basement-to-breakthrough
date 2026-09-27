import { describe, it, expect, beforeEach } from 'vitest';
import { useGameStore } from '@stores/gameStore';
import { GamePhase } from '@game/types';
import { isResumableRun, startNewRun } from '../runLifecycle';

// Continue regression (4ad9167): the title hid Continue while phase === MENU,
// but startNewRun never left MENU, so a run reopened during turn 1 was lost.
describe('isResumableRun', () => {
  const snap = { some: 'snapshot' };

  it('offers nothing without a persisted store', () => {
    expect(isResumableRun({ phase: GamePhase.PLANNING, runtimeSnapshot: snap }, false)).toBe(false);
  });

  it('rejects a fresh / reset store (MENU, no snapshot)', () => {
    expect(isResumableRun({ phase: GamePhase.MENU, runtimeSnapshot: null }, true)).toBe(false);
    expect(isResumableRun({ phase: GamePhase.MENU, runtimeSnapshot: undefined }, true)).toBe(false);
  });

  it('resumes a turn-1 run persisted by the old build (MENU + run-start snapshot)', () => {
    expect(isResumableRun({ phase: GamePhase.MENU, runtimeSnapshot: snap }, true)).toBe(true);
  });

  it('resumes a run in progress', () => {
    expect(isResumableRun({ phase: GamePhase.PLANNING, runtimeSnapshot: snap }, true)).toBe(true);
    expect(isResumableRun({ phase: GamePhase.PLANNING, runtimeSnapshot: null }, true)).toBe(true);
  });

  it('never resumes a finished run', () => {
    expect(isResumableRun({ phase: GamePhase.GAME_OVER, runtimeSnapshot: snap }, true)).toBe(false);
    expect(isResumableRun({ phase: GamePhase.GAME_OVER, runtimeSnapshot: null }, true)).toBe(false);
  });
});

describe('startNewRun', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
  });

  it('leaves the store in PLANNING with a run-start snapshot, so Continue survives a turn-1 reload', async () => {
    expect(useGameStore.getState().phase).toBe(GamePhase.MENU);
    await startNewRun('classic', 0);
    const s = useGameStore.getState();
    expect(s.phase).toBe(GamePhase.PLANNING);
    expect(s.runtimeSnapshot).not.toBeNull();
    expect(s.currentRound).toBe(1);
    expect(isResumableRun(s, true)).toBe(true);
  });

  it('a reset (abandon) makes the run non-resumable again', async () => {
    await startNewRun('classic', 0);
    useGameStore.getState().resetGame();
    expect(isResumableRun(useGameStore.getState(), true)).toBe(false);
  });
});
