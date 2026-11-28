"use client";

/**
 * Plays natural pronunciation audio from GET /api/tts: Microsoft Edge neural voices generated on the
 * speech service (Kokoro when Edge fails), cached in Supabase Storage so repeats play from the CDN.
 * If that route fails, short text (a word, a phrase or one sentence) streams from Google Translate's
 * speech endpoint, and the browser's speechSynthesis is the last resort.
 * `playTts` fires and forgets; `playTtsTrack` returns a handle so callers (e.g. TutorNarration)
 * can await the outcome, pause, resume and stop.
 *
 * Speed is applied exactly once: the server synthesizes at `speed` so its audio plays at rate 1,
 * Google audio plays at `speed` via playbackRate, and the speechSynthesis fallback sets `utterance.rate`.
 */

import { sha256Hex } from "./sha256-hex";
import { ttsCacheKey, ttsHashPreimage } from "./tts-cache-key";

export type TtsAccent = "en-US" | "en-GB";
export type TtsSpeed = 0.75 | 0.9 | 1;

/** How a track finished: natural end, explicit stop, or media failure. */
export type TtsOutcome = "ended" | "stopped" | "failed";

const VOICE_BY_ACCENT: Record<TtsAccent, string> = { "en-US": "af_heart", "en-GB": "bf_emma" };
const prefetched = new Set<string>();
// Google's endpoint takes at most 200 characters, so it only backs up words and single sentences.
const GOOGLE_MAX_CHARS = 200;

/** A word, a phrase or a single sentence: short enough for the Google fallback voice. */
export function isShortTtsText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= GOOGLE_MAX_CHARS && !/[.!?]\s+\S/.test(trimmed);
}

/**
 * Google Translate's public speech endpoint (unofficial, no key). `en-GB` gives the British voice;
 * speed is applied on the client with playbackRate, which keeps the pitch.
 */
export function googleTtsUrl(text: string, accent: TtsAccent = "en-US"): string {
  const params = new URLSearchParams({ ie: "UTF-8", client: "tw-ob", tl: accent === "en-GB" ? "en-GB" : "en", q: text.trim() });
  return `https://translate.google.com/translate_tts?${params}`;
}
let current: TtsPlayback | null = null;

// Must match CACHE_PREFIX in GET /api/tts: the folder holding the primary engine's cached audio.
const TTS_CACHE_PREFIX = "v3";

/**
 * Public Storage URL where /api/tts caches this text's audio. Playing it directly skips the route
 * (auth and lookup, about 1 s) for audio that already exists; a missing file fails fast (404).
 */
export function cachedTtsUrl(text: string, accent: TtsAccent = "en-US", speed = 1): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return null;
  const voice = VOICE_BY_ACCENT[accent];
  // Same normalisation as the route, so the hash names the same file.
  const normalised = text.trim().replace(/\s+/g, " ");
  const hash = sha256Hex(ttsHashPreimage(voice, normalised, speed));
  return `${base.replace(/\/$/, "")}/storage/v1/object/public/tts/${TTS_CACHE_PREFIX}/${voice}/${hash}.mp3`;
}

/**
 * Direct audio URL: the route answers with a redirect to the cached file or the fresh MP3,
 * so an <audio> element starts streaming without an extra JSON round trip.
 */
export function ttsUrl(text: string, accent: TtsAccent = "en-US", speed = 1): string {
  const params = new URLSearchParams({ text: text.trim(), voice: VOICE_BY_ACCENT[accent], speed: String(speed) });
  return `/api/tts?${params}`;
}

/**
 * Warms the server cache and the browser HTTP cache for a line that will be played soon
 * (e.g. the tutor's next sentence), so its playback starts instantly.
 */
export function prefetchTts(text: string, options: { accent?: TtsAccent; speed?: number } = {}) {
  const trimmed = text.trim();
  if (!trimmed) return;
  const key = ttsCacheKey(VOICE_BY_ACCENT[options.accent ?? "en-US"], trimmed, options.speed ?? 1);
  if (prefetched.has(key)) return;
  prefetched.add(key);
  void fetch(ttsUrl(trimmed, options.accent, options.speed), { credentials: "same-origin" })
    .then((response) => { if (!response.ok) prefetched.delete(key); return response.arrayBuffer(); })
    .catch(() => prefetched.delete(key));
}

export type TtsState = "loading" | "playing" | "paused" | "idle";

export interface TtsPlayback {
  /** Resolves with the outcome when the utterance ends, is stopped, or fails. */
  done: Promise<TtsOutcome>;
  pause(): void;
  resume(): void;
  stop(): void;
}

function speakWithBrowser(text: string, accent: TtsAccent, speed: number): TtsPlayback {
  if (!("speechSynthesis" in window)) {
    return { done: Promise.resolve<TtsOutcome>("failed"), pause() {}, resume() {}, stop() {} };
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = accent;
  utterance.rate = speed;
  let settle!: (outcome: TtsOutcome) => void;
  const done = new Promise<TtsOutcome>((resolve) => { settle = resolve; });
  utterance.onend = () => settle("ended");
  utterance.onerror = () => settle("failed");
  window.speechSynthesis.speak(utterance);
  return {
    done,
    pause() { window.speechSynthesis.pause(); },
    resume() { window.speechSynthesis.resume(); },
    stop() { window.speechSynthesis.cancel(); settle("stopped"); },
  };
}

function audioPlayback(audio: HTMLAudioElement): TtsPlayback {
  let settle!: (outcome: TtsOutcome) => void;
  const done = new Promise<TtsOutcome>((resolve) => { settle = resolve; });
  let outcome: TtsOutcome | null = null;
  const finish = (value: TtsOutcome) => {
    if (outcome === null) {
      outcome = value;
      settle(value);
    }
  };
  audio.addEventListener("ended", () => finish("ended"), { once: true });
  audio.addEventListener("error", () => finish("failed"), { once: true });
  return {
    done,
    pause() { audio.pause(); },
    resume() { void audio.play().catch(() => finish("failed")); },
    stop() {
      audio.pause();
      audio.removeAttribute("src");
      finish("stopped");
    },
  };
}

/**
 * Starts playback and returns a handle. Replaces any in-flight playback.
 * `onState` reports loading/playing/idle transitions for UI animation; "idle" fires only
 * for the most recent track so stale completions cannot reset the mascot.
 */
export function playTtsTrack(
  text: string,
  options: { accent?: TtsAccent; speed?: number; onState?: (state: TtsState) => void } = {},
): TtsPlayback {
  const accent = options.accent ?? "en-US";
  const speed = options.speed ?? 1;
  const trimmed = text.trim();
  const emit = options.onState;
  current?.stop();

  if (!trimmed) {
    emit?.("idle");
    return { done: Promise.resolve<TtsOutcome>("ended"), pause() {}, resume() {}, stop() {} };
  }

  emit?.("loading");
  let inner: TtsPlayback | null = null;
  let stopped = false;
  let settled = false;

  let settleDone!: (outcome: TtsOutcome) => void;
  const done = new Promise<TtsOutcome>((resolve) => { settleDone = resolve; });

  const settle = (outcome: TtsOutcome) => {
    if (settled) return;
    settled = true;
    if (current === playback) current = null;
    emit?.("idle");
    settleDone(outcome);
  };

  const playback: TtsPlayback = {
    done,
    pause() { inner?.pause(); },
    resume() { inner?.resume(); },
    stop() {
      if (settled) return;
      stopped = true;
      inner?.stop();
      // If the URL fetch is still pending, settle when it resolves; otherwise inner.done
      // already settles via the handler below.
      if (!inner) settle("stopped");
    },
  };

  // Sources in order: cached audio straight from the CDN, the app's /api/tts (generates with
  // Edge), Google for short text, then the browser voice. Built synchronously so the first
  // play() still runs inside the tap that started it.
  const cached = cachedTtsUrl(trimmed, accent, speed);
  const sources: { url: string; rate: number }[] = [
    ...(cached ? [{ url: cached, rate: 1 }] : []),
    { url: ttsUrl(trimmed, accent, speed), rate: 1 },
    ...(isShortTtsText(trimmed) ? [{ url: googleTtsUrl(trimmed, accent), rate: speed }] : []),
  ];

  void (async () => {
    for (const source of sources) {
      if (stopped || settled) { settle("stopped"); return; }
      const audio = new Audio(source.url);
      audio.playbackRate = source.rate;
      inner = audioPlayback(audio);
      try {
        await audio.play();
        emit?.("playing");
        const active = inner;
        void active.done.then((outcome) => settle(outcome));
        return;
      } catch {
        // Blocked, unreachable or undecodable: try the next source.
        inner.stop();
      }
    }
    if (stopped || settled) { settle("stopped"); return; }
    inner = speakWithBrowser(trimmed, accent, speed);
    emit?.("playing");
    const active = inner;
    void active.done.then((outcome) => settle(outcome));
  })();

  current = playback;
  return playback;
}

export async function playTts(text: string, options: { accent?: TtsAccent; speed?: number } = {}) {
  playTtsTrack(text, options);
}
