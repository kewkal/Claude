import "server-only";
import { claudeJson } from "@/lib/claude";
import { getDb } from "@/lib/db";
import { badInput } from "@/lib/errors";
import type { TripRecord } from "@/lib/planner/types";
import { firecrawlConfigured, readPage } from "@/lib/prices/firecrawl";
import { withRedditComments } from "@/lib/reddit/arctic";
import { sourceLines } from "@/lib/reddit/comments";
import { buildSources, validateWebTips, type RawTip } from "@/lib/savings/verify";
import { serpSearch } from "@/lib/serpapi/client";
import { getSettings } from "@/lib/settings";
import { detectCountry, parseStateDept, stateDeptUrl } from "./entry";
import type { StayAdvice, TripBrief } from "./types";
import { countStay, resolveStay, validateAreas, type RawArea, type RawStay } from "./verify";

const TTL_30_DAYS = 30 * 24 * 60 * 60;
const g = (q: string) => ({ engine: "google", params: { q, hl: "en", gl: "us", num: "10" } });

const stayQuery = (d: string) => g(`site:reddit.com how many days in ${d} is enough`);
const transferQuery = (d: string) => g(`${d} airport to city best way cost taxi bus site:reddit.com OR site:tripadvisor.com`);
const areaQuery = (d: string) => g(`site:reddit.com where to stay in ${d} best area`);

// Flat on purpose: structured outputs want plain types, so "no answer" is a boolean, not a nullable object.
const STAY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["found", "minDays", "maxDays", "why", "sourceIds"],
  properties: {
    found: { type: "boolean", description: "false only if none of the results say how long to stay" },
    minDays: { type: "integer", description: "Low end of the trip length travelers recommend, in days (0 if not found). Convert weeks to days." },
    maxDays: { type: "integer", description: "High end, in days (0 if not found)." },
    why: { type: "string", description: "One sentence on what that length lets you do, from the snippets. No prices." },
    sourceIds: { type: "array", items: { type: "string" }, description: "Every source id that states a trip length you used." },
  },
};

const list = sourceLines;

async function search(q: ReturnType<typeof g>): Promise<{ data: Record<string, unknown>; cached: boolean } | null> {
  try {
    return await serpSearch<Record<string, unknown>>(q.engine, q.params, { ttlSeconds: TTL_30_DAYS });
  } catch (e) {
    if ((e as { code?: string }).code?.startsWith("SERPAPI_QUOTA")) throw e;
    return null;
  }
}

/**
 * How long travelers say to stay somewhere. 1 search (cached 30 days) + 1 small Claude call.
 * If Claude can't be used or gives nothing usable, falls back to counting the lengths the posts
 * mention, so a destination people talk about always gets an answer. Answers are cached 30 days;
 * "nothing found" is never cached.
 */
export async function stayAdvice(destination: string): Promise<{ advice: StayAdvice | null; cached: boolean; searchesUsed: number }> {
  const dest = destination.trim();
  if (dest.length < 2) throw badInput("Enter a destination first.");
  const key = `advice:stay:v2:${dest.toLowerCase()}`;
  const db = getDb();
  const hit = await db.cacheGet(key);
  const saved = hit && Date.parse(hit.expires_at) > Date.now() ? (hit.response as { advice?: StayAdvice | null }).advice : null;
  if (saved) return { advice: saved, cached: true, searchesUsed: 0 };

  const res = await search(stayQuery(dest));
  // Google finds the threads; Arctic Shift adds their top comments (free), which is where people give actual numbers.
  const { sources } = await withRedditComments(res ? buildSources([res.data], null, 10) : [], { maxThreads: 4, perThread: 5 });
  const fetchedAt = new Date().toISOString();
  let advice: StayAdvice | null = null;
  if (sources.length) {
    try {
      const { data } = await claudeJson<RawStay>({
        system: `You read search results about how long to spend in a destination. Use ONLY these results; no outside knowledge. Report the range most travelers recommend for a trip to ${dest} as the user typed it (a city, an island, or a whole country). Prefer numbers about the whole trip over numbers about one stop within it. Use day counts the results state (convert weeks to days). Set found to false only if no result gives any trip length.\n\nSOURCES\n${list(sources)}`,
        user: `How many days do travelers recommend for ${dest}?`,
        schema: STAY_SCHEMA,
        note: `stay-advice:${dest}`,
        maxTokens: 16000,
        fixture: () => ({ found: true, minDays: 4, maxDays: 5, why: "Enough for the main sights plus a day trip.", sourceIds: ["S1", "S2"] }),
      });
      advice = resolveStay(data, sources, dest, fetchedAt);
    } catch (e) {
      // Needing your OK to go over budget is yours to answer; anything else falls back to counting.
      if ((e as { code?: string }).code === "CLAUDE_BUDGET_CONFIRM") throw e;
      console.error("[advice] Claude couldn't answer the stay question; counting instead:", (e as Error).message);
    }
    advice ??= countStay(sources, dest, fetchedAt);
  }
  if (advice) {
    // Saving is best-effort: a cache problem must never hide the answer.
    await db
      .cachePut({ key, engine: "advice", params: { destination: dest }, response: { advice }, fetched_at: fetchedAt, expires_at: new Date(Date.now() + TTL_30_DAYS * 1000).toISOString() })
      .catch((e) => console.error("[advice] couldn't cache stay advice", e));
  }
  return { advice, cached: false, searchesUsed: res && !res.cached ? 1 : 0 };
}

const BRIEF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["transfers", "areas"],
  properties: {
    transfers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "string", description: "One way to get from the airport into town, in 1–2 sentences: what to take, where to find it, what to avoid. Include a price only if a cited snippet states it." },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    areas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "why", "sourceIds"],
        properties: {
          name: { type: "string", description: "Neighborhood or area name exactly as the sources write it." },
          why: { type: "string", description: "One sentence on who it suits, from the snippets. No prices." },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

/**
 * "Fill in the blanks" for a trip: how long to stay, airport → hotel options, where to stay, and
 * (international trips) entry rules from the State Department. Stored on the trip's dataset.
 */
export async function buildBrief(trip: TripRecord): Promise<TripRecord> {
  const ds = trip.dataset;
  const settings = await getSettings();
  const notes: string[] = [];
  let searchesUsed = 0;

  const [stay, transferRes, areaRes] = await Promise.all([stayAdvice(ds.destination), search(transferQuery(ds.destination)), settings.searchSaver ? Promise.resolve(null) : search(areaQuery(ds.destination))]);
  searchesUsed += stay.searchesUsed + [transferRes, areaRes].filter((r) => r && !r.cached).length;
  const { sources, commentsRead } = await withRedditComments(buildSources([transferRes?.data, areaRes?.data].filter(Boolean) as Record<string, unknown>[], null, 8), { maxThreads: 4, perThread: 4 });

  let transfers: TripBrief["transfers"] = [];
  let areas: TripBrief["areas"] = [];
  if (sources.length) {
    const { data } = await claudeJson<{ transfers: { text: string; sourceIds: string[] }[]; areas: RawArea[] }>({
      system: `You pull two things out of search results for travelers going to ${ds.destination}, using ONLY these results (no outside knowledge):
1. transfers: ways to get from the airport into town without overpaying (up to 4).
2. areas: neighborhoods or areas travelers recommend staying in (up to 4).
Cite every source id that supports each item. Leave a list empty if the results don't cover it.

SOURCES
${list(sources)}`,
      user: `Airport transfers and where to stay for ${ds.destination}.`,
      schema: BRIEF_SCHEMA,
      note: `trip-brief:${ds.destination}`,
      maxTokens: 16000,
      fixture: () => ({
        transfers: [
          { text: "Take the metro from the airport; travelers say it's about $2 and a taxi is about $20.", sourceIds: ["S1", "S2"] },
          { text: "A made-up shuttle that costs $5 and cites nothing real.", sourceIds: ["S9"] },
        ],
        areas: [
          { name: "Sample Old Quarter", why: "Walkable to most sights.", sourceIds: ["S3"] },
          { name: "Invented District", why: "Should be dropped.", sourceIds: ["S3"] },
        ],
      }),
    });
    transfers = validateWebTips(data.transfers.map((t): RawTip => ({ category: "getting_around", text: t.text, sourceIds: t.sourceIds })), sources, 4);
    areas = validateAreas(data.areas, sources);
  }

  // Entry rules: only for trips outside the U.S., from the official State Department page.
  const { country, domestic } = detectCountry(ds.places.map((p) => p.address));
  let entry: TripBrief["entry"] = null;
  let pagesRead = 0;
  if (country && !domestic) {
    const url = stateDeptUrl(country);
    if (!firecrawlConfigured()) notes.push("Add FIRECRAWL_API_KEY in Vercel to show visa and passport rules here.");
    else {
      const { page, reason } = await readPage(url);
      if (page) {
        if (!page.cached) pagesRead++;
        entry = parseStateDept(page.markdown, country, url, page.fetchedAt);
      }
      if (!entry) notes.push(`Couldn't read the State Department page for ${country}${reason ? ` (${reason})` : ""}.`);
    }
  } else if (!country) notes.push("Couldn't tell which country this trip is in, so entry rules weren't checked.");

  const brief: TripBrief = {
    stay: stay.advice,
    transfers,
    areas,
    entry,
    country,
    domestic,
    sources,
    notes,
    searchesUsed,
    pagesRead,
    commentsRead,
    fetchedAt: new Date().toISOString(),
  };
  return (await getDb().updateTrip(trip.id, { dataset: { ...ds, brief } })) as unknown as TripRecord;
}
