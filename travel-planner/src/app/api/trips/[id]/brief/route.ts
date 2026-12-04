import { withApi } from "@/lib/api";
import { buildBrief } from "@/lib/advice/service";
import { getTrip } from "@/lib/planner/trips";

type Ctx = { params: Promise<{ id: string }> };
export const maxDuration = 120;

// "Fill in the blanks": trip length, airport transfers, where to stay, entry rules. Up to 3 searches + 2 small Claude calls + 1 page read.
export const POST = withApi<Ctx>(async (_req, { params }) => {
  const trip = await getTrip((await params).id);
  return { trip: await buildBrief(trip) };
});
