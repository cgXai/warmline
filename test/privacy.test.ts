import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calls, line, projects, runOn, userLine } from "./helpers.ts";
import { violations } from "./scan.ts";

/** The clock of these tests. */
const NOW = Date.UTC(2026, 0, 1, 12);
/** What must never be printed. */
const MARKER = "PLANTED-MARKER";
/** The package's folder. */
const REPO = join(import.meta.dirname, "..");

/** The assistant lines of an active session, the marker in every content. */
function marked(model?: string): string[] {
  return [userLine(MARKER), ...calls(NOW - 120_000, [199_000, 200_000], model).map((one, i) => line(one, MARKER, `${MARKER}-${String(i)}`)), userLine(MARKER), `{"usage" ${MARKER}`];
}

/** Every file under a folder, by path, leaving out the given names. */
function files(root: string, skip: readonly string[] = []): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => !skip.includes(entry.name))
    .flatMap((entry) => (entry.isDirectory() ? files(join(root, entry.name), skip) : [join(root, entry.name)]));
}

describe("the privacy law", () => {
  it.each([[[]], [["--json"]], [["--anonymise"]], [["--anonymise", "--json"]]])("no message content is ever printed: %j", async (flags) => {
    const { status, out, err } = await runOn(projects({ alpha: marked() }), NOW, ...flags);
    expect(status).toBe(0);
    expect(out).toContain("200");
    expect(out + err).not.toContain(MARKER);
  });

  it.each([[["--anonymise"]], [["--anonymise", "--json"]]])("--anonymise prints no folder name, path or model, only session-1..n by context: %j", async (flags) => {
    const root = projects({ [`a-${MARKER}`]: marked(`claude-opus-5-6-${MARKER}`), [`b-${MARKER}`]: calls(NOW - 120_000, [300_000, 310_000]).map((one) => line(one)) });
    const { status, out, err } = await runOn(root, NOW, ...flags, "--ended", `a-${MARKER}`, "--ended", `c-${MARKER}`);
    expect(status).toBe(0);
    expect(out + err).not.toContain(MARKER);
    expect(out + err).not.toContain(root);
    expect(out + err).not.toContain("claude-");
    expect(out.indexOf("session-1")).toBeGreaterThan(-1);
    expect(out.indexOf("session-2")).toBeGreaterThan(out.indexOf("session-1"));
    expect(out).toMatch(/session-1\D+310/);
    expect(out).toContain("clear at next boundary");
  });

  it("the default table does show the folder name (what --anonymise is for)", async () => {
    expect((await runOn(projects({ [`a-${MARKER}`]: marked() }), NOW)).out).toContain(`| a-${MARKER} |`);
  });

  it("--anonymise hides the path of an unreadable transcript or folder too", async () => {
    const root = projects({ [`a-${MARKER}`]: marked() });
    chmodSync(join(root, `a-${MARKER}`, "session.jsonl"), 0o000);
    expect(await runOn(root, NOW, "--anonymise")).toEqual({ status: 2, out: "", err: "warmline: cannot read a transcript or folder, its path hidden by --anonymise (EACCES)\n" });
    expect((await runOn(join(root, MARKER), NOW, "--anonymise")).err).toBe("warmline: cannot read a transcript or folder, its path hidden by --anonymise (ENOENT)\n");
  });
});

describe("read-only and local", () => {
  it("leaves the projects folder as it was", async () => {
    const root = projects({ alpha: marked(), beta: [] });
    mkdirSync(join(root, "alpha", "deep"));
    writeFileSync(join(root, "alpha", "deep", "other.jsonl"), "x");
    const picture = (): unknown => files(root).map((path) => [path, readFileSync(path, "utf8"), statSync(path).mtimeMs]);
    const before = picture();
    await runOn(root, NOW);
    await runOn(root, NOW, "--json");
    expect(picture()).toEqual(before);
  });

  it("imports only what reads: no module of src reaches the network, writes a file or starts a process", () => {
    const sources = files(join(REPO, "src"));
    expect(sources.length).toBeGreaterThan(5);
    expect(sources.flatMap((path) => violations(readFileSync(path, "utf8")).map((what) => `${path}: ${what}`))).toEqual([]);
  });

  it.each([
    'import { request } from "node:http";',
    'import https from "node:https";',
    'import "node:net";',
    'export { connect } from "node:tls";',
    'import { createSocket } from "dgram";',
    'import { fetch } from "undici";',
    'import { execFile } from "node:child_process";',
    'import { writeFile } from "node:fs/promises";',
    'import { createReadStream as read, appendFileSync } from "node:fs";',
    'import { rmSync as stat } from "node:fs";',
    'import * as fs from "node:fs";',
    'import fs from "node:fs";',
    'export * from "node:fs";',
    'const fs = await import("node:fs");',
    'const fs = require("node:fs");',
    'const fs = process.getBuiltinModule("fs");',
    'await fetch("https://example.org");',
    'new WebSocket("wss://example.org");',
    'globalThis["fet" + "ch"]("https://example.org");',
    'createReadStream(path, { flags: "w" });',
  ])("the scan catches a planted %s", (planted) => {
    expect(violations(planted)).not.toEqual([]);
  });

  it("the scan lets the reading imports pass", () => {
    expect(violations('import { createReadStream } from "node:fs";\nimport { readdir, stat } from "node:fs/promises";\nimport { join } from "node:path";\nimport type { Call } from "./segment.ts";')).toEqual([]);
  });
});

describe("the tree", () => {
  // Written in two parts, so that this file does not hold what it looks for.
  const HOME = new RegExp(["/Users", "/home"].map((root) => `${root}/\\w`).join("|") + "|-User" + "s-");
  const SKIP = [".git", "node_modules", "coverage", "dist", "reports", ".stryker-tmp"];

  it("holds no home path, no session folder name and no transcript", () => {
    const tree = files(REPO, SKIP);
    expect(tree.length).toBeGreaterThan(10);
    expect(tree.filter((path) => HOME.test(readFileSync(path, "utf8")))).toEqual([]);
    expect(tree.filter((path) => path.endsWith(".jsonl"))).toEqual([]);
  });

  it("the check catches a planted home path and session folder name", () => {
    expect(HOME.test("/User" + "s/someone/project")).toBe(true);
    expect(HOME.test("/hom" + "e/someone")).toBe(true);
    expect(HOME.test("-User" + "s-someone-project")).toBe(true);
    expect(HOME.test("~/.claude/projects")).toBe(false);
  });

  it("ignores transcripts, builds and reports", () => {
    const ignored = readFileSync(join(REPO, ".gitignore"), "utf8").split("\n");
    expect(ignored).toEqual(expect.arrayContaining(["*.jsonl", ".claude/", ...SKIP.slice(1).map((name) => `${name}/`)]));
  });
});
