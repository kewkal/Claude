import "server-only";
import { withNearbyAirports } from "@/lib/airports";
import { badInput } from "@/lib/errors";
import { addDays } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { legMinutes, pairAtHub, pairReturn, routeWarnings, chooseHubs, type HubReason, type RouteSearchResult, type SplitLeg, type SplitRoute } from "./routes-core";
import { nextLegFlights, resolvePlace, searchFlights } from "./service";
import type { FlightFlag, FlightOption, FlightSearchInput, FlightSearchResult } from "./types";

export interface RouteOptions {
  /** Hub airport codes you want tried first (e.g. "IAH"). */
  hubs?: string[];
}

/** Hubs to try: 3 normally, 2 with Search Saver (each hub is 2 searches, +1 if you'd need to fly in the day before). */
async function hubLimit(): Promise<number> {
  return (await getSettings()).searchSaver ? 2 : 3;
}

/**
 * Compare the regular (single-ticket) itineraries with 2-ticket routes through hub airports:
 * your origin (and nearby airports) → hub on one ticket, hub → destination on another.
 */
export async function findRoutes(input: FlightSearchInput, opts: RouteOptions = {}): Promise<RouteSearchResult> {
  if (input.tripType === "multi_city") throw badInput("Hub routes work for round-trip and one-way searches.");
  const roundTrip = input.tripType === "round_trip";
  let searchesUsed = 0;
  const count = <T extends { cached: boolean }>(r: T) => {
    if (!r.cached) searchesUsed++;
    return r;
  };
  const notes: string[] = [];

  const [o, d] = await Promise.all([resolvePlace(input.origin), resolvePlace(input.destination)]);
  const originIds = input.nearbyOrigin !== false ? withNearbyAirports(o.id) : o.id;
  const baseline = count(await searchFlights({ ...input, origin: originIds, destination: d.id, nearbyOrigin: false }));
  const cheapest = baseline.options.filter((x) => x.priceTotal !== null).sort((a, b) => a.priceTotal! - b.priceTotal!)[0] ?? null;

  const exclude = [...originIds.split(","), ...d.id.split(",")];
  const hubs = chooseHubs(baseline.options, exclude, opts.hubs ?? [], await hubLimit());
  const tried: RouteSearchResult["hubsTried"] = [];
  const routes: SplitRoute[] = [];
  // Search inputs per route, so the return check can ask for the matching return flights.
  const ctxById = new Map<string, { pos: FlightSearchInput; lh: FlightSearchInput }>();

  for (const hub of hubs) {
    const posInput: FlightSearchInput = { ...input, origin: originIds, destination: hub.code, nearbyOrigin: false };
    const lhInput: FlightSearchInput = { ...input, origin: hub.code, destination: d.id, nearbyOrigin: false };
    let pos: FlightSearchResult;
    let lh: FlightSearchResult;
    try {
      [pos, lh] = await Promise.all([searchFlights(posInput), searchFlights(lhInput)]);
    } catch (e) {
      if ((e as { code?: string }).code?.startsWith("SERPAPI_QUOTA")) throw e;
      tried.push({ code: hub.code, reason: hub.reason, found: false });
      continue;
    }
    count(pos);
    count(lh);
    let pairs = pairAtHub(pos.options, lh.options);
    let posUsed = posInput;
    if (!pairs.length && pos.options.length && lh.options.length) {
      // No safe same-day connection: try flying into the hub the day before.
      const earlier: FlightSearchInput = { ...posInput, departDate: addDays(input.departDate, -1) };
      try {
        const posEarly = count(await searchFlights(earlier));
        pairs = pairAtHub(posEarly.options, lh.options, { allowOvernight: true });
        if (pairs.length) posUsed = earlier;
      } catch (e) {
        if ((e as { code?: string }).code?.startsWith("SERPAPI_QUOTA")) throw e;
      }
    }
    tried.push({ code: hub.code, reason: hub.reason, found: pairs.length > 0 });
    if (!pairs.length) continue;

    // Cheapest pair, plus the quickest one if it's different.
    const fastest = [...pairs].sort((a, b) => legMinutes(a) - legMinutes(b))[0];
    const picks = fastest === pairs[0] ? [pairs[0]] : [pairs[0], fastest];
    for (const p of picks) {
      const r = makeRoute(hub.code, hub.reason, p, null, false, roundTrip, cheapest, { positioning: pos.googleFlightsUrl, longHaul: lh.googleFlightsUrl });
      ctxById.set(r.id, { pos: posUsed, lh: lhInput });
      routes.push(r);
    }
  }

  routes.sort((a, b) => a.totalUsd - b.totalUsd || a.outboundMin - b.outboundMin);

  // Round trips: check the return connection for the best route (2 searches) and use the real return prices.
  const best = routes[0];
  if (best && roundTrip && best.outbound.positioning.departureToken && best.outbound.longHaul.departureToken) {
    const ctx = ctxById.get(best.id)!;
    try {
      const [lhBack, posBack] = await Promise.all([nextLegFlights(ctx.lh, best.outbound.longHaul.departureToken), nextLegFlights(ctx.pos, best.outbound.positioning.departureToken)]);
      count(lhBack);
      count(posBack);
      const back = pairReturn(lhBack.options, posBack.options)[0] ?? null;
      routes[0] = makeRoute(best.hub, best.hubReason, best.outbound, back, true, roundTrip, cheapest, best.links);
      if (!back) notes.push(`No return connection with 3+ hours in ${best.hub} was found on your return date.`);
    } catch (e) {
      if ((e as { code?: string }).code?.startsWith("SERPAPI_QUOTA")) throw e;
      notes.push("Couldn't check the return connection.");
    }
  }

  if (!routes.length) notes.push("No 2-ticket route with a safe connection was found. The regular itineraries are your best bet.");
  else if (cheapest && routes[0].totalUsd >= cheapest.priceTotal!) notes.push("The regular single-ticket itineraries are already cheaper than any 2-ticket route.");

  return {
    baseline: { option: cheapest, googleFlightsUrl: baseline.googleFlightsUrl },
    routes: routes.slice(0, 5),
    hubsTried: tried,
    searchesUsed,
    notes,
    fetchedAt: new Date().toISOString(),
  };
}

function makeRoute(
  hub: string,
  reason: HubReason,
  outbound: SplitLeg,
  inbound: SplitLeg | null,
  returnChecked: boolean,
  roundTrip: boolean,
  cheapest: FlightOption | null,
  links: SplitRoute["links"],
): SplitRoute {
  // Round-trip prices on the outbound list already include a return; once the return is chosen, its list price is the real total.
  const totalUsd = inbound ? inbound.positioning.priceTotal! + inbound.longHaul.priceTotal! : outbound.positioning.priceTotal! + outbound.longHaul.priceTotal!;
  const paying = Math.max(1, Math.round(outbound.positioning.priceTotal! / (outbound.positioning.pricePerPerson ?? outbound.positioning.priceTotal!)));
  const id = `${hub}:${outbound.positioning.id}>${outbound.longHaul.id}`;
  const base = { hub, outbound, inbound, returnChecked };
  return {
    id,
    hub,
    hubReason: reason,
    outbound,
    inbound,
    returnChecked,
    totalUsd,
    perPersonUsd: Math.round(totalUsd / paying),
    outboundMin: legMinutes(outbound),
    savingsUsd: cheapest?.priceTotal != null ? cheapest.priceTotal - totalUsd : null,
    warnings: routeWarnings(base, roundTrip),
    links,
  };
}

const SELF_TRANSFER: FlightFlag = {
  kind: "self_transfer",
  label: "2 tickets",
  detail: "Separate tickets: re-check bags at the hub; a missed connection isn't covered",
  severity: "danger",
};

/** A 2-ticket route as one flight option, so it can be picked for a trip version like any other flight. */
export function routeAsFlightOption(r: SplitRoute): FlightOption {
  const a = r.outbound.positioning;
  const b = r.outbound.longHaul;
  return {
    id: `split:${r.id}`,
    segments: [...a.segments, ...b.segments],
    layovers: [...a.layovers, { code: r.hub, name: `${r.hub} (change tickets)`, durationMin: r.outbound.waitMin, overnight: r.outbound.overnight }, ...b.layovers],
    totalDurationMin: r.outboundMin,
    stops: a.segments.length + b.segments.length - 1,
    priceTotal: r.totalUsd,
    pricePerPerson: r.perPersonUsd,
    airlines: [...new Set([...a.airlines, ...b.airlines])],
    isBudgetCarrier: a.isBudgetCarrier && b.isBudgetCarrier,
    hasBudgetCarrier: a.hasBudgetCarrier || b.hasBudgetCarrier,
    flags: [SELF_TRANSFER, ...a.flags, ...b.flags].filter((f, i, all) => all.findIndex((x) => x.kind === f.kind) === i),
    extensions: [],
    best: false,
    split: { hub: r.hub, returnChecked: r.returnChecked, warnings: r.warnings, links: r.links, savingsUsd: r.savingsUsd },
  };
}
