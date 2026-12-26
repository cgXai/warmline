import { describe, expect, it } from "vitest";
import { PRICE_SOURCE, factorOf, priceOf, rewriteCost } from "../src/prices.ts";

describe("the price table (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-26)", () => {
  it("cites its source and the day it was read", () => {
    expect(PRICE_SOURCE).toEqual({ url: "https://platform.claude.com/docs/en/about-claude/pricing", read: "2026-12-26" });
  });

  it.each([
    ["claude-opus-5-6", 4, 0.05],
    ["claude-opus-5-5", 4, 0.05],
    ["claude-opus-5", 5, 0.1],
    ["claude-opus-4-8", 5, 0.1],
    ["claude-opus-4-1", 15, 0.1],
    ["claude-sonnet-5-6", 2, 0.05],
    ["claude-sonnet-5", 2, 0.1],
    ["claude-sonnet-4-6", 3, 0.1],
    ["claude-haiku-4-5", 1, 0.1],
    ["claude-fable-5-2", 8, 0.025],
    ["claude-fable-5-1", 10, 0.025],
    ["claude-fable-5", 10, 0.1],
    ["claude-mythos-5-2", 8, 0.025],
    ["claude-mythos-5-1", 10, 0.025],
    ["claude-mythos-5", 10, 0.1],
    ["claude-opus-4-7", 5, 0.1],
    ["claude-opus-4-6", 5, 0.1],
    ["claude-opus-4-5", 5, 0.1],
    ["claude-opus-4", 15, 0.1],
    ["claude-sonnet-5-5", 2, 0.05],
    ["claude-sonnet-4-5", 3, 0.1],
    ["claude-sonnet-4", 3, 0.1],
  ])("%s: base input $%d per million, cache read %d of it", (model, input, read) => {
    expect(priceOf(model, 1000)).toEqual({ input, cacheRead: read, cacheWrite5m: 1.25, cacheWrite1h: 2, output: 5 });
  });

  it("reads a model string with a date suffix as its version", () => {
    expect(priceOf("claude-sonnet-4-5-20250929", 1000)?.input).toBe(3);
    expect(priceOf("claude-opus-4-20250514", 1000)?.input).toBe(15);
  });

  it("charges Haiku 5.5 more for a prompt over 100,000 tokens, not at it", () => {
    expect(priceOf("claude-haiku-5-5", 100_000)?.input).toBe(0.1);
    expect(priceOf("claude-haiku-5-5", 100_001)?.input).toBe(0.5);
    expect(priceOf("claude-haiku-5-5", 100_001)?.cacheRead).toBe(0.1);
  });

  it("does not take a longer version number for a shorter one", () => {
    expect(priceOf("claude-opus-50", 1000)).toBeUndefined();
    expect(priceOf("claude-opus-5-60", 1000)).toBeUndefined();
  });

  it("knows no price for a model it does not hold", () => {
    expect(priceOf("claude-opus-9-9", 1000)).toBeUndefined();
    expect(priceOf("<synthetic>", 1000)).toBeUndefined();
    expect(priceOf("", 1000)).toBeUndefined();
    expect(priceOf("claude-constructor-1", 1000)).toBeUndefined();
  });

  it("gives each model's input price relative to Opus 5.6", () => {
    const factor = (model: string): number | undefined => {
      const price = priceOf(model, 1000);
      return price === undefined ? undefined : factorOf(price);
    };
    expect(factor("claude-opus-5-6")).toBe(1);
    expect(factor("claude-sonnet-5-6")).toBe(0.5);
    expect(factor("claude-haiku-5-5")).toBe(0.025);
    expect(factor("claude-opus-4-1")).toBe(3.75);
  });

  it("finds the model inside a provider's longer name", () => {
    expect(priceOf("us.anthropic.claude-opus-5-6-v1:0", 1000)?.input).toBe(4);
  });

  it("weighs what a call's cache writes cost more than reads, in input tokens of its own model, and nothing else (hand-computed)", () => {
    const usage = { input: 100, cacheRead: 200_000, cacheWrite5m: 1000, cacheWrite1h: 2000, output: 300 };
    // (1.25 - 0.05)*1000 + (2 - 0.05)*2000 = 1200 + 3900
    expect(rewriteCost(usage, { input: 4, cacheRead: 0.05, cacheWrite5m: 1.25, cacheWrite1h: 2, output: 5 })).toBeCloseTo(5100, 6);
  });
});
