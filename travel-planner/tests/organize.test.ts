import { describe, expect, it } from "vitest";
import { organizeFlights } from "@/lib/flights/organize";
import type { FlightOption } from "@/lib/flights/types";

const f = (id: string, price: number | null, min: number, stops: number, split = false): FlightOption => ({
  id,
  segments: [],
  layovers: [],
  totalDurationMin: min,
  stops,
  priceTotal: price,
  pricePerPerson: price,
  airlines: ["X"],
  isBudgetCarrier: false,
  hasBudgetCarrier: false,
  flags: [],
  extensions: [],
  best: false,
  ...(split ? { split: { hub: "EWR", returnChecked: false, warnings: [], links: { positioning: null, longHaul: null }, savingsUsd: null } } : {}),
});

describe("organizing flights for display", () => {
  const list = [f("slowCheap", 400, 900, 2), f("nonstop", 900, 420, 0), f("mid", 600, 600, 1), f("mid2", 650, 560, 1), f("noPrice", null, 300, 0), f("hub", 380, 1000, 1, true)];

  it("names the cheapest, fastest, best value and cheapest nonstop", () => {
    const o = organizeFlights(list, "cheapest", 30);
    expect(o.picks.cheapest?.id).toBe("hub");
    expect(o.picks.fastest?.id).toBe("noPrice");
    expect(o.picks.nonstop?.id).toBe("nonstop");
    expect(o.picks.value?.id).toBe("slowCheap"); // 400 + 15h × $30 = 850, the lowest price-plus-time
    expect(o.badges.get("hub")).toEqual(["cheapest"]);
  });

  it("groups by stops, keeps 2-ticket routes separate, and sorts inside each group", () => {
    const o = organizeFlights(list, "fastest", 30);
    expect(o.groups.map((g) => [g.id, g.options.map((x) => x.id)])).toEqual([
      ["nonstop", ["noPrice", "nonstop"]],
      ["one", ["mid2", "mid"]],
      ["more", ["slowCheap"]],
      ["split", ["hub"]],
    ]);
    expect(o.groups[1]).toMatchObject({ label: "1 stop", fromPrice: 600, fastestMin: 560 });
    expect(organizeFlights([f("a", 100, 100, 1)], "cheapest", 30).groups.map((g) => g.id)).toEqual(["one"]);
  });
});
