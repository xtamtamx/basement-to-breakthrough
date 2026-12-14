# City-map wayfinding + menus pass — 2026-09-27

Committed on branch `feat/map-wayfinding-menus` as six area commits on top of `4ad9167`, then
fast-forwarded onto `main` (`755d44c`).
Built, signed, installed and **launched** on the iPhone 16 Pro (iOS 27.2 beta) on
2026-09-27 ~14:50; process confirmed alive, no new crash report.

## Verification boundary

- **Browser (headless Chrome, 874 × 402 @2x, `scripts/qa/tour.mjs`):** every
  screen named below, all five skins for the chrome/menus, zero page errors.
  Measurements (tap rects, font sizes, contrast, header heights) are browser
  measurements, not phone measurements.
- **Device:** install + launch + WebView loaded + process alive only. No one has
  looked at the phone screen, tapped anything on it, or listened to it.
- **Gates on the final tree:** `npx tsc -b` 0 · `npx eslint .` 0 · 466/466 tests
  (52 files) · `npm run build` green. The PKG-4 agent also ran the balance sim
  (scratch config, no repo files): Classic/Speed/Festival 100% ×12, stakes 100%.

## The device finding: the app had not been launching

Every launch on the phone — including the 2026-09-26 22:29 launch of `4ad9167` —
died with `EXC_BREAKPOINT` in `_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`.
Xcode 27 / the iOS 27 SDK requires the UIScene lifecycle; the Capacitor 7 shell is
AppDelegate-only. `devicectl` still prints "Launched application", which is why the
previous handoff read it as running. Fixed in the (gitignored) native shell with a
scene manifest + `SceneDelegate`; recipe and verification steps are in `DEVICE.md` §2b.

## What changed (six file-exclusive packages + lead follow-ups)

**City map (`PixelCityMap.tsx`, new `mapMarkers.ts`, `PixelIcon.tsx`).** Taps now
open the building you tapped (2/19 markers opened a neighbour at run start). Markers
sit on their own roof as constant-size screen-space plates drawn after the post-FX,
with a distinct pixel glyph per shop kind (the cyan "bag" read as a padlock). Venue
names are always shown; hiring shops get a briefcase pip + name; booked venues a
calendar pip + countdown; only tonight's venue gets the crowd/glow. District labels
are a constant 11 px and avoid the chips/zoom column/nav. Recenter glides back to
the default zoom and frames tonight's → soonest booked → home venue (tap again to
cycle). Off-screen venues get edge chevrons. The camera no longer snaps back on
every turn/tab switch, and shops no longer jump lots when a venue unlocks.

**City view (`CityView.tsx`, `DistrictViewBasic.tsx`, `MainGameView.tsx`).** The
map ends at the nav. Tapping ground shows a one-row district card over the map
(no more leaving the map). Venue sheet: "Book a show here" (preselects the room in
Shows), real district name, honest "Show tonight / in N turns". The Venues chip
opens an "Around town" legend + find list. "Show on map" only appears for places
the map actually drew (lead follow-up; a job can sit at a shop with no storefront).

**Chrome CSS.** HUD is 48 px in all skins; the city name is back at 874 px; chips
and small buttons meet the 11 px floor (font family unchanged — see decisions);
sliders lose the box-in-a-box; gold buttons reach 4.5:1 in every skin; balanced
danger buttons stop looking like primaries. Lead follow-up: full-sellout
`--snes-green` #1a8f4c → #167941 (was 3.52–4.14:1 on that skin's papers, now ≥4.64).

**Menus.** Fixes a `4ad9167` regression: a run still in turn 1 could not be
continued after closing the app. Title buttons now show their true colours (a
frame div was dimming them to 0.7×) with New Game > Scene Points > Settings.
Title Settings uses the game's confirm dialog and hides Abandon Run. Settings,
Scene Points, Challenges are 720 px two-column sheets; run picker is two-column
with the stake row above the fold; run-end is a two-column layout; More is one row
with Escape/focus handling; Save/Load tabs/labels tidied.

**In-run views.** Shows: Net visible before booking (and in the BOOK label),
upcoming-show "Map" chips, cards on `.snes-panel`. Jobs: district + "Map" on shop
jobs. Promo: opens on the soonest show instead of empty. Event cards: description
visible at scroll 0, one-row header. Turn results: 720 px two-column, `+$41` net.
Band sheet: Sign in the footer. Synergies codex: compact locked grid. Bands header
(lead follow-up) is one 40 px row (was 63 px). lucide → existing PixelIcon glyphs
where one exists.

**Audio engine (lead, muted paths only).** The Sound switch now restarts the right
bed: muting on the title then un-muting in the city used to play the TITLE theme
there; a tier change while muted used to play the old tier; a muted launch left the
city silent until the next 30/70 crossing. `gameAudio.ts` now remembers the wanted
track while muted; with Sound ON the code path is byte-identical. 3 regression
tests (all fail on `4ad9167`). No track, gain, loop or composer change.

## Decisions that need the user

1. **The pixel font.** `public/fonts/pressstart2p.woff2` (and `bebasneue`, `oswald`)
   contain **no Latin letters or digits** (cmap checked: 0 of A–Z/a–z/0–9), so every
   "Press Start 2P" string has rendered in a monospace fallback since June; the
   approved phone-frame passes were judged on that fallback. Restore the real font
   (needs a font download) or adopt the fallback look formally.
   *2026-12-13: the user will decide after looking at the build on the phone.*
2. **Real brand names in event copy:** "Atlantic Records" (`EventCardSystem.ts:207`),
   plus "Bandcamp" and "Shell" per the in-run reviewer. Parody names wanted.
   *2026-12-13: done — Gigantic Records, Bandcramp, a Shill station (card ids unchanged).*
3. **Deferred look changes** (need eyes on the phone): sprite palette-snapping,
   the world-edge fade width, scanline/bloom retune, pixel sparkles vs soft motes,
   integer-zoom snapping, the chip font family.
4. **Design calls surfaced:** stable lots put newly unlocked venues on outer lots
   (chevrons + Recenter cycling compensate); jobs can exist at shops with no
   storefront (DayJobSystem places 8 jobs round-robin; the map has ~4 lots/district).
5. **Held audio items (land with your notes):** `resume()` only handles
   `suspended` (WebKit may report `interrupted`); map-tap click is an
   `HTMLAudioElement` iOS may not volume-scale; no hysteresis at 30/70; title
   silent after returning from run-end until you tap.
6. **Silent switch.** *2026-12-13: keep respecting it* — the score is muted when the phone
   is on silent, and the app sets no audio-session type. Checklist item 12 confirms it.

## Device listening checklist (for the build installed 2026-09-27)

Nothing here has been heard. Seam times come from the manifest `loopEnd` values,
which match `afinfo` valid-frame lengths exactly (title 1,840,696 frames @ 44.1 kHz
= 41.739138 s; city 76.8 s; intense 25.263152 s; festival 30.47619 s).

0. **Setup:** Silent mode OFF (the app sets no audio-session category, so the
   ringer switch is expected to mute the score). Speaker, ~50% media volume, nothing
   else playing. Settings → Sound & Music ON, Volume 70% (default). Optional: screen
   recording, so you can scrub back to a seam.
1. **Splash silence:** force-quit, relaunch, wait ≥5 s on TOUCH TO START → silence.
2. **Title start:** tap once → "Basement Light" from its opening (bass + soft
   arpeggio; melody enters ~0:21). Note a late start, a click, or a buzzy synth first.
   Fast-tap variant: tap the instant the splash is tappable; note any synth stand-in.
3. **Title seams:** stay on the title. Seams at **0:41.74, 1:23.48, 2:05.22** after
   the tap (a held A4 ~0:39–0:41 leads into each). Per seam: click, gap, doubled hit,
   echo cut off, or pulse hiccup? (AirPods too, if handy.)
4. **Run picker:** New Game → music continues unchanged under the picker.
5. **Title → City handoff:** Play Classic (opens under 30 rep) → a C-E-G chime with a
   0.30 s crossfade into "Day Off in Bagel Hamlet" from bar 1. Note a hole, both songs
   audible >~0.5 s, a click, a level jump, or the chime clashing with the downbeat.
6. **City repetition:** play ≥4 min. Seams at **1:16.80, 2:33.60, 3:50.40** (snare
   fill ~1:16.2 into the bar-1 kick). The motif/answer alternates every 9.6 s; the
   composer's intended late "lift" (~0:57.6) is a no-op, so don't expect one. Your
   call: when it starts to feel repetitive, whether the lead is too busy under menus,
   whether SFX stay clear.
7. **Intense ("Load-In at Eight"):** switches when the HUD reputation reaches **30**
   (current rep, not peak; any rep change — promo, events, results — can trigger it
   mid-turn). Seams **0:25.26, 0:50.53, 1:15.79** after the switch; fill at ~0:24.7 into
   the wrap crash. Judge fit at 152 bpm, level vs City, SFX clarity, switch timing.
8. **Festival ("The Big Stage"):** at **70** rep. Seams **0:30.48, 1:00.95, 1:31.43**;
   riser from ~0:28.6 into the wrap crash (no gap, no doubled crash).
9. **Downshift:** falling back under 70/30 switches down immediately (no
   hysteresis). Note if it flip-flops in normal play.
10. **Sound switch:** OFF → the bed stops instantly (no fade — listen for a click);
    SFX and the map click should go silent too. ON → restarts **the track for where
    you are now** from bar 1 (fixed in this build: title theme in the city / stale
    tier / silent city after a muted launch). After a muted launch, turning Sound on
    in the city may play a brief synth stand-in before the composed bed — note it.
    Drag the slider while music plays: any zipper noise or crackle?
11. **Map tap click:** tap a building at Volume 70% and at 20%. It is an HTML audio
    file (the rest is Web Audio); iOS may ignore the slider → same loudness at both,
    possibly loud (file peaks −2.4 dBFS). Or it may be silent. Note either.
12. **Silent mode / other apps:** Silent ON — is the score muted? SFX? map click?
    Silent OFF with a podcast playing — does the game mix or pause it; does a map
    tap stop the podcast?
13. **Interruptions:** Home ~10 s and back; lock/unlock; Control Center; a call or
    Siri. Does the bed resume by itself? Note which one leaves it dead (only
    `suspended` is handled in code); toggling Sound off/on is the in-app recovery.
14. **Title drummer vs audio:** the drummer animates kick on every beat, snare on 2
    and 4; the track has no kick. Does it look "off"?
15. **After a run:** Main Menu from run-end → the city bed hard-stops and TOUCH TO
    START returns; the title restarts only when you tap. Does that feel broken?

Only the ear on the phone can judge: taste/fit, perceived loudness and SFX balance,
seam clicks/gaps (WebKit AAC decode + resampling), crossfade feel, repetition
fatigue, Silent-mode and other-app behaviour, interruption recovery, Bluetooth
latency, map-click loudness. Browser-verified (state only, never sound): pre-tap
silence, title from offset 0, city preload, the ≥30/≥70 thresholds and instant
downshift, old bed kept until the new decodes, 300 ms ramps, and the three fixed
Sound-switch cases.

Send back per item: OK, or the timestamp + one word (click, gap, doubled, level
jump, wrong track, late start, busy, repetitive) + speaker/AirPods.
