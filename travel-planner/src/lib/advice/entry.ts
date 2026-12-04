// Entry rules from the U.S. State Department country page. Pure parsing, so it's unit-tested.
import type { EntryRules } from "./types";

const DOMESTIC = new Set(["united states", "usa", "us", "puerto rico", "u.s. virgin islands", "us virgin islands", "guam", "northern mariana islands", "american samoa"]);

/** Country of a trip, from the addresses of its fetched places ("…, Bali 80361, Indonesia" → Indonesia). */
export function detectCountry(addresses: (string | null | undefined)[]): { country: string | null; domestic: boolean } {
  const counts = new Map<string, number>();
  for (const a of addresses) {
    if (!a) continue;
    const parts = a.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const last = parts[parts.length - 1];
    // U.S. addresses usually end with "TX 77002" and leave the country off.
    const c = /^[A-Z]{2}\s+\d{5}(-\d{4})?$/.test(last) ? "United States" : last.replace(/\d+/g, "").trim();
    if (c.length < 2 || c.length > 40) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top) return { country: null, domestic: false };
  return { country: top[0], domestic: DOMESTIC.has(top[0].toLowerCase()) };
}

/** The State Department's page for a country. */
export function stateDeptUrl(country: string): string {
  const slug = country
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]+/g, "-")
    .replace(/^-|-$/g, "");
  return `https://travel.state.gov/en/international-travel/travel-advisories/${slug}.html`;
}

const clean = (s: string) =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\(opens in a new tab\)/gi, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Lines under a "#### Title" heading, up to the next heading. */
function section(md: string, title: RegExp): string[] {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => /^#{2,5}\s/.test(l) && title.test(l));
  if (start < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,5}\s/.test(l)) break;
    const t = clean(l.replace(/^\s*[-•]\s*/, ""));
    if (t && !/^review more details/i.test(t)) out.push(t);
  }
  return out.slice(0, 6);
}

/** Pull the advisory level, visa, passport and vaccination lines off the page. null if it isn't a country page. */
export function parseStateDept(markdown: string, country: string, url: string, fetchedAt: string): EntryRules | null {
  const level = /^#{2,4}\s*Level\s+([1-4])\s*[-–:]\s*(.+)$/m.exec(markdown);
  const visa = section(markdown, /tourist visa requirements/i);
  const passport = section(markdown, /valid passport requirements/i);
  const vaccinations = section(markdown, /^#{2,5}\s*vaccinations/i);
  if (!level && !visa.length && !passport.length) return null;
  return {
    country,
    url,
    advisoryLevel: level ? Number(level[1]) : null,
    advisoryText: level ? clean(level[2]) : null,
    visa,
    passport,
    vaccinations,
    fetchedAt,
  };
}
