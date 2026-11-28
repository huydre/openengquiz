import { describe, expect, it } from "vitest";
import { cachedTtsUrl, googleTtsUrl, isShortTtsText } from "./play-tts";

describe("isShortTtsText", () => {
  it("accepts words, phrases and one sentence", () => {
    expect(isShortTtsText("resilient")).toBe(true);
    expect(isShortTtsText("look forward to")).toBe(true);
    expect(isShortTtsText("The project deadline is next Friday.")).toBe(true);
    expect(isShortTtsText("Can I borrow your pen?")).toBe(true);
  });

  it("rejects empty, multi-sentence and over-long text", () => {
    expect(isShortTtsText("   ")).toBe(false);
    expect(isShortTtsText("I agree. It saves time.")).toBe(false);
    expect(isShortTtsText("a".repeat(201))).toBe(false);
  });
});

describe("googleTtsUrl", () => {
  it("uses the British voice for en-GB and encodes the text", () => {
    expect(googleTtsUrl("look forward to", "en-GB")).toContain("tl=en-GB");
    expect(googleTtsUrl("Can I go?")).toContain("tl=en&q=Can+I+go%3F");
  });
});

describe("cachedTtsUrl", () => {
  it("names the same Storage file the route caches", async () => {
    const { createHash } = await import("node:crypto");
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    const hash = createHash("sha256").update("af_heart\nlook forward to").digest("hex");
    expect(cachedTtsUrl("  look   forward to ")).toBe(`https://example.supabase.co/storage/v1/object/public/tts/v3/af_heart/${hash}.mp3`);
  });
});
