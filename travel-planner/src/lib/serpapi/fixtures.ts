import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SerpParams } from "./cache-key";

// Maps a request to a saved JSON response in fixtures/serpapi/. Used by tests and DATA_MODE=fixtures.
export function fixtureName(engine: string, params: SerpParams): string {
  if (engine === "google_flights") {
    if (params.booking_token) return "google_flights_booking";
    if (params.departure_token) return "google_flights_return";
    return "google_flights";
  }
  if (engine === "google_maps") {
    if (params.type === "place") return "google_maps_place";
    const q = String(params.q ?? "").toLowerCase();
    if (/restaurant|food|eat/.test(q)) return "google_maps_food";
    if (/museum|galler|culture/.test(q)) return "google_maps_culture";
    if (/bar|nightlife|club/.test(q)) return "google_maps_nightlife";
    if (/park|hik|outdoor|beach/.test(q)) return "google_maps_outdoors";
    if (/tour|experience/.test(q)) return "google_maps_tours";
    if (/viewpoint|scenic|photo/.test(q)) return "google_maps_photo";
    return "google_maps_sights";
  }
  if (engine === "google_hotels" && params.property_token) return "google_hotels_property";
  if (engine === "tripadvisor_place") return `tripadvisor_place_${params.place_id}`;
  if (engine === "google" && /things to do|must do/i.test(String(params.q ?? ""))) return "google_activities";
  if (engine === "google" && /how many days/i.test(String(params.q ?? ""))) return "google_stay";
  if (engine === "google" && /airport to city|where to stay/i.test(String(params.q ?? ""))) return "google_brief";
  if (engine === "tripadvisor") return params.ssrc === "r" ? "tripadvisor_food" : "tripadvisor";
  return engine;
}

/** Flights only: a route-specific fixture ("google_flights_IAH_EWR"), tried before the generic one. */
function routeFixtureName(engine: string, params: SerpParams): string | null {
  if (engine !== "google_flights" || params.booking_token) return null;
  // First airport of a list ("IAH,HOU" -> "IAH"); Google place ids become "m04llb".
  const key = (v: unknown) => {
    const first = String(v ?? "").split(",")[0].trim();
    return /^[A-Za-z]{3}$/.test(first) ? first.toUpperCase() : first.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
  };
  const dep = key(params.departure_id);
  const arr = key(params.arrival_id);
  return dep && arr ? `${fixtureName(engine, params)}_${dep}_${arr}` : null;
}

export async function loadFixture(engine: string, params: SerpParams): Promise<unknown> {
  const dir = path.join(process.cwd(), "fixtures", "serpapi");
  const route = routeFixtureName(engine, params);
  const names = [...(route ? [route] : []), fixtureName(engine, params), engine];
  for (const name of names) {
    try {
      return JSON.parse(await readFile(path.join(dir, `${name}.json`), "utf8"));
    } catch {
      // try next
    }
  }
  throw new Error(`No fixture for ${engine} (looked for ${names.join(", ")})`);
}
