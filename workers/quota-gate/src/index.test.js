import test from "node:test";
import assert from "node:assert/strict";
import { LIMITS, getWindows, estimateInputTokens } from "./index.js";

test("quota constants match the agreed global limits", () => {
  assert.deepEqual(
    {
      rpm: LIMITS.rpm,
      rpd: LIMITS.rpd,
      imagesPerMinute: LIMITS.imagesPerMinute,
      itpm: LIMITS.itpm,
      otpm: LIMITS.otpm,
      tpm: LIMITS.tpm,
      tpd: LIMITS.tpd,
      maxImagesPerRequest: LIMITS.maxImagesPerRequest,
      maxPromptTokens: LIMITS.maxPromptTokens,
      maxOutputTokens: LIMITS.maxOutputTokens,
    },
    {
      rpm: 10,
      rpd: 100,
      imagesPerMinute: 3,
      itpm: 7000,
      otpm: 1000,
      tpm: 8000,
      tpd: 200000,
      maxImagesPerRequest: 3,
      maxPromptTokens: 400,
      maxOutputTokens: 300,
    },
  );
});

test("input reservation includes 2048 tokens per image plus prompt estimate", () => {
  assert.equal(estimateInputTokens(1, 400), 2448);
  assert.equal(estimateInputTokens(2, 400), 4496);
  assert.equal(estimateInputTokens(3, 400), 6544);
});

test("minute window starts on UTC minute boundary", () => {
  const before = Date.UTC(2026, 11, 22, 12, 34, 59, 999);
  const after = Date.UTC(2026, 11, 22, 12, 35, 0, 0);
  assert.equal(getWindows(before).minuteStart, Date.UTC(2026, 11, 22, 12, 34, 0) / 1000);
  assert.equal(getWindows(after).minuteStart, Date.UTC(2026, 11, 22, 12, 35, 0) / 1000);
});

test("Tehran day rolls over at 20:30 UTC", () => {
  const before = Date.UTC(2026, 11, 22, 20, 29, 59, 999);
  const after = Date.UTC(2026, 11, 22, 20, 30, 0, 0);
  assert.equal(getWindows(before).dayStart, Date.UTC(2026, 11, 21, 20, 30, 0) / 1000);
  assert.equal(getWindows(after).dayStart, Date.UTC(2026, 11, 22, 20, 30, 0) / 1000);
});
