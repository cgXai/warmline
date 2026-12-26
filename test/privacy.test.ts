import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calls, compaction, files, line, markLine, projects, runOn, userLine } from "./helpers.ts";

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

  it.each([[[]], [["--json"]], [["--anonymise"]]])("nothing else a compaction mark holds is ever printed: %j", async (flags) => {
    const marks = Array.from({ length: 5 }, (_none, i) => compaction(NOW - (i + 2) * 3_600_000, { id: `${MARKER}-${String(i)}` }).with(1, markLine(NOW - (i + 2) * 3_600_000, { id: `${MARKER}-${String(i)}` }, MARKER))).flat();
    const { status, out, err } = await runOn(projects({ alpha: [...marks, ...marked()] }), NOW, ...flags);
    expect(status).toBe(0);
    expect(out + err).not.toContain(MARKER);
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
