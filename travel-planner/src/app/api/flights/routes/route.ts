import { readJson, withApi } from "@/lib/api";
import { findRoutes } from "@/lib/flights/routes";
import type { FlightSearchInput } from "@/lib/flights/types";

export const maxDuration = 120;

// Regular itineraries vs 2-ticket routes through hub airports.
export const POST = withApi(async (req) => {
  const { input, hubs } = await readJson<{ input: FlightSearchInput; hubs?: string[] }>(req);
  return findRoutes(input, { hubs: (hubs ?? []).slice(0, 3) });
});
