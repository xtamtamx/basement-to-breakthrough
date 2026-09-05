# Settling Up — Current Status & Handoff

*Written 2026-09-05 as a clean handoff for a fresh session. Supersedes the
2026-06-12 version of this file (Phase A era). `TASKS.md` / `progress.md` are
historical Phase A records — that migration finished in June 2026.*

## Health (at `main` = `5c32f14`)

- `npx tsc -b` 0 errors · `npx eslint .` 0 problems · **425/425 tests** · `npm run build` green
- `main` is pushed and level with `origin/main`. Working tree clean.
- **One loose end:** local branch `chore/node-22-pins` (`2c5c05a`, 2026-08-30, unpushed,
  never merged) pins `.nvmrc` + `ci.yml` + `release.yml` from Node 20 → 22. Sensible
  (Node 20 is past EOL) and only 4 lines, but **CI has not run on Node 22** — the local
  machine is on Node 25, so pre-commit never exercised 22 either. Nit: `ci.yml`'s step
  is still named "Use Node.js 20". Decision for the user: merge it (recommended), then
  watch one CI run. Until then the checkout is back on `main`.
- The iPhone (`F6D01FE3…`, UDID in memory) has build `5c32f14` **installed**; the
  final launch was refused only because the phone was locked. Unlock and tap the app.

## What this is

A $6.99 premium single-city demo (Long Island) of a cozy-pixel-satire roguelike
music-*promoter* game — Balatro/Slay-the-Spire/Stacklands feel, written as a love
letter to the scene. `TOURING_ENABLED=false` gates the multi-city game. Real
artists are post-launch. Full context lives in the memory index (auto-loaded);
`CLAUDE.md` has the stack + house rules.

## What shipped in the last arc (2026-07-30 → 08-01), oldest first

| commit | change | why it matters |
|---|---|---|
| `2779b44` | Band traits become booking-conditioned, two-sided | Traits were inert data on 38 bands |
| `bc6c8c7` | Objective pool 9 → 16 defs | Speed/Hardcore rolled the SAME 3 every run |
| `48ad8e9` | **Guarantee vs. the door** at booking | The defining promoter trade-off; `DOOR_DEAL_ROOM_CAP=120` is load-bearing (sim-found) |
| `90b1e7b` | Guarantees **quoted for the room** ($10 + $4/expected head) | Fees were 3–7% of the gate above the basement; band choice cost nothing |
| `5fed8a1` | Openers paid as openers (`BILL_POSITION_SHARE=[1,.4,.25]`), quoted room frozen on booking | 3rd act LOST money; upgrades re-priced booked shows |
| `d182154` | **Promotion priced** (room-scaled, stress for legwork, 1.1× cap, budget = lead time) + sim now promotes | The sim had NEVER promoted; when it did Classic fell 22 turns → 8 |
| `8297aa7` | Faction reckonings; alignment thresholds re-centred; factions hold turf | Standings never moved ("dislike" fired on 1 pair in 190) |
| `374b213` | Day job costs a promo push; district panel shows "Condos N%" | Last two backlog items |
| `3e3fafa` | Stake name on the TURN chip | You could be on Pay to Play and nothing said so |
| `5c32f14` | **A composed score** — 4 authored tracks, synth kept as instant-start fallback | The music game's music was three synth loops |

**The demo backlog is CLEAR.** Every item from the 2026-07-10 audit is shipped.

## Verified live (not just by tests)

- **Browser preview (Chrome pane):** routed views DO mount (old memory claim was wrong).
  Door-deal booking, room-quoted fees re-pricing by bill slot, promo "Pushes left N/M" with
  room-priced flyers ($20 → $6 in the basement), day job dropping the budget, Condos chip,
  a faction reckoning firing off standings, the **full WIN ceremony** (grade, Scene Points,
  Climb, stake/mode unlocks, band-logo reveals, objective payout), Climb → Pay to Play run,
  and all four composed tracks decoding/looping/switching (`window.__gameAudio`).
- **Device:** headless build + install + launch works again (new Apple Development identity
  in the keychain since 2026-08-01). Recipe in memory `ios-device-build`.
- **Balance sim** (the oracle, `balanceSim.sim.ts`, run via the tmp-copy trick): classic 19,
  speed 9–12, festival 18, all 100%, with a promoter that now promotes.

## Not yet verified — honest list

1. **Nobody has LISTENED to the score.** It is verified sample-tight and switching correctly;
   whether it is *good* needs the user's ears on device. Expect taste notes → re-render via
   `python3 scripts/composeMusic.py` (brew python; update `musicManifest.ts` loopEnd values
   from the printed lengths — AAC pads ~9ms and the loop point trims it).
2. **The composed-music path on iOS hardware** (WebKit AAC decode + gapless metadata) — only
   verified in desktop Chrome. Listen for a hiccup every 42s on the title.
3. **CI on Node 22** (see the branch above).
4. The stake chip / title theme / faction cards visually on the phone (seen in the pane only).

## Where to go next (candidates, none committed)

- **Music iteration** with the user's notes — the live thread. The studio is code; changes are cheap.
- **Music morphs with DIY↔sellout** — the option the user considered and deferred: the UI skin
  engine already morphs by scene identity; the score could too (raw when DIY, glossy when sold out).
- A **real device playtest** of the whole retuned economy — the sim is the oracle, but the user's
  hands haven't touched the new door/fee/promo loop yet.
- The parked multi-city game is one boolean away (`TOURING_ENABLED`).

## How to work here — the rules that bit this arc

- **Preview == resolution.** Any number the player sees at booking must come from the same
  shared helper the resolver uses (`bandEconomy`, `attendanceProjection`, `showCosts`,
  `venueEquipmentEffects`, `bandTraitEffects`). Rates (60%) are exact; dollars off a
  projection get a `~`.
- **Money is not a win condition** — so ANY mechanic that turns cash into attendance
  accelerates the run. Price it, cap it, or gate it. Then SIM it.
- **Probe the real distribution before choosing a threshold.** Four systems this arc were
  gated against a scale the game never reaches (fees, promo, faction alignment, and the first
  reckoning thresholds). Measure, don't reason.
- **After changing what anything costs, re-check the sim's PLAYER MODEL**, not just its
  output — the harness had never promoted and scored venues on a stale proxy.
- **Delete the duplicate, don't wire it up.** "Fully built, fully dead" code was twice a worse
  copy of a live system.
- Gates: `npx tsc -b` (the real typecheck — `npm run type-check` checks nothing), `npx eslint .`,
  `npx vitest run`, `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm run build`. Sim: copy
  `balanceSim.sim.ts` → `balanceSim.tmp.test.ts`, run with `NODE_OPTIONS=--max-old-space-size=8192`,
  one mode per process, **delete the tmp file** (the pre-commit hook OOMs on it).
- `vi.mock` auto-mocks NEW exports to `undefined` → NaN. Stub explicitly or test pure helpers
  in an unmocked file.
- Dev handles in the browser console: `window.__gameStore`, `window.__gameAudio`.
- "Operation not permitted" on the project path = the external drive remounted. Retry.

## Pointers

- Memory index (auto-loaded): `~/.claude/projects/-Volumes-Satechi-Code-basement-to-breakthrough/memory/MEMORY.md`
  — one line per topic; the arc above is `guarantee-vs-door`, `promotion-pricing`,
  `factions-system`, `objectives-system`, `band-traits-system`, `composed-score`, `ios-device-build`.
- `DEVICE.md` — orientation lock + native project notes (the deploy recipe itself is in memory).
- `docs/` — historical; describes systems removed in the June 2026 cleanup.
