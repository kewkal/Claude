import { describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import { placeAirports } from "@/lib/flights/service";
import { buildHotelParams } from "@/lib/hotels/service";
import { buildDataset, hotelInput, requireFlights } from "@/lib/planner/dataset";
import { cacheKey } from "@/lib/serpapi/cache-key";
import type { PlanInput } from "@/lib/planner/types";

vi.setSystemTime(new Date("2026-11-05T12:00:00Z"));
const base: PlanInput = {
  origin: "IAH",
  destinations: ["Lisbon"],
  dateMode: "fixed",
  startDate: "2026-11-12",
  endDate: "2026-11-17",
  travelers: { adults: 2, children: 0, infantsInSeat: 0, infantsOnLap: 0 },
  childAges: [],
  rooms: 1,
  cabin: "economy",
  budgetUsd: 6000,
  styles: ["cultural"],
  pace: "balanced",
};

describe("no flights, no plan", () => {
  it("finds the nearest airports for a typed place", async () => {
    expect(await placeAirports("Lisbon")).toEqual(["LIS"]);
    expect(await placeAirports("cdg, ory")).toEqual(["CDG", "ORY"]);
  });

  it("falls back to the nearest airport when the place itself has no flights", async () => {
    // Fixture: SEA → the Lisbon place id returns nothing; SEA → LIS returns flights.
    const r = await requireFlights({ ...base, origin: "SEA" }, "Lisbon", base.startDate, base.endDate);
    expect(r.result.options.length).toBeGreaterThan(0);
    expect(r.searchInput.destination).toBe("LIS");
    expect(r.note).toMatch(/nearest airport \(LIS\)/);
    const ds = await buildDataset({ ...base, origin: "SEA" }, "Lisbon", 30);
    expect(ds.flights!.searchInput.destination).toBe("LIS");
    expect(ds.errors[0]).toMatch(/nearest airport/);
  });

  it("stops before hotels and places when nothing flies there", async () => {
    // Fixture: PDX → Lisbon and PDX → LIS both return nothing.
    await expect(buildDataset({ ...base, origin: "PDX" }, "Lisbon", 30)).rejects.toMatchObject({ code: "NO_FLIGHTS", message: expect.stringMatching(/No flights were found from PDX or nearby airports to Lisbon \(also tried LIS\).*no plan was built/) });
    // The hotel search for that trip was never made (nothing cached for it)...
    const hotelKey = (origin: string) => cacheKey("google_hotels", buildHotelParams(hotelInput({ ...base, origin }, "Lisbon", base.startDate, base.endDate)));
    expect(await getDb().cacheGet(await hotelKey("PDX"))).toBeNull();
    // ...whereas a trip with flights does make it (control).
    await buildDataset(base, "Lisbon", 30);
    expect(await getDb().cacheGet(await hotelKey("IAH"))).not.toBeNull();
  });
});
