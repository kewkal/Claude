import { describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import { dayNumbers } from "@/lib/advice/verify";

describe("trip-length advice when things go wrong", () => {
  it("still answers by counting when Claude fails", async () => {
    vi.resetModules();
    vi.doMock("@/lib/claude", () => ({
      claudeJson: async () => {
        throw Object.assign(new Error("Claude rejected the request: schema"), { code: "CLAUDE_ERROR" });
      },
    }));
    const { stayAdvice } = await import("@/lib/advice/service");
    const r = await stayAdvice("Peru");
    expect(r.advice).toMatchObject({ method: "counted" });
    expect(r.advice!.minDays).toBeGreaterThan(0);
    vi.doUnmock("@/lib/claude");
  });

  it("returns no advice (and doesn't remember that) when no post mentions a length", async () => {
    vi.resetModules();
    vi.doMock("@/lib/advice/verify", async (orig) => ({ ...(await orig<typeof import("@/lib/advice/verify")>()), resolveStay: () => null, countStay: () => null }));
    const { stayAdvice } = await import("@/lib/advice/service");
    expect(await stayAdvice("Nowhere")).toMatchObject({ advice: null, cached: false });
    expect(await stayAdvice("Nowhere")).toMatchObject({ advice: null, cached: false }); // tried again, not served from cache
    expect(await getDb().cacheGet("advice:stay:v2:nowhere")).toBeNull();
    vi.doUnmock("@/lib/advice/verify");
  });

  it("the test database rejects empty cache values, like the real one", async () => {
    await expect(getDb().cachePut({ key: "k", engine: "x", params: {}, response: null, fetched_at: "", expires_at: "" })).rejects.toThrow(/NOT NULL/);
  });

  it("reads week-based lengths (country trips)", () => {
    expect(dayNumbers("2-3 weeks is ideal, 10 days minimum")).toEqual([10, 14, 21]);
    expect(dayNumbers("we spent two weeks and wished for a month")).toEqual([14, 30]);
  });
});
