import { describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import { dayNumbers } from "@/lib/advice/verify";

// Force "the sources gave no clear number" so the empty path is exercised end to end.
vi.mock("@/lib/advice/verify", async (orig) => ({ ...(await orig<typeof import("@/lib/advice/verify")>()), validateStay: () => null }));

describe("trip-length advice with no clear answer", () => {
  it("returns no advice instead of failing, and remembers that briefly", async () => {
    const { stayAdvice } = await import("@/lib/advice/service");
    const first = await stayAdvice("Peru");
    expect(first).toMatchObject({ advice: null, cached: false });
    const again = await stayAdvice("Peru");
    expect(again).toMatchObject({ advice: null, cached: true });
    const row = await getDb().cacheGet("advice:stay:peru");
    expect(row!.response).toEqual({ advice: null }); // never a bare null: the real table rejects those
    expect(Date.parse(row!.expires_at) - Date.now()).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it("the test database rejects empty cache values, like the real one", async () => {
    await expect(getDb().cachePut({ key: "k", engine: "x", params: {}, response: null, fetched_at: "", expires_at: "" })).rejects.toThrow(/NOT NULL/);
  });

  it("reads week-based lengths (country trips)", () => {
    expect(dayNumbers("2-3 weeks is ideal, 10 days minimum")).toEqual([10, 14, 21]);
    expect(dayNumbers("we spent two weeks and wished for a month")).toEqual([14, 30]);
  });
});
