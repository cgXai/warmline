import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLOOR } from "../src/model.ts";

/** A file of the package, as text. */
function text(name: string): string {
  return readFileSync(join(import.meta.dirname, "..", name), "utf8");
}

/** A string of that form. */
function matching(form: RegExp): unknown {
  return expect.stringMatching(form);
}

/** The package's manifest. */
const manifest: unknown = JSON.parse(text("package.json"));

describe("the package", () => {
  it.each(["dependencies", "optionalDependencies", "peerDependencies", "bundleDependencies"])("has no runtime dependency: no %s", (field) => {
    expect(manifest).not.toHaveProperty(field);
  });

  it("runs no script when it is installed", () => {
    for (const script of ["preinstall", "install", "postinstall", "prepare"]) expect(manifest).not.toHaveProperty(["scripts", script]);
  });

  it("is under both licences, their texts shipped", () => {
    expect(manifest).toMatchObject({ license: "MIT OR Apache-2.0", files: ["dist/", "README.md", "LICENSE*"] });
    expect(text("LICENSE-MIT")).toContain("Copyright (c) 2026 Clément Gérard");
    expect(text("LICENSE-APACHE")).toContain("Version 2.0, January 2004");
  });

  it("has a README that gives its version and the default floor", () => {
    expect(manifest).toMatchObject({ version: matching(/^\d+\.\d+\.\d+-alpha\.\d+$/) });
    expect(text("README.md")).toContain(`alpha (${/"version": "([^"]+)"/.exec(text("package.json"))?.[1] ?? "none"})`);
    expect(text("README.md")).toContain(`(default ${FLOOR.toLocaleString("en-US")})`);
  });
});
