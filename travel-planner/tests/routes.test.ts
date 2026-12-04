import { describe, expect, it, vi } from "vitest";
import { chooseHubs, localMinutes, pairAtHub, pairReturn } from "@/lib/flights/routes-core";
import { findRoutes, routeAsFlightOption } from "@/lib/flights/routes";
import type { FlightOption, FlightSearchInput } from "@/lib/flights/types";

vi.setSystemTime(new Date("2026-11-05T12:00:00Z"));

const opt = (id: string, dep: string, arr: string, price: number, layovers: string[] = []): FlightOption => ({
  id,
  segments: [{ from: { code: "AAA", name: "A", time: dep }, to: { code: "BBB", name: "B", time: arr }, durationMin: 120, airline: "X", extensions: [], overnight: false, oftenDelayed: false }],
  layovers: layovers.map((code) => ({ code, name: code, durationMin: 90, overnight: false })),
  totalDurationMin: 120,
  stops: layovers.length,
  priceTotal: price,
  pricePerPerson: price / 2,
  airlines: ["X"],
  isBudgetCarrier: false,
  hasBudgetCarrier: false,
  flags: [],
  extensions: [],
  best: false,
});

describe("pairing two tickets at a hub (pure)", () => {
  it("requires 3+ hours between separate tickets and skips very long same-day waits", () => {
    const into = [opt("a", "2026-12-10 06:00", "2026-12-10 09:00", 100), opt("b", "2026-12-10 10:00", "2026-12-10 13:00", 80)];
    const out = [opt("x", "2026-12-10 14:30", "2026-12-11 08:00", 600), opt("y", "2026-12-10 21:00", "2026-12-11 14:00", 500)];
    const pairs = pairAtHub(into, out);
    // b→x is only 90 min (unsafe). a→y is 12 h (too long same-day). Kept: a→x (5.5 h), b→y (8 h).
    expect(pairs.map((p) => `${p.positioning.id}>${p.longHaul.id}`)).toEqual(["b>y", "a>x"]);
    expect(pairs[0].waitMin).toBe(480);
    expect(localMinutes("2026-12-10 09:00")! - localMinutes("2026-12-10 06:00")!).toBe(180);
  });

  it("allows flying in the day before only when asked", () => {
    const into = [opt("a", "2026-12-09 18:00", "2026-12-09 21:00", 90)];
    const out = [opt("x", "2026-12-10 10:00", "2026-12-10 23:00", 600)];
    expect(pairAtHub(into, out)).toHaveLength(0);
    expect(pairAtHub(into, out, { allowOvernight: true })[0]).toMatchObject({ overnight: true, waitMin: 780 });
  });

  it("pairs the return the other way round (long haul in, then home)", () => {
    const lhIn = [opt("lh", "2026-12-17 11:00", "2026-12-17 14:00", 660)];
    const home = [opt("h1", "2026-12-17 15:00", "2026-12-17 18:00", 250), opt("h2", "2026-12-17 18:30", "2026-12-17 21:40", 260)];
    const r = pairReturn(lhIn, home)[0];
    expect(r.longHaul.id).toBe("lh");
    expect(r.positioning.id).toBe("h2");
  });

  it("picks hubs from the regular itineraries' layovers, then gateways; never the origin or destination", () => {
    const base = [opt("1", "", "", 900, ["EWR"]), opt("2", "", "", 800, ["EWR", "LHR"]), opt("3", "", "", 700, ["YYZ"]), opt("4", "", "", 600, ["BWI"])];
    expect(chooseHubs(base, ["BWI", "DCA"], [], 3).map((h) => h.code)).toEqual(["EWR", "YYZ", "LHR"]);
    expect(chooseHubs(base, ["BWI"], ["iah"], 2).map((h) => [h.code, h.reason])).toEqual([
      ["IAH", "yours"],
      ["EWR", "layover"],
    ]);
    expect(chooseHubs([], ["JFK"], [], 2).map((h) => h.code)).toEqual(["LAX", "IAH"]);
  });
});

describe("finding 2-ticket routes (fixtures)", () => {
  const input: FlightSearchInput = {
    tripType: "round_trip",
    origin: "IAH",
    destination: "Lisbon",
    departDate: "2026-11-12",
    returnDate: "2026-11-17",
    travelers: { adults: 2, children: 0, infantsInSeat: 0, infantsOnLap: 0 },
    cabin: "economy",
    nearbyOrigin: true,
  };

  it("beats the regular fare via Newark, checks the return, and flags the risks", async () => {
    const r = await findRoutes(input);
    expect(r.baseline.option?.priceTotal).toBe(998);
    expect(r.hubsTried[0]).toMatchObject({ code: "EWR", reason: "layover", found: true });
    const best = r.routes[0];
    expect(best.hub).toBe("EWR");
    expect(best.outbound.positioning.airlines).toEqual(["Spirit"]);
    expect(best.outbound.longHaul.airlines).toEqual(["TAP Air Portugal"]);
    expect(best.returnChecked).toBe(true);
    expect(best.inbound?.positioning.segments[0].from.time).toBe("2026-11-17 18:30"); // the 15:00 is too tight after a 14:00 landing
    expect(best.totalUsd).toBe(920); // real return prices: 660 + 260
    expect(best.savingsUsd).toBe(78);
    expect(best.warnings.join(" ")).toMatch(/separate tickets/i);
    expect(best.warnings.join(" ")).toMatch(/carry-on/);
    expect(r.routes.some((x) => x.outbound.positioning.airlines[0] === "United" && x.outbound.longHaul.airlines[0] === "United")).toBe(true); // fastest option kept too
  });

  it("turns a route into a pickable flight option with a 2-tickets flag", async () => {
    const r = await findRoutes(input);
    const f = routeAsFlightOption(r.routes[0]);
    expect(f.segments.map((s) => `${s.from.code}-${s.to.code}`)).toEqual(["IAH-EWR", "EWR-LIS"]);
    expect(f.layovers[0]).toMatchObject({ code: "EWR" });
    expect(f.priceTotal).toBe(920);
    expect(f.flags[0].kind).toBe("self_transfer");
    expect(f.split?.hub).toBe("EWR");
  });
});

describe("2-ticket routes and flight swaps inside a trip (fixtures)", () => {
  it("adds routes as flight options; switching one version's flight leaves the others alone", async () => {
    const { buildDataset } = await import("@/lib/planner/dataset");
    const { generatePlan } = await import("@/lib/planner/generate");
    const { createTrip, editTrip } = await import("@/lib/planner/trips");
    const { addRoutesToTrip } = await import("@/lib/planner/routes-trip");
    const { DEFAULT_SETTINGS } = await import("@/lib/settings-shared");
    const input = {
      origin: "IAH",
      destinations: ["Lisbon"],
      dateMode: "fixed" as const,
      startDate: "2026-11-12",
      endDate: "2026-11-17",
      travelers: { adults: 2, children: 0, infantsInSeat: 0, infantsOnLap: 0 },
      childAges: [],
      rooms: 1,
      cabin: "economy" as const,
      budgetUsd: 6000,
      styles: ["cultural" as const],
      pace: "balanced" as const,
    };
    const ds = await buildDataset(input, "Lisbon", DEFAULT_SETTINGS.valueOfTimeUsdPerHour);
    const trip = await createTrip(input, ds, await generatePlan(input, ds, DEFAULT_SETTINGS));
    const before = trip.dataset.flights!.options.length;

    const t = await addRoutesToTrip(trip);
    const splits = t.dataset.flights!.options.filter((o) => o.split);
    expect(splits.length).toBeGreaterThan(0);
    expect(t.dataset.flights!.options.length).toBe(before + splits.length);
    expect(t.dataset.flights!.routeSearch?.hubsTried[0].code).toBe("EWR");

    // Splurge on one specific flight while staying Lean everywhere else.
    const lean = t.plan.versions.lean;
    const pick = splits[0];
    const t2 = await editTrip(t.id, { op: "set_flight", version: "lean", ref: pick.ref });
    expect(t2.plan.versions.lean.flightRef).toBe(pick.ref);
    expect(t2.plan.versions.lean.hotelRef).toBe(lean.hotelRef);
    expect(t2.plan.versions.balanced.flightRef).toBe(t.plan.versions.balanced.flightRef);
    const line = t2.plan.versions.lean.costs.lines.find((l) => l.key === "flights")!;
    expect(line.amount).toBe(pick.priceTotal);
    expect(line.note).toMatch(/2 separate tickets via EWR/);

    // Running it again doesn't drop the route a version is using.
    const t3 = await addRoutesToTrip(t2);
    expect(t3.dataset.flights!.options.some((o) => o.ref === pick.ref)).toBe(true);
  });
});
