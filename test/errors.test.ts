import { describe, expect, it } from "vitest";
import { codeOf, messageOf } from "../src/errors.ts";

describe("a caught error", () => {
  it("gives its message, or itself as text", () => {
    expect(messageOf(new Error("broken"))).toBe("broken");
    expect(messageOf("broken")).toBe("broken");
  });

  it("gives a system error's code, and nothing of any other, which could hold a path", () => {
    expect(codeOf(Object.assign(new Error("ENOENT: /secret"), { code: "ENOENT" }))).toBe("ENOENT");
    expect(codeOf(new Error("/secret"))).toBe("unknown error");
    expect(codeOf({ code: "/secret" })).toBe("unknown error");
  });
});
