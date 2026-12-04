import { readJson, withApi } from "@/lib/api";
import { getTrip } from "@/lib/planner/trips";
import { addRoutesToTrip } from "@/lib/planner/routes-trip";

type Ctx = { params: Promise<{ id: string }> };
export const maxDuration = 120;

// 2-ticket routes through hub airports (about 2 searches per hub + 2 to check the return), added as flight options.
export const POST = withApi<Ctx>(async (req, { params }) => {
  const { hubs } = await readJson<{ hubs?: string[] }>(req).catch(() => ({ hubs: [] as string[] }));
  const trip = await getTrip((await params).id);
  return { trip: await addRoutesToTrip(trip, (hubs ?? []).slice(0, 3)) };
});
