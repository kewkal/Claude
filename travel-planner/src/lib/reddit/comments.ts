// Pure helpers for turning Reddit comments into sources. No I/O, so they're unit-tested.
import type { TipSource } from "@/lib/savings/types";

export interface RedditComment {
  id: string;
  body: string;
  score: number;
}

/** "https://www.reddit.com/r/travel/comments/1hrtq6e/is_a_week_enough/" -> "1hrtq6e" */
export function redditPostId(url: string): string | null {
  const m = /reddit\.com\/r\/[^/]+\/comments\/([a-z0-9]+)/i.exec(url);
  return m ? m[1] : null;
}

const clean = (s: string) =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Real comments only (not deleted, removed, bots, or one-liners), highest score first. */
export function topComments(comments: RedditComment[], max: number): RedditComment[] {
  return comments
    .map((c) => ({ ...c, body: clean(c.body) }))
    .filter((c) => c.id && c.body.length >= 25 && !/^\[(deleted|removed)\]$/i.test(c.body) && !/\bI am a bot\b/i.test(c.body) && c.score >= 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}

/** Each comment becomes its own source, numbered after the existing ones, linking straight to the comment. */
export function commentSources(threads: { s: TipSource; comments: RedditComment[] }[], startAfter: number): TipSource[] {
  const out: TipSource[] = [];
  for (const t of threads) {
    const base = t.s.url.replace(/[?#].*$/, "").replace(/\/?$/, "/");
    for (const c of t.comments) {
      out.push({
        id: `S${startAfter + out.length + 1}`,
        kind: "reddit",
        title: `Reddit comment · ${c.score} upvote${c.score === 1 ? "" : "s"}`,
        about: t.s.title,
        url: `${base}${c.id}/`,
        domain: t.s.domain,
        snippet: c.body.slice(0, 700),
        score: c.score,
      });
    }
  }
  return out;
}

/** One line per source for a prompt: id, site, title (and the thread a comment belongs to), then the text. */
export function sourceLines(sources: TipSource[]): string {
  return sources.map((s) => `${s.id} | ${s.domain} | ${s.title}${s.about ? ` (on the thread "${s.about}")` : ""}${s.date ? ` | ${s.date}` : ""}\n   ${s.snippet}`).join("\n");
}
