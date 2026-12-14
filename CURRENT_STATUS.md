# Settling Up — Current Status & Handoff

*Updated 2026-09-27. Supersedes the 2026-09-05 snapshot while retaining its
gameplay-arc history. `TASKS.md` / `progress.md` are historical Phase A records —
that migration finished in June 2026.*

## 2026-09-27 map/menus pass (now on `main`) — READ THIS FIRST

- **Six area commits** on top of `4ad9167` (audio, chrome CSS, city map, menus, in-run
  views, docs), fast-forwarded from branch `feat/map-wayfinding-menus` onto `main` (`755d44c`):
  city-map wayfinding layer, City view hand-offs, 48px chrome CSS, menus, in-run
  views, and a muted-path Sound-switch fix. Summary, decisions and the corrected
  device listening checklist: `docs/UI_MAP_PASS_2026-09-27.md`.
- Gates on that tree: `npx tsc -b` 0 · `npx eslint .` 0 · **466/466 tests** (52 files) ·
  `npm run build` green. Balance sim 100% (Classic/Speed/Festival ×12, stakes).
- **Device correction:** `4ad9167` never ran on the phone — every launch died in
  `_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption` (Xcode 27 / iOS 27
  SDK requires the UIScene lifecycle). The "live app process" noted below was not proof
  of a running app. Fixed in the gitignored native shell (`DEVICE.md` §2b); the
  branch build was installed and launched 2026-09-27 and stayed alive
  (WebView loaded, no new crash report). Still no phone taps, screenshots or listening.
- **Decisions (2026-12-13):** the iPhone silent switch keeps muting the score (no
  `navigator.audioSession` change; the usual choice for games). The three flagged brands in event
  copy now have parody names (Gigantic Records, Bandcramp, a Shill station). The pixel-font call (restore vs adopt the fallback) waits for a
  look at the build on the phone.

## Health at `4ad9167` (2026-09-26 — historical; current gates are above)

- `npx tsc -b` 0 errors · `npx eslint .` 0 problems · **428/428 tests** across 48 files ·
  `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm run build` green on 2026-09-26.
- This handoff edit leaves only `CURRENT_STATUS.md` and `CLAUDE.md` modified,
  uncommitted. Local `main` is **one commit ahead** of `origin/main` (`d6fec18`).
  A safety review blocked `git push origin main`; do not bypass it.
  `4ad9167` has **no CI result** until the user explicitly approves a retry and it lands.
- Node 22 CI was green for the prior pushed arc (`1f4ffba` and label fix `d5dcaeb`).
  A benign `actions/checkout@v4` / `setup-node@v4` Node 24 annotation was noted
  then; it was not rechecked for this handoff.
- `4ad9167` was built, signed, installed, and launched on Tom's paired iPhone 16 Pro
  on 2026-09-26; a live app process was observed. This proves deployment, **not**
  a phone visual review or listening pass.

## What this is

A $6.99 premium single-city demo (Long Island) of a cozy-pixel-satire roguelike
music-*promoter* game — Balatro/Slay-the-Spire/Stacklands feel, written as a love
letter to the scene. `TOURING_ENABLED=false` gates the multi-city game. Real
artists are post-launch. Full context lives in the memory index (auto-loaded);
`CLAUDE.md` has the stack + house rules.

## Since the 2026-09-05 handoff

| commit | change | verification boundary |
|---|---|---|
| `3fae35f` | One shared sound switch/volume path for game and map effects | Typecheck, lint, and tests passed; device effect not heard here |
| `d6fec18` | Headless 874×402 phone-frame browser tour harness | Browser navigation and error capture, not a physical-phone screenshot |
| `4ad9167` | UI/graphics usability pass and composed-score transitions | Phone-frame browser sweep, 428 tests, signed iPhone install/launch; not pushed |

`4ad9167` moves TURN/NEXT TURN into the HUD instead of over content, opens the
City map at a useful zoom with recenter/zoom controls, pins the main actions in
the run picker, Shows, and Save/Load, exposes the Synergies codex, and tightens
Settings and other phone-frame headers. It fixes a map-effect teardown race.
Shop/venue markers are still abstract: map wayfinding/art needs a separate pass.

Music in that commit: the four existing AAC files were **not** re-rendered, and
their measured valid-frame `loopEnd` values did not change. Per-track gains now
match measured loudness at roughly −14.5 LUFS before the shared slider; title
playback is gated to the first tap instead of starting behind the splash; City preloads; composed-track
changes keep the old bed until the new buffer decodes, then crossfade over 300 ms.
Browser `window.__gameAudio` checks passed. Positive encoded true peaks remain
a future render/headroom concern, not proof of audible clipping in the game.
See `docs/UI_MUSIC_SWEEP_2026-09-26.md` for measurements and the listening guide.

## Previous gameplay arc (2026-07-30 → 08-01), oldest first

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

- **Earlier browser gameplay pass:** routed views DO mount (old memory claim was wrong).
  Door-deal booking, room-quoted fees re-pricing by bill slot, promo "Pushes left N/M" with
  room-priced flyers ($20 → $6 in the basement), day job dropping the budget, Condos chip,
  a faction reckoning firing off standings, the **full WIN ceremony** (grade, Scene Points,
  Climb, stake/mode unlocks, band-logo reveals, objective payout), Climb → Pay to Play run,
  and all four composed tracks decoding/looping/switching (`window.__gameAudio`).
- **2026-09-26 browser pass:** splash, title, Settings, Scene Points, run picker,
  City, Bands, Shows, Promo, Jobs, More, Synergies, Save/Load, Challenges,
  no-shows confirmation, and turn results at 874×402; zero page errors after
  the map-effect fix. Title was preloaded but silent before tap; the tap started
  the composed buffer, and City preloaded on the menu. The Show BOOK action was
  visible and enabled after choosing band and venue.
- **Device:** `npm run build:mobile` refreshed and synced the web bundle. Xcode
  signed a Debug iOS app for team `AJZ3YHSY6Q`; `devicectl` installed and
  launched `com.settlingup.app` on 2026-09-26. The built app's `index.html`
  matched `dist/` by SHA-256. Recipe in memory `ios-device-build`.
- **Earlier balance sim** (the oracle, `balanceSim.sim.ts`, run via the tmp-copy trick): classic 19,
  speed 9–12, festival 18, all 100%, with a promoter that now promotes.

## Not yet verified — honest list

1. **No actionable device listening notes were supplied** for the installed build.
   The agent has not verified musical fit, relative level, WebKit AAC decode, or
   gapless seams by ear. On the title, listen across ~42 s and ~84 s; then check
   City and the intense/festival tiers. Do not re-render from source inspection
   alone. With notes, use brew `python3 scripts/composeMusic.py` and update
   `src/utils/musicManifest.ts` loop ends from its printed valid-frame lengths.
2. **Phone UI and economy playtest:** install/launch succeeded, but no phone taps,
   screenshots, or hands-on gameplay feedback were captured for `4ad9167`.
   The earlier balance sim was not rerun for the UI/audio-only arc.
3. **CI for `4ad9167`:** pending push approval; prior Node 22 green does not
   validate this unpushed commit.
4. **Creative art/music decisions:** City wayfinding markers, menu polish on the
   actual phone, title's late lead entry, City's repeated four-bar motif (its
   intended final `transpose` is a no-op), and the short intense/festival loops
   need user review rather than guessed taste fixes.

## Where to go next

- **Get explicit approval to push `4ad9167` to `origin/main`**, then check CI on
  that head. The iPhone already has this local commit; do not call it pushed.
- **Get actual device listening notes** using the five checkpoints in
  `docs/UI_MUSIC_SWEEP_2026-09-26.md`; then iterate composition and render.
- **Do a distinct city-map/menu art and wayfinding pass** with phone screenshots
  or direct feedback; the 2026-09-26 work fixed layout/usability, not all graphics.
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
- For phone-frame UI QA, use `node scripts/qa/tour.mjs` at 874×402 and inspect
  screenshots plus `console-errors.txt`; the browser is not device proof.
- Device deploy needs a **fresh web build before Capacitor sync** (`npm run
  build:mobile` does both). `ios/` is ignored. Current Xcode requires the
  native build override `IPHONEOS_DEPLOYMENT_TARGET=15.0` for the generated
  project/Pods (which default to 14.0); `-destination 'generic/platform=iOS'`
  avoids relying on an awake phone during compile. Then install/launch with
  `devicectl` as in memory `ios-device-build`. Do not expose signing credentials.
- "Operation not permitted" on the project path = the external drive remounted. Retry.

## Pointers

- Memory index (auto-loaded): `~/.claude/projects/-Volumes-Satechi-Code-basement-to-breakthrough/memory/MEMORY.md`
  — one line per topic; the arc above is `guarantee-vs-door`, `promotion-pricing`,
  `factions-system`, `objectives-system`, `band-traits-system`, `composed-score`, `ios-device-build`.
- `DEVICE.md` — orientation lock + native project notes (the deploy recipe itself is in memory).
- `docs/UI_MUSIC_SWEEP_2026-09-26.md` — current measured UI/music findings,
  track loudness and loop lengths, verification boundary, listening checklist.
- Older `docs/` files are historical and may describe systems removed in the
  June 2026 cleanup; the dated UI/music sweep above is current.
