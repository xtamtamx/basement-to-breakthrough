import { describe, it, expect } from "vitest";
import {
  SLIDER_DEFAULT, MUSIC_BED_TRIM, CLICK_TRIM,
  musicGainFor, sfxGainFor, clickGainFor,
} from "../audioMix";

describe("audioMix — one slider, three paths, default mix preserved", () => {
  it("at the default slider position every path sits at its historical level", () => {
    expect(musicGainFor(SLIDER_DEFAULT)).toBeCloseTo(MUSIC_BED_TRIM, 6);
    expect(sfxGainFor(SLIDER_DEFAULT)).toBeCloseTo(1, 6);
    expect(clickGainFor(SLIDER_DEFAULT)).toBeCloseTo(CLICK_TRIM, 6);
  });

  it("slider at zero silences every path", () => {
    expect(musicGainFor(0)).toBe(0);
    expect(sfxGainFor(0)).toBe(0);
    expect(clickGainFor(0)).toBe(0);
  });

  it("scales all paths together and never exceeds unity", () => {
    const half = SLIDER_DEFAULT / 2;
    expect(musicGainFor(half)).toBeCloseTo(MUSIC_BED_TRIM / 2, 6);
    expect(clickGainFor(half)).toBeCloseTo(CLICK_TRIM / 2, 6);
    expect(sfxGainFor(1)).toBe(1);
    expect(musicGainFor(1)).toBeLessThanOrEqual(1);
    expect(clickGainFor(1)).toBeLessThanOrEqual(1);
    expect(musicGainFor(5)).toBe(musicGainFor(1)); // clamped input
  });
});
