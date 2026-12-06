import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import type { TipSource } from "@/lib/savings/types";
import { commentSources, redditPostId, topComments, type RedditComment } from "./comments";

// Arctic Shift (arctic-shift.photon-reddit.com): a free, public archive of Reddit posts and comments.
// Google (via SerpApi) finds the Reddit threads; this reads each thread's top comments, so advice
// comes from what travelers actually wrote instead of a two-line search snippet. No key, no quota.
//
// It's a community service with no uptime guarantee and its keyword search is unreliable on busy
// subreddits, so the app only uses the reliable call (comments of a known thread), keeps it to a few
// threads per feature, caches for 7 days, and treats any failure as "no extra comments".

const BASE = "https://arctic-shift.photon-reddit.com/api";
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function arcticEnabled(): boolean {
  return env.arcticShift;
}

/** Top-level comments of a Reddit post, best first. Never throws; [] when unavailable. */
export async function threadComments(postId: string, max = 5): Promise<RedditComment[]> {
  if (!arcticEnabled() || !/^[a-z0-9]{4,12}$/i.test(postId)) return [];
  const key = `arctic:comments:${postId.toLowerCase()}`;
  const db = getDb();
  const hit = await db.cacheGet(key);
  if (hit && Date.parse(hit.expires_at) > Date.now()) return topComments((hit.response as { comments: RedditComment[] }).comments, max);

  let raw: unknown[] = [];
  if (env.fixtureMode) {
    try {
      raw = (JSON.parse(await readFile(path.join(process.cwd(), "fixtures", "arctic", `${postId}.json`), "utf8")) as { data: unknown[] }).data;
    } catch {
      return [];
    }
  } else {
    try {
      const url = `${BASE}/comments/search?link_id=${encodeURIComponent(postId)}&parent_id=&limit=100&fields=id,body,score`;
      const res = await fetch(url, { headers: { "User-Agent": "roamio-trip-planner (personal use)" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      const body = (await res.json()) as { data?: unknown[] };
      raw = Array.isArray(body.data) ? body.data : [];
    } catch {
      return [];
    }
  }
  const comments = topComments(
    raw.map((c) => c as { id?: string; body?: string; score?: number }).map((c) => ({ id: String(c.id ?? ""), body: String(c.body ?? ""), score: typeof c.score === "number" ? c.score : 0 })),
    20,
  );
  // Best-effort cache; an empty thread is remembered too so it isn't re-fetched every time.
  await db.cachePut({ key, engine: "arctic_shift", params: { postId }, response: { comments }, fetched_at: new Date().toISOString(), expires_at: new Date(Date.now() + TTL_MS).toISOString() }).catch(() => undefined);
  return topComments(comments, max);
}

/**
 * Add the top comments of the Reddit threads among `sources` as extra sources (ids continue the
 * numbering). Reads at most `maxThreads` threads, two at a time. Returns the original list unchanged
 * if Arctic Shift is off or unreachable.
 */
export async function withRedditComments(sources: TipSource[], opts: { maxThreads?: number; perThread?: number } = {}): Promise<{ sources: TipSource[]; commentsRead: number }> {
  const { maxThreads = 4, perThread = 5 } = opts;
  const threads = sources.map((s) => ({ s, id: redditPostId(s.url) })).filter((t): t is { s: TipSource; id: string } => !!t.id).slice(0, maxThreads);
  if (!arcticEnabled() || !threads.length) return { sources, commentsRead: 0 };
  const fetched: { s: TipSource; comments: RedditComment[] }[] = [];
  for (let i = 0; i < threads.length; i += 2) {
    fetched.push(...(await Promise.all(threads.slice(i, i + 2).map(async (t) => ({ s: t.s, comments: await threadComments(t.id, perThread) })))));
  }
  const extra = commentSources(fetched, sources.length);
  return { sources: [...sources, ...extra], commentsRead: extra.length };
}
