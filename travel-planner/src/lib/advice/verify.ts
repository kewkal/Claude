// Grounding rules for trip-length and where-to-stay advice. Pure, so they're unit-tested.
import { cleanNote } from "@/lib/planner/validate";
import { mentions } from "@/lib/prices/extract";
import type { TipSource } from "@/lib/savings/types";
import type { AreaPick, StayAdvice } from "./types";

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fourteen: 14 };

/** Every trip length a text states: "4-5 days", "three nights", "a week", "10 days". Nights count as days. */
export function dayNumbers(text: string): number[] {
  const t = text.toLowerCase();
  const out = new Set<number>();
  for (const m of t.matchAll(/(\d{1,2})\s*(?:-|–|—|to|or)\s*(\d{1,2})\s*(?:full\s+)?(?:days?|nights?)/g)) {
    out.add(+m[1]);
    out.add(+m[2]);
  }
  for (const m of t.matchAll(/(?<![\d.])(\d{1,2})\s*(?:full\s+)?(?:days?|nights?)/g)) out.add(+m[1]);
  for (const m of t.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)\s+(?:full\s+)?(?:days?|nights?)/g)) out.add(WORDS[m[1]]);
  if (/\b(?:a|one)\s+(?:whole\s+|full\s+)?week\b/.test(t)) out.add(7);
  for (const m of t.matchAll(/\b(\d|two|three|four)\s*(?:-|–|to|or)?\s*(\d|two|three|four)?\s*weeks\b/g)) {
    for (const w of [m[1], m[2]]) {
      if (!w) continue;
      const n = /\d/.test(w) ? +w : WORDS[w];
      if (n >= 1 && n <= 4) out.add(n * 7);
    }
  }
  if (/\b(?:a|one)\s+month\b/.test(t)) out.add(30);
  return [...out].filter((n) => n >= 1 && n <= 30).sort((a, b) => a - b);
}

export interface RawStay {
  /** false when the results don't say how long to stay. */
  found: boolean;
  minDays: number;
  maxDays: number;
  why: string;
  sourceIds: string[];
}

const text = (s: TipSource) => `${s.title} ${s.snippet}`;
const nearest = (n: number, pool: number[]) => pool.reduce((best, x) => (Math.abs(x - n) < Math.abs(best - n) ? x : best), pool[0]);

function build(lo: number, hi: number, why: string, pool: TipSource[], destination: string, fetchedAt: string, method: StayAdvice["method"]): StayAdvice {
  const backing = pool.filter((s) => {
    const nums = dayNumbers(text(s));
    return nums.includes(lo) || nums.includes(hi);
  });
  const domains = [...new Set(backing.map((s) => s.domain))];
  return { destination, minDays: lo, maxDays: hi, why, sourceIds: backing.map((s) => s.id), domains, crossChecked: domains.length >= 2, sources: backing, method, fetchedAt };
}

/**
 * Turn Claude's proposed range into one the sources actually state: each end snaps to the nearest
 * day count a cited source mentions (all sources if it cited none usable). Never returns a number
 * nobody wrote. null only when no source mentions a trip length at all.
 */
export function resolveStay(raw: RawStay | null | undefined, sources: TipSource[], destination: string, fetchedAt: string): StayAdvice | null {
  if (!raw || raw.found === false || !(raw.minDays >= 1) || !(raw.maxDays >= 1)) return null;
  const byId = new Map(sources.map((s) => [s.id, s]));
  const cited = [...new Set(raw.sourceIds ?? [])].map((id) => byId.get(String(id).trim().toUpperCase())).filter((s): s is TipSource => !!s);
  const withNumbers = (list: TipSource[]) => list.filter((s) => dayNumbers(text(s)).length > 0);
  const pool = withNumbers(cited).length ? withNumbers(cited) : withNumbers(sources);
  const stated = [...new Set(pool.flatMap((s) => dayNumbers(text(s))))];
  if (!stated.length) return null;
  const a = nearest(Math.min(raw.minDays, raw.maxDays), stated);
  const b = nearest(Math.max(raw.minDays, raw.maxDays), stated);
  return build(Math.min(a, b), Math.max(a, b), cleanNote(raw.why) ?? "", pool, destination, fetchedAt, "ai");
}

/**
 * No-AI fallback: the middle half of the trip lengths people mention. Post titles count first
 * ("14 days in Peru", "Is a week enough?") because they're about the whole trip; snippets often
 * talk about one stop. null when fewer than two sources mention a length.
 */
export function countStay(sources: TipSource[], destination: string, fetchedAt: string): StayAdvice | null {
  const fromTitles = sources.flatMap((s) => dayNumbers(s.title));
  const all = sources.flatMap((s) => dayNumbers(text(s)));
  const nums = (fromTitles.length >= 3 ? fromTitles : all).sort((x, y) => x - y);
  if (sources.filter((s) => dayNumbers(text(s)).length).length < 2 || nums.length < 2) return null;
  const at = (q: number) => nums[Math.min(nums.length - 1, Math.max(0, Math.round(q * (nums.length - 1))))];
  return build(at(0.25), at(0.75), "", sources, destination, fetchedAt, "counted");
}

export interface RawArea {
  name: string;
  why: string;
  sourceIds: string[];
}

/** Keep an area only if a cited source names it. */
export function validateAreas(raw: RawArea[] | null | undefined, sources: TipSource[], max = 4): AreaPick[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const out: AreaPick[] = [];
  const seen = new Set<string>();
  for (const a of raw ?? []) {
    const name = (a?.name ?? "").trim().slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    const backing = [...new Set(a.sourceIds ?? [])]
      .map((id) => byId.get(String(id).trim().toUpperCase()))
      .filter((s): s is TipSource => !!s && mentions(`${s.title} ${s.snippet}`, name));
    if (!backing.length) continue;
    seen.add(name.toLowerCase());
    const domains = [...new Set(backing.map((s) => s.domain))];
    out.push({ name, why: cleanNote(a.why) ?? "", sourceIds: backing.map((s) => s.id), domains, crossChecked: domains.length >= 2 });
  }
  return out.sort((a, b) => Number(b.crossChecked) - Number(a.crossChecked) || b.sourceIds.length - a.sourceIds.length).slice(0, max);
}
