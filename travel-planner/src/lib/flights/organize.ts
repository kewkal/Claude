// Organizes a list of flights for display: top picks (cheapest / fastest / best value / cheapest
// nonstop), badges per flight, and groups by number of stops. Pure, so it's unit-tested.
import { sortFlights, type FlightSort } from "./sort";
import type { FlightOption } from "./types";

export type FlightBadge = "cheapest" | "fastest" | "value";
export const BADGE_LABEL: Record<FlightBadge, string> = { cheapest: "Cheapest", fastest: "Fastest", value: "Best value" };

export type StopGroupId = "nonstop" | "one" | "more" | "split";

export interface FlightGroup<T extends FlightOption> {
  id: StopGroupId;
  label: string;
  options: T[];
  /** Lowest total price in the group. */
  fromPrice: number | null;
  /** Shortest door-to-door time in the group, minutes. */
  fastestMin: number | null;
}

export interface OrganizedFlights<T extends FlightOption> {
  picks: { cheapest: T | null; fastest: T | null; value: T | null; nonstop: T | null };
  badges: Map<string, FlightBadge[]>;
  groups: FlightGroup<T>[];
}

const GROUPS: { id: StopGroupId; label: string; test: (f: FlightOption) => boolean }[] = [
  { id: "nonstop", label: "Nonstop", test: (f) => !f.split && f.stops === 0 },
  { id: "one", label: "1 stop", test: (f) => !f.split && f.stops === 1 },
  { id: "more", label: "2+ stops", test: (f) => !f.split && f.stops >= 2 },
  { id: "split", label: "2-ticket routes via a hub", test: (f) => !!f.split },
];

export function organizeFlights<T extends FlightOption>(options: T[], sort: FlightSort, valueOfTimePerHour: number): OrganizedFlights<T> {
  const priced = options.filter((o) => o.priceTotal !== null);
  const by = (s: FlightSort, list: T[]) => (sortFlights(list, s, valueOfTimePerHour) as T[])[0] ?? null;
  const picks = {
    cheapest: by("cheapest", priced),
    fastest: by("fastest", options),
    value: by("value", priced),
    nonstop: by("cheapest", priced.filter((o) => o.stops === 0 && !o.split)),
  };
  const badges = new Map<string, FlightBadge[]>();
  (["cheapest", "fastest", "value"] as const).forEach((b) => {
    const o = picks[b];
    if (o) badges.set(o.id, [...(badges.get(o.id) ?? []), b]);
  });
  const groups = GROUPS.map((g) => {
    const list = sortFlights(options.filter(g.test), sort, valueOfTimePerHour) as T[];
    const prices = list.map((o) => o.priceTotal).filter((p): p is number => p !== null);
    return { id: g.id, label: g.label, options: list, fromPrice: prices.length ? Math.min(...prices) : null, fastestMin: list.length ? Math.min(...list.map((o) => o.totalDurationMin)) : null };
  }).filter((g) => g.options.length > 0);
  return { picks, badges, groups };
}
