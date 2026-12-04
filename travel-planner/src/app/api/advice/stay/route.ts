import { readJson, withApi } from "@/lib/api";
import { stayAdvice } from "@/lib/advice/service";

export const maxDuration = 60;

// How many days travelers recommend for a destination (1 search + 1 small Claude call; cached 30 days).
export const POST = withApi(async (req) => {
  const { destination } = await readJson<{ destination: string }>(req);
  return stayAdvice(destination ?? "");
});
