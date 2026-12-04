// "Smarter routes": a flight to a hub on one ticket + a separate ticket onward from that hub.
// Pure functions (no I/O) so every rule is unit-tested.
import type { FlightOption } from "./types";

/** Separate tickets: you collect bags and re-check them, so give connections real slack. */
export const MIN_CONNECT_MIN = 180;
/** Waits longer than this on the same day aren't offered; flying in the day before is. */
export const MAX_SAME_DAY_WAIT_MIN = 10 * 60;

export type HubReason = "layover" | "gateway" | "yours";

export interface SplitLeg {
  /** The flight to (or from) the hub. */
  positioning: FlightOption;
  /** The flight between the hub and the destination. */
  longHaul: FlightOption;
  /** Minutes on the ground at the hub between the two tickets. */
  waitMin: number;
  /** true when the two flights are on different days (you sleep at the hub). */
  overnight: boolean;
}

export interface SplitRoute {
  id: string;
  hub: string;
  hubReason: HubReason;
  outbound: SplitLeg;
  /** Round trips: the return pair, once checked (costs 2 searches, done for the best route). */
  inbound: SplitLeg | null;
  returnChecked: boolean;
  /** Both tickets, all travelers. */
  totalUsd: number;
  perPersonUsd: number;
  /** Door-to-door outbound time, including the wait at the hub. */
  outboundMin: number;
  /** vs the cheapest regular (single-ticket) itinerary; positive = cheaper. */
  savingsUsd: number | null;
  warnings: string[];
  links: { positioning: string | null; longHaul: string | null };
}

export interface RouteSearchResult {
  baseline: { option: FlightOption | null; googleFlightsUrl: string | null };
  routes: SplitRoute[];
  hubsTried: { code: string; reason: HubReason; found: boolean }[];
  searchesUsed: number;
  notes: string[];
  fetchedAt: string;
}

/** "2026-12-10 08:15" -> minutes since epoch, treating the string as local time at that airport. */
export function localMinutes(t: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(t);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
}

const arrives = (o: FlightOption) => o.segments[o.segments.length - 1].to.time;
const departs = (o: FlightOption) => o.segments[0].from.time;

/**
 * Pair a flight INTO the hub with a flight OUT of the hub (same airport, both times local to it).
 * Keeps pairs with at least MIN_CONNECT_MIN on the ground; same-day waits up to MAX_SAME_DAY_WAIT_MIN,
 * or an overnight when allowOvernight. Cheapest first, then shortest.
 */
export function pairAtHub(into: FlightOption[], outOf: FlightOption[], opts: { allowOvernight?: boolean } = {}): SplitLeg[] {
  const out: SplitLeg[] = [];
  for (const a of into) {
    if (a.priceTotal === null) continue;
    const arr = localMinutes(arrives(a));
    if (arr === null) continue;
    for (const b of outOf) {
      if (b.priceTotal === null) continue;
      const dep = localMinutes(departs(b));
      if (dep === null) continue;
      const wait = dep - arr;
      if (wait < MIN_CONNECT_MIN) continue;
      const overnight = departs(b).slice(0, 10) > arrives(a).slice(0, 10);
      if (!overnight && wait > MAX_SAME_DAY_WAIT_MIN) continue;
      if (overnight && (!opts.allowOvernight || wait > 30 * 60)) continue;
      out.push({ positioning: a, longHaul: b, waitMin: wait, overnight });
    }
  }
  return out.sort((x, y) => x.positioning.priceTotal! + x.longHaul.priceTotal! - (y.positioning.priceTotal! + y.longHaul.priceTotal!) || x.waitMin - y.waitMin);
}

/** For the return trip the order flips: long-haul INTO the hub, then the positioning flight home. */
export function pairReturn(longHaulIn: FlightOption[], positioningHome: FlightOption[]): SplitLeg[] {
  return pairAtHub(longHaulIn, positioningHome, { allowOvernight: true }).map((p) => ({ positioning: p.longHaul, longHaul: p.positioning, waitMin: p.waitMin, overnight: p.overnight }));
}

/** Minutes from the first takeoff to the last landing, using each flight's own durations plus the wait. */
export function legMinutes(l: SplitLeg): number {
  return l.positioning.totalDurationMin + l.waitMin + l.longHaul.totalDurationMin;
}

export function routeWarnings(r: Pick<SplitRoute, "outbound" | "inbound" | "returnChecked" | "hub">, roundTrip: boolean): string[] {
  const w = ["Two separate tickets: if the first flight is late and you miss the second, the second airline doesn't have to rebook you."];
  const bags = [r.outbound.positioning, r.outbound.longHaul].some((o) => o.flags.some((f) => f.kind === "no_carry_on" || f.kind === "basic_economy"));
  w.push(`Collect your bags in ${r.hub} and check in again${bags ? "; one of the fares doesn't include a full carry-on, so add bag fees before comparing" : ""}.`);
  if (r.outbound.overnight) w.push(`Outbound: fly into ${r.hub} the day before and spend the night (hotel not included).`);
  else if (r.outbound.waitMin < 240) w.push(`Outbound connection is ${Math.round(r.outbound.waitMin / 6) / 10} hrs, the safe minimum for separate tickets.`);
  if (roundTrip && !r.returnChecked) w.push(`Return connection in ${r.hub} hasn't been checked yet.`);
  if (r.inbound?.overnight) w.push(`Return: plan a night in ${r.hub} before flying home (hotel not included).`);
  return w;
}

/**
 * Which hubs to try: airports the regular itineraries already connect through (most common first),
 * then any you typed, then big gateways as a fallback. Never the origin area or the destination.
 */
export function chooseHubs(baseline: FlightOption[], exclude: string[], extra: string[], max: number): { code: string; reason: HubReason }[] {
  const skip = new Set(exclude.map((c) => c.toUpperCase()));
  const picks: { code: string; reason: HubReason }[] = [];
  const add = (code: string, reason: HubReason) => {
    const c = code.toUpperCase();
    if (!/^[A-Z]{3}$/.test(c) || skip.has(c) || picks.some((p) => p.code === c)) return;
    picks.push({ code: c, reason });
  };
  for (const c of extra) add(c, "yours");
  const counts = new Map<string, { n: number; best: number }>();
  for (const o of baseline)
    for (const l of o.layovers) {
      const cur = counts.get(l.code) ?? { n: 0, best: Infinity };
      counts.set(l.code, { n: cur.n + 1, best: Math.min(cur.best, o.priceTotal ?? Infinity) });
    }
  [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].best - b[1].best).forEach(([c]) => add(c, "layover"));
  for (const c of ["JFK", "LAX", "IAH", "MIA", "ORD", "ATL", "SFO", "DFW"]) add(c, "gateway");
  return picks.slice(0, Math.max(max, picks.filter((p) => p.reason === "yours").length));
}
