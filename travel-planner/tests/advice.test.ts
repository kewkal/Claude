import { beforeAll, describe, expect, it, vi } from "vitest";
import { computeHeadsUp, timeShiftHours } from "@/lib/advice/checks";
import { detectCountry, parseStateDept, stateDeptUrl } from "@/lib/advice/entry";
import { buildBrief, stayAdvice } from "@/lib/advice/service";
import { dayNumbers, validateAreas, validateStay } from "@/lib/advice/verify";
import { buildDataset } from "@/lib/planner/dataset";
import { generatePlan } from "@/lib/planner/generate";
import { createTrip } from "@/lib/planner/trips";
import type { Dataset, PlanInput } from "@/lib/planner/types";
import type { TipSource } from "@/lib/savings/types";
import { DEFAULT_SETTINGS } from "@/lib/settings-shared";

const S = DEFAULT_SETTINGS;
const input: PlanInput = {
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
  styles: ["cultural", "foodie"],
  pace: "balanced",
};
vi.setSystemTime(new Date("2026-11-05T12:00:00Z"));

const src = (id: string, domain: string, snippet: string): TipSource => ({ id, kind: "web", title: "t", url: `https://${domain}/${id}`, domain, snippet });

describe("trip-length advice (pure)", () => {
  it("reads day counts however people write them", () => {
    expect(dayNumbers("4-5 days is plenty, we did three nights")).toEqual([3, 4, 5]);
    expect(dayNumbers("a week felt long; 2 full days is rushed")).toEqual([2, 7]);
    expect(dayNumbers("costs $40 and 3 hours")).toEqual([]);
  });

  it("keeps a range only when cited sources state both ends", () => {
    const sources = [src("S1", "reddit.com", "4 days is the sweet spot"), src("S2", "tripadvisor.com", "we did 4-5 days"), src("S3", "reddit.com", "great food")];
    const ok = validateStay({ minDays: 4, maxDays: 5, why: "Covers the sights.", sourceIds: ["S1", "S2", "S3"] }, sources, "Lisbon", "now");
    expect(ok).toMatchObject({ minDays: 4, maxDays: 5, crossChecked: true, sourceIds: ["S1", "S2"] });
    expect(validateStay({ minDays: 4, maxDays: 7, why: "x", sourceIds: ["S1", "S2"] }, sources, "Lisbon", "now")).toBeNull(); // nobody said 7
    expect(validateStay({ minDays: 4, maxDays: 5, why: "x", sourceIds: ["S9"] }, sources, "Lisbon", "now")).toBeNull();
  });

  it("keeps an area only when a cited source names it", () => {
    const sources = [src("S1", "reddit.com", "Stay in Alfama, it's walkable")];
    expect(validateAreas([{ name: "Alfama", why: "Walkable.", sourceIds: ["S1"] }, { name: "Made Up", why: "x", sourceIds: ["S1"] }], sources).map((a) => a.name)).toEqual(["Alfama"]);
  });
});

describe("entry rules (pure)", () => {
  it("works out the country from addresses, and spots domestic trips", () => {
    expect(detectCountry(["Jl. Raya 1, Bali 80361, Indonesia", "Ubud, Indonesia", null])).toEqual({ country: "Indonesia", domestic: false });
    expect(detectCountry(["101 Main St, Houston, TX 77002", "5 Elm St, Austin, TX 78701"])).toEqual({ country: "United States", domestic: true });
    expect(detectCountry(["Calle 1, San Juan, 00901, Puerto Rico"]).domestic).toBe(true);
    expect(stateDeptUrl("South Korea")).toBe("https://travel.state.gov/en/international-travel/travel-advisories/south-korea.html");
  });

  it("reads the advisory level, visa and passport lines off the State Department page", () => {
    const md = "### Level 2 - Exercise increased caution\n\n#### Tourist visa requirements\n\n- A visa is required. Review the [Travel Guidance](https://x) section.\n\n#### Vaccinations\n\nNo vaccinations are required.\n\n#### Valid passport requirements\n\n- Must have 6 months validity beyond your arrival date.\n- 2 blank pages required for entry.\n\n#### Currency\n\n- x";
    expect(parseStateDept(md, "Indonesia", "u", "now")).toMatchObject({
      advisoryLevel: 2,
      advisoryText: "Exercise increased caution",
      visa: ["A visa is required. Review the Travel Guidance section."],
      passport: ["Must have 6 months validity beyond your arrival date.", "2 blank pages required for entry."],
      vaccinations: ["No vaccinations are required."],
    });
    expect(parseStateDept("# Page not found", "X", "u", "now")).toBeNull();
  });
});

describe("heads-up checks and the trip brief (fixtures)", () => {
  let ds: Dataset;
  beforeAll(async () => {
    ds = await buildDataset(input, "Lisbon", S.valueOfTimeUsdPerHour);
  });

  it("works out the time difference from the flight's own times", () => {
    expect(timeShiftHours("2026-11-12 07:00", "2026-11-13 07:35", 18 * 60 + 35)).toBe(6);
  });

  it("flags jet lag, early arrival, bag fees, currency, and a stop planned on a closed day", async () => {
    const trip = await createTrip(input, ds, await generatePlan(input, ds, S));
    const ids = computeHeadsUp(trip, "lean").map((h) => h.id);
    expect(ids).toEqual(expect.arrayContaining(["jet-lag", "early-arrival", "bags", "currency", "next-day"]));
    // Typed BWI but the flight leaves from IAH: the wrong-airport trap.
    expect(computeHeadsUp({ ...trip, inputs: { ...trip.inputs, origin: "BWI" } }, "lean").some((h) => h.id === "other-airport")).toBe(true);

    // Make the first planned stop closed on the weekday it's planned for.
    const d = trip.plan.versions.lean.days.find((x) => x.blocks.some((b) => b.items.length))!;
    const ref = d.blocks.flatMap((b) => b.items)[0].ref;
    const wd = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][new Date(`${d.date}T12:00:00Z`).getUTCDay()];
    const closed = { ...trip, dataset: { ...trip.dataset, places: trip.dataset.places.map((p) => (p.ref === ref ? { ...p, weeklyHours: { [wd]: "Closed" } } : p)) } };
    const items = computeHeadsUp(closed, "lean");
    expect(items[0]).toMatchObject({ severity: "action", id: `closed:${ref}:${d.date}` });

    // Trip length vs advice.
    const short = computeHeadsUp(trip, "lean", { destination: "Lisbon", minDays: 8, maxDays: 10, why: "", sourceIds: [], domains: [], crossChecked: false, sources: [], fetchedAt: "" });
    expect(short.some((h) => h.id === "too-short")).toBe(true);
  });

  it("recommends a trip length before you build, with sources", async () => {
    const r = await stayAdvice("Lisbon");
    expect(r.advice).toMatchObject({ minDays: 4, maxDays: 5, crossChecked: true });
    expect((await stayAdvice("Lisbon")).cached).toBe(true);
  });

  it("fills in the blanks for a trip and drops anything unsourced", async () => {
    const trip = await createTrip(input, ds, await generatePlan(input, ds, S));
    const b = (await buildBrief(trip)).dataset.brief!;
    expect(b.stay).toMatchObject({ minDays: 4, maxDays: 5 });
    expect(b.transfers).toHaveLength(1);
    expect(b.transfers[0]).toMatchObject({ crossChecked: true });
    expect(b.transfers[0].text).toContain("$2");
    expect(b.areas.map((a) => a.name)).toEqual(["Sample Old Quarter"]);
    expect(b).toMatchObject({ country: "Portugal", domestic: false });
    expect(b.entry).toMatchObject({ advisoryLevel: 1, visa: expect.arrayContaining(["Not required for stays under 90 days."]) });
    expect(b.entry!.passport[0]).toMatch(/3 months validity/);
  });
});
