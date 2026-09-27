# UI and music sweep — 2026-09-26

## Verification boundary

- Reviewed the splash, title, Settings, Scene Points, run picker, City, Bands, Shows, Promo, Jobs, More, Synergies, Save/Load, Challenges, the no-shows confirmation, and turn results at 874 × 402 CSS pixels (2× capture). The browser tours recorded no page errors after the map-effect teardown fix.
- Browser checks confirmed title audio is preloaded but not playing before the first tap; the first tap starts the composed title buffer without a synth interlude. The city buffer also preloads while the title menu is open.
- This is not an iPhone listening test. No one here has verified the AAC wrap, relative level, or musical fit by ear on the device. Touring, progression, and the run-end ceremony were not revisited in this pass.

## UI findings and changes

- The floating turn controls covered City labels and third-column actions. TURN and NEXT TURN now live in the top HUD; the bottom bar and scroll padding reserve a consistent 42 px.
- City opened on too little of the neighborhood. Its default zoom is now 1.5, with matching 40 px pixel controls and a recenter action. Shop and venue badges remain abstract and need a separate wayfinding/art pass.
- The run picker, Show booking, and Save/Load each had a primary action below the fold. Their actions are now pinned, and the save summary is one compact row.
- The Synergies codex was almost completely hidden by its own fixed chrome. The instincts strip is now expandable and the codex scrolls with its filters.
- Settings now says “Sound & Music,” puts its volume control before graphics, and fits both audio controls in the first view. The false Continue state on an empty persisted MENU run is removed.
- Rapidly leaving City while the optional Pixi glow filter loaded could destroy its stage before a later `addChild`. The async setup now exits after teardown.

## Music measurements

The bundled AAC files were **not** re-rendered. `afinfo` valid-frame lengths still match every manifest `loopEnd` exactly; the manifest trims AAC tail padding. `ffmpeg` measured the encoded files before the shared music slider:

| Scene / file | Loop | Measured loudness | Encoded true peak | New track gain | Approx. matched loudness |
| --- | ---: | ---: | ---: | ---: | ---: |
| Title / `basement-light.m4a` | 41.739138 s | −10.72 LUFS | −0.96 dBTP | 0.65 | −14.46 LUFS |
| City / `day-off.m4a` | 76.8 s | −14.56 LUFS | +2.98 dBTP | 1.00 | −14.56 LUFS |
| Intense / `load-in.m4a` | 25.263152 s | −10.80 LUFS | +4.26 dBTP | 0.65 | −14.54 LUFS |
| Festival / `big-stage.m4a` | 30.47619 s | −13.16 LUFS | +1.88 dBTP | 0.85 | −14.57 LUFS |

Track gain is before the shared music level (0.3 at the default slider position). It corrects the nearly 4 dB title/intense-versus-city mismatch without changing the mixes. The positive encoded true peaks, especially on `load-in`, are a production-headroom concern for a future render, not proof of audible clipping at the game's output level.

Code/arrangement review, **not an ear verdict**:

- `Basement Light` spends its first eight bars (~20.9 s) on bass and arpeggio before the lead melody enters. The title wrap is the most important seam to check on device, twice in a row.
- `Day Off in Bagel Hamlet` is longer, but its motif/answer cycle recurs every four bars. The intended final-cycle `transpose` in `composeMusic.py` currently produces the same notes, so that stated lift is absent.
- `Load-In at Eight` changes from a short riff to an octave-lift chorus, then returns every ~25 s. `The Big Stage` repeats its eight-bar anthem twice and adds a last-bar riser; both may expose repetition in a long run.
- Tier changes now retain the outgoing composed track until the next buffer is ready and crossfade for 300 ms. A switch may still land mid-phrase; only device listening can decide whether the timing feels musical.

## Device listening pass

> **Superseded 2026-09-27** by the corrected, timestamped checklist in
> `docs/UI_MAP_PASS_2026-09-27.md`. Also: the `4ad9167` build installed on
> 2026-09-26 never actually ran on the phone — it crashed at launch (iOS 27 SDK
> UIScene requirement, see `DEVICE.md` §2b), so no listening pass was possible on it.

1. On the splash, check for silence before tapping. Tap once: the title should begin at its opening, without a brief city-theme blip.
2. Stay on title past 42 s and 84 s. Note any click, gap, doubled transient, or loss of the beat at the wrap.
3. Start a run and listen for the title-to-city handoff. Play City for several minutes; note whether the four-bar motif feels repetitive or too busy under decisions.
4. At reputation 30 and 70, compare musical fit, transition timing, and perceived level against City. Check whether SFX remain clear at the preferred slider setting.
5. Toggle Sound & Music off and on. It should mute/restart the bed as well as game/map effects. Report any device-only behavior separately from the browser checks.

No compositional or render change should be made from source inspection alone; use those listening notes first.
