import "server-only";
import { getDb } from "@/lib/db";
import { badInput } from "@/lib/errors";
import { findRoutes, routeAsFlightOption } from "@/lib/flights/routes";
import { getSettings } from "@/lib/settings";
import { recomputeVersion } from "./generate";
import { VERSION_KEYS, type RefFlight, type TripPlan, type TripRecord } from "./types";

/**
 * Find 2-ticket routes via hub airports for this trip and add the best ones to its flight options,
 * so any version can switch to one. Earlier route options are replaced unless a version is using them.
 */
export async function addRoutesToTrip(trip: TripRecord, hubs: string[] = []): Promise<TripRecord> {
  const ds = trip.dataset;
  if (!ds.flights) throw badInput("This trip has no flight search to build routes from.");
  const result = await findRoutes(ds.flights.searchInput, { hubs });
  const inUse = new Set(VERSION_KEYS.map((k) => trip.plan.versions[k].flightRef));
  const kept = ds.flights.options.filter((o) => !o.split || inUse.has(o.ref));
  let n = Math.max(0, ...kept.map((o) => Number(o.ref.slice(1)) || 0));
  const seen = new Set(kept.filter((o) => o.split).map((o) => o.id));
  const added: RefFlight[] = result.routes
    .map(routeAsFlightOption)
    .filter((f) => !seen.has(f.id))
    .map((f) => ({ ...f, ref: `F${++n}` }));
  const flights = {
    ...ds.flights,
    options: [...kept, ...added],
    routeSearch: { hubsTried: result.hubsTried, notes: result.notes, searchesUsed: result.searchesUsed, fetchedAt: result.fetchedAt },
  };
  const dataset = { ...ds, flights };
  const settings = await getSettings();
  const versions = Object.fromEntries(VERSION_KEYS.map((k) => [k, recomputeVersion(trip.plan.versions[k], dataset, trip.inputs, settings)])) as TripPlan["versions"];
  return (await getDb().updateTrip(trip.id, { dataset, plan: { ...trip.plan, versions } })) as unknown as TripRecord;
}
