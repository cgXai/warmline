/** The source's own law, apart from the other tests: a mutation run rewrites src with helpers this scan refuses, so it leaves this file out. */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { files } from "./helpers.ts";
import { violations } from "./scan.ts";

describe("the source is read-only and local", () => {
  it("imports only what reads: no module of src reaches the network, writes a file or starts a process", () => {
    const sources = files(join(import.meta.dirname, "..", "src"));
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
    'await readFile(path, { flag: "w+" });',
  ])("the scan catches a planted %s", (planted) => {
    expect(violations(planted)).not.toEqual([]);
  });

  it("the scan lets the reading imports pass", () => {
    expect(violations('import { createReadStream } from "node:fs";\nimport { readFile, readdir, stat } from "node:fs/promises";\nimport { join } from "node:path";\nimport type { Call } from "./segment.ts";')).toEqual([]);
  });
});

describe("the tests leave nothing behind", () => {
  it("make their temporary folders in one place only, which removes them", () => {
    const makers = files(import.meta.dirname).filter((path) => /mkdt[e]mp/.test(readFileSync(path, "utf8")));
    expect(makers.map((path) => basename(path))).toEqual(["helpers.ts"]);
  });
});
