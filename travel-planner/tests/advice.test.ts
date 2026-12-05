import { beforeAll, describe, expect, it, vi } from "vitest";
import { computeHeadsUp, timeShiftHours } from "@/lib/advice/checks";
import { detectCountry, parseStateDept, stateDeptUrl } from "@/lib/advice/entry";
import { buildBrief, stayAdvice } from "@/lib/advice/service";
import { countStay, dayNumbers, resolveStay, validateAreas } from "@/lib/advice/verify";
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

  it("snaps Claude's range to day counts the sources actually state", () => {
    const sources = [src("S1", "reddit.com", "4 days is the sweet spot"), src("S2", "tripadvisor.com", "we did 4-5 days"), src("S3", "reddit.com", "great food")];
    const ok = resolveStay({ found: true, minDays: 4, maxDays: 5, why: "Covers the sights.", sourceIds: ["S1", "S2", "S3"] }, sources, "Lisbon", "now");
    expect(ok).toMatchObject({ minDays: 4, maxDays: 5, crossChecked: true, sourceIds: ["S1", "S2"], method: "ai" });
    // Nobody said 7: the top end snaps to the nearest stated number instead of dropping the answer.
    expect(resolveStay({ found: true, minDays: 4, maxDays: 7, why: "x", sourceIds: ["S1", "S2"] }, sources, "Lisbon", "now")).toMatchObject({ minDays: 4, maxDays: 5 });
    // Cited a source that doesn't exist: fall back to the numbers in the real sources.
    expect(resolveStay({ found: true, minDays: 4, maxDays: 5, why: "x", sourceIds: ["S9"] }, sources, "Lisbon", "now")).toMatchObject({ minDays: 4, maxDays: 5 });
    expect(resolveStay({ found: false, minDays: 0, maxDays: 0, why: "", sourceIds: [] }, sources, "Lisbon", "now")).toBeNull();
    expect(resolveStay({ found: true, minDays: 4, maxDays: 5, why: "x", sourceIds: ["S3"] }, [sources[2]], "Lisbon", "now")).toBeNull(); // no source states any length
  });

  it("answers for Peru from the real search results, with or without Claude", () => {
    // Titles and snippets as Google returned them for "site:reddit.com how many days in peru is enough".
    const real: [string, string][] = [
      ["How long for a trip to Peru ? : r/travel", "i am hesitating between staying two weeks or theee weeks. Whats ..."],
      ["Is a week enough time for Peru? : r/travel", "Yes, you should do a minimum 3 days in Cusco with a day trip to one of the smaller towns while acclimatizing. One week is def not enough to see ..."],
      ["Going to Peru. How long should I stay in Lima? : r/GoingToPeru", "The main purpose is to visit Machu Picchu So we will be starting in Cusco."],
      ["How long to stay in Peru : r/travel", "Three full days should be enough. I'd say stay for at least 5 days, but it can easily be a whole week if you're into hiking."],
      ["14 Days in Peru - Long Trip Report : r/travel", "14-day trip to Peru (May). 2.5 days in Cusco exploring the city and acclimatizing to altitude."],
      ["Title: DC resident planning Peru trip - is 7 days enough for Machu Picchu?", "I've got about 7 days total."],
      ["Is Peru in 5 days feasible? : r/travel", "You only have 5 days, you should probably focus on Cusco and Machu Picchu."],
      ["10 days in Peru, anywhere I should go other than Cusco and Lima? : r/travel", "Going to Peru for 10 nights next month and was thinking of doing 4 nights in Lima and 6 nights in Cusco"],
      ["Planning on spending 8-9 days in Peru - next year. Will this itinerary work out?", "will only have about 7-9 days to spend."],
      ["2 weeks in Peru - thoughts on my itinerary? : r/solotravel", "I (28F) will be travelling to southern Peru mid- to late-May of this year."],
    ];
    const sources = real.map(([title, snippet], i): TipSource => ({ id: `S${i + 1}`, kind: "reddit", title, url: `https://www.reddit.com/${i}`, domain: "reddit.com", snippet }));
    expect(dayNumbers("2.5 days in Cusco")).toEqual([]); // not "5 days"
    expect(dayNumbers("it can easily be a whole week")).toEqual([7]);

    // Claude says 2-3 weeks; "three weeks" is misspelled in the post, so 21 snaps to the nearest stated length.
    const ai = resolveStay({ found: true, minDays: 14, maxDays: 21, why: "Enough for Cusco, Machu Picchu and Lima.", sourceIds: ["S1", "S5", "S10"] }, sources, "Peru", "now");
    expect(ai).toMatchObject({ minDays: 14, maxDays: 14, method: "ai" });

    // Without Claude: the middle of the lengths in the post titles.
    const counted = countStay(sources, "Peru", "now");
    expect(counted).toMatchObject({ minDays: 7, maxDays: 10, method: "counted" });
    expect(counted!.sourceIds.length).toBeGreaterThan(2);
    expect(countStay([sources[2]], "Peru", "now")).toBeNull(); // one post with no numbers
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
