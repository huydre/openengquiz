import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { createAdminClient } from "../src/lib/supabase/admin";
import { ttsHashPreimage } from "../src/lib/speech/tts-cache-key";
import { systemCardSetIds } from "./system-card-sets";

/**
 * Pre-generates pronunciation audio (term and English example) for course and curated path cards,
 * so learners play it straight from the Storage CDN. Writes the same files GET /api/tts caches:
 * tts/v3/<voice>/<sha256>.mp3 at speed 1. Audio already in Storage is skipped, so reruns resume.
 * Only Edge audio is stored; a Kokoro fallback answer is skipped and retried on the next run.
 *
 *   bun scripts/seed-card-tts.ts --dry-run
 *   bun scripts/seed-card-tts.ts --voice af_heart --concurrency 3
 */
const CACHE_PREFIX = "v3";
const MAX_CHARS = 300;

async function main() {
  const { values } = parseArgs({
    options: { "dry-run": { type: "boolean" }, voice: { type: "string", default: "af_heart" }, concurrency: { type: "string", default: "3" } },
  });
  const voice = values.voice!;
  const supabase = createAdminClient();
  const serviceUrl = process.env.SPEECH_SERVICE_URL?.replace(/\/$/, "");
  const token = process.env.SPEECH_SERVICE_TOKEN;
  if (!supabase || !serviceUrl || !token) throw new Error("Configure Supabase and SPEECH_SERVICE_URL/TOKEN.");

  const setIds = await systemCardSetIds(supabase);
  const texts = new Set<string>();
  for (let from = 0; setIds.length; from += 1000) {
    const page = await supabase.from("cards").select("term, example_en").in("set_id", setIds).order("id").range(from, from + 999);
    if (page.error) throw new Error(page.error.message);
    for (const card of page.data) for (const raw of [card.term, card.example_en]) {
      // Same normalisation as the route, so the hash matches what the player requests.
      const text = raw?.trim().replace(/\s+/g, " ");
      if (text && text.length <= MAX_CHARS) texts.add(text);
    }
    if (page.data.length < 1000) break;
  }

  const storage = supabase.storage.from("tts");
  const pathFor = (text: string) => `${CACHE_PREFIX}/${voice}/${createHash("sha256").update(ttsHashPreimage(voice, text, 1)).digest("hex")}.mp3`;
  const queue = [...texts];
  console.log(`${setIds.length} sets, ${queue.length} distinct texts for voice ${voice}.`);
  if (values["dry-run"]) return;

  let done = 0, created = 0, skipped = 0, failed = 0;
  const worker = async () => {
    for (let text = queue.shift(); text !== undefined; text = queue.shift()) {
      const path = pathFor(text);
      try {
        if ((await storage.exists(path)).data) { skipped += 1; continue; }
        const response = await fetch(`${serviceUrl}/tts`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ text, voice, speed: 1 }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok || response.headers.get("x-tts-engine") !== "edge") throw new Error(`status ${response.status}, engine ${response.headers.get("x-tts-engine")}`);
        const { error } = await storage.upload(path, await response.arrayBuffer(), { contentType: "audio/mpeg", upsert: true });
        if (error) throw new Error(error.message);
        created += 1;
      } catch (error) {
        failed += 1;
        console.error(`Failed "${text.slice(0, 40)}":`, error instanceof Error ? error.message : error);
      } finally {
        done += 1;
        if (done % 200 === 0) console.log(`${done} processed: ${created} created, ${skipped} already cached, ${failed} failed`);
      }
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
  console.log(`Done: ${created} created, ${skipped} already cached, ${failed} failed (rerun to retry).`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
