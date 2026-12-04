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
  for (const m of t.matchAll(/(\d{1,2})\s*(?:full\s+)?(?:days?|nights?)/g)) out.add(+m[1]);
  for (const m of t.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)\s+(?:full\s+)?(?:days?|nights?)/g)) out.add(WORDS[m[1]]);
  if (/\b(?:a|one)\s+week\b/.test(t)) out.add(7);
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
  minDays: number;
  maxDays: number;
  why: string;
  sourceIds: string[];
}

/** Keep the recommendation only if both ends of the range are stated in a cited source. */
export function validateStay(raw: RawStay | null | undefined, sources: TipSource[], destination: string, fetchedAt: string): StayAdvice | null {
  if (!raw) return null;
  const byId = new Map(sources.map((s) => [s.id, s]));
  const cited = [...new Set(raw.sourceIds ?? [])].map((id) => byId.get(String(id).trim().toUpperCase())).filter((s): s is TipSource => !!s);
  const lo = Math.round(Math.min(raw.minDays, raw.maxDays));
  const hi = Math.round(Math.max(raw.minDays, raw.maxDays));
  if (!cited.length || !(lo >= 1) || hi > 30) return null;
  const backing = cited.filter((s) => {
    const nums = dayNumbers(`${s.title} ${s.snippet}`);
    return nums.includes(lo) || nums.includes(hi);
  });
  const stated = new Set(backing.flatMap((s) => dayNumbers(`${s.title} ${s.snippet}`)));
  if (!stated.has(lo) || !stated.has(hi)) return null;
  const domains = [...new Set(backing.map((s) => s.domain))];
  return { destination, minDays: lo, maxDays: hi, why: cleanNote(raw.why) ?? "", sourceIds: backing.map((s) => s.id), domains, crossChecked: domains.length >= 2, sources: backing, fetchedAt };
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
