import { describe, expect, test } from "bun:test";

import { loudnessOf, SilenceWatch, VoiceLevels } from "../apps/extension/src/voice-level";

function tone(amplitude: number): Float32Array {
  return Float32Array.from({ length: 4_096 }, (_, index) => amplitude * Math.sin(index / 7));
}

describe("how loud a voice is", () => {
  test("goes from silence to loud speech", () => {
    expect(loudnessOf(new Float32Array(4_096))).toBe(0);
    expect(loudnessOf(tone(0.0005))).toBe(0);
    expect(loudnessOf(tone(0.05))).toBeGreaterThan(50);
    expect(loudnessOf(tone(0.05))).toBeLessThan(70);
    expect(loudnessOf(tone(1))).toBe(100);
  });
});

describe("the loudness of a voice file", () => {
  test("keeps the loudest measurement of each tenth of a second", () => {
    const levels = new VoiceLevels();
    levels.add(0, 10);
    levels.add(50, 40);
    levels.add(100, 20);
    levels.add(150, 5);

    expect(levels.finish(200)).toEqual([40, 20]);
  });

  test("fills the tenths a late measurement skipped", () => {
    const levels = new VoiceLevels();
    levels.add(0, 10);
    levels.add(350, 30);

    expect(levels.finish(400)).toEqual([10, 30, 30, 30]);
  });

  test("is as long as the file", () => {
    const levels = new VoiceLevels();
    levels.add(0, 10);
    levels.add(900, 10);

    expect(levels.finish(250)).toHaveLength(3);
    expect(levels.finish(1_200)).toHaveLength(12);
    expect(levels.finish(1_200).at(-1)).toBe(0);
    expect(levels.finish(60 * 60 * 1_000)).toHaveLength(20_000);
  });
});

describe("a microphone without any sound", () => {
  test("is noticed after six seconds", () => {
    const watch = new SilenceWatch();
    watch.hear(0, 2_000);
    expect(watch.isSilent(7_900)).toBeFalse();
    expect(watch.isSilent(8_000)).toBeTrue();

    watch.hear(3, 8_100);
    expect(watch.isSilent(8_100)).toBeFalse();
  });

  test("is no surprise while muted, or once it was heard", () => {
    const watch = new SilenceWatch();
    watch.hear(0, 0);
    watch.rest();
    expect(watch.isSilent(60_000)).toBeFalse();
    watch.hear(0, 60_000);
    expect(watch.isSilent(65_000)).toBeFalse();

    watch.hear(20, 65_000);
    watch.rest();
    watch.hear(0, 70_000);
    expect(watch.isSilent(90_000)).toBeFalse();
  });
});
