import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./sha256-hex";

describe("sha256Hex", () => {
  it("matches node:crypto, including multi-block and non-ASCII input", () => {
    for (const text of ["", "abc", "af_heart\nbyline", "a".repeat(55), "a".repeat(64), "x".repeat(300), "café “quoted” 越"]) {
      expect(sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
    }
  });
});
