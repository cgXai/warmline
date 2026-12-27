import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, OFF, configPath, floorFor, floorOf, parseConfig } from "../src/config.ts";
import type { Floor, Floors } from "../src/config.ts";
import { calls, line, projects, runConfigured } from "./helpers.ts";
import type { Printed } from "./helpers.ts";

/** The clock of these tests. */
const NOW = Date.UTC(2026, 0, 1, 12);

/** A config file holding that text. */
function file(text: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "warmline-config-")), "config.json");
  writeFileSync(path, text);
  return path;
}

/** An active session at 320k, growing by 500 a call: best context 184k at the default constants, for Opus 5.6. */
function session(model?: string): string[] {
  return calls(NOW - 180_000, [319_000, 319_500, 320_000], model).map((one) => line(one));
}

/** A run on one such session, with that config file's text. */
async function configured(text: string, flags: readonly string[] = [], model?: string): Promise<Printed> {
  return runConfigured(projects({ alpha: session(model) }), NOW, file(text), "--json", ...flags);
}

/** What that run gives when its one session is advised so, from that floor. */
function advised(advice: string, floor: number | null): unknown {
  const out: unknown = expect.stringMatching(new RegExp(`"advice": "${advice}",[^}]*"floor": ${String(floor)}\\n`));
  return { status: 0, out, err: "" };
}

describe("where the config file is", () => {
  it("in ~/.config, or under XDG_CONFIG_HOME when that is an absolute path", () => {
    expect(configPath(undefined, "/h")).toBe("/h/.config/warmline/config.json");
    expect(configPath("/x", "/h")).toBe("/x/warmline/config.json");
    expect(configPath("", "/h")).toBe("/h/.config/warmline/config.json");
    expect(configPath("rel", "/h")).toBe("/h/.config/warmline/config.json");
  });
});

describe("a floor's forms", () => {
  it("off, tokens, or a share of the trigger", () => {
    expect(floorOf("off")).toBe("off");
    expect(floorOf(0)).toEqual({ tokens: 0 });
    expect(floorOf(250_000)).toEqual({ tokens: 250_000 });
    expect(floorOf("80%")).toEqual({ share: 0.8 });
    expect(floorOf("62.5%")).toEqual({ share: 0.625 });
    expect(floorOf("6.25%")).toEqual({ share: 0.0625 });
    expect(floorOf("100%")).toEqual({ share: 1 });
  });

  it.each([[-1], [Infinity], [NaN], ["101%"], ["-5%"], ["x80%"], ["80%x"], ["%"], ["80"], ["8.%"], ["on"], [""], [null], [true], [["off"]]])("nothing else: %j", (value) => {
    expect(floorOf(value)).toBeUndefined();
  });
});

describe("the config file", () => {
  it("holds a floor, and floors by model, all optional", () => {
    expect(parseConfig("{}")).toEqual(OFF);
    expect(parseConfig('{ "floor": "80%", "models": { "opus-5-6": 250000, "haiku-5-5": "off" } }')).toEqual({
      floor: { share: 0.8 },
      models: new Map<string, unknown>([["opus-5-6", { tokens: 250_000 }], ["haiku-5-5", "off"]]),
    });
  });

  it.each([
    ["{", "it is not JSON"],
    ["[]", "it must hold an object"],
    ["null", "it must hold an object"],
    ["3", "it must hold an object"],
    ['{ "flor": 1 }', 'unknown key "flor"'],
    ['{ "floor": "low" }', '"floor" takes "off", a number of tokens, or a percentage up to "100%"'],
    ['{ "models": [] }', '"models" must hold an object'],
    ['{ "models": { "opus-9": 1 } }', 'no model "opus-9" in the price table'],
    ['{ "models": { "constructor": 1 } }', 'no model "constructor" in the price table'],
    ['{ "models": { "opus-5-6": -1 } }', '"opus-5-6" takes "off", a number of tokens, or a percentage up to "100%"'],
  ])("refuses %s", (text, message) => {
    expect(() => parseConfig(text)).toThrow(new ConfigError(message));
  });
});

describe("the floor of a session", () => {
  const floors: Floors = { floor: { share: 0.8 }, models: new Map<string, Floor>([["opus-5-6", { tokens: 5 }], ["haiku-5-5", "off"]]) };

  it("is its model's, or else the general one", () => {
    expect(floorFor(floors, "claude-opus-5-6", 300_000)).toBe(5);
    expect(floorFor(floors, "claude-haiku-5-5-20260101", 300_000)).toBeUndefined();
    expect(floorFor(floors, "claude-sonnet-5-6", 300_000)).toBe(240_000);
    expect(floorFor(floors, "something-else", 300_000)).toBe(240_000);
  });

  it("is none for a share of an unknown trigger", () => {
    expect(floorFor(floors, "claude-sonnet-5-6", undefined)).toBeUndefined();
    expect(floorFor(floors, "claude-opus-5-6", undefined)).toBe(5);
  });
});

describe("the config file through the command line", () => {
  it("sets the floor", async () => {
    expect(await configured('{ "floor": 320000 }')).toEqual(advised("compact now", 320_000));
    expect(await configured('{ "floor": 320001 }')).toEqual(advised("keep", 320_001));
    expect(await configured('{ "floor": "off" }')).toEqual(advised("keep", null));
  });

  it("takes a share of the session's own trigger: 50% and 90% of 367k", async () => {
    expect(await configured('{ "floor": "50%" }')).toEqual(advised("compact now", 183_500));
    expect(await configured('{ "floor": "90%" }')).toEqual(advised("keep", 330_300));
  });

  it("sets the floor of one model", async () => {
    const text = '{ "models": { "sonnet-5-6": 0 } }';
    expect(await configured(text, [], "claude-sonnet-5-6")).toEqual(advised("compact now", 0));
    expect(await configured(text)).toEqual(advised("keep", null));
  });

  it("leaves a model with no price unknown, its floor shown all the same", async () => {
    expect(await configured('{ "floor": 0 }', [], "claude-next-9")).toEqual(advised("unknown", 0));
  });

  it("comes after --floor, which takes the same forms and reads no file", async () => {
    expect(await configured('{ "floor": 0, "models": { "opus-5-6": 0 } }', ["--floor", "off"])).toEqual(advised("keep", null));
    expect(await configured("{", ["--floor", "50%"])).toEqual(advised("compact now", 183_500));
  });

  it("the table says there is no early advice only when every floor is off", async () => {
    const table = async (text: string): Promise<string> => (await runConfigured(projects({}), NOW, file(text))).out;
    expect(await table("{}")).toContain("No early advice");
    expect(await table('{ "models": { "opus-5-6": "off" } }')).toContain("No early advice");
    expect(await table('{ "models": { "opus-5-6": 0 } }')).not.toContain("No early advice");
    expect(await table('{ "floor": "80%" }')).not.toContain("No early advice");
  });

  it("stops on a wrong file, naming it and the fault, or neither with --anonymise", async () => {
    const path = file('{ "PLANTED": 1 }');
    expect(await runConfigured(projects({}), NOW, path)).toEqual({ status: 2, out: "", err: `warmline: wrong config file ${path}: unknown key "PLANTED"\n` });
    expect(await runConfigured(projects({}), NOW, path, "--anonymise")).toEqual({ status: 2, out: "", err: "warmline: wrong config file, its path and fault hidden by --anonymise\n" });
  });

  it("stops on a file it cannot read", async () => {
    const path = file("{}");
    chmodSync(path, 0o000);
    expect(await runConfigured(projects({}), NOW, path)).toEqual({ status: 2, out: "", err: `warmline: cannot read ${path} (EACCES)\n` });
  });
});
