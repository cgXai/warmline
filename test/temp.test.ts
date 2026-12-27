import { existsSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
import { projects } from "./helpers.ts";

it("a test's temporary folder is there during the test, and gone once it ends", () => {
  const made: string[] = [];
  // What is registered first runs last: after the folder's own removal.
  onTestFinished(() => {
    expect(made.filter((path) => existsSync(path))).toEqual([]);
  });
  made.push(projects({ alpha: ["synthetic"] }));
  expect(made.map((path) => existsSync(path))).toEqual([true]);
});
