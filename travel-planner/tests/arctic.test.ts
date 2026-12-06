import { afterEach, describe, expect, it } from "vitest";
import { stayAdvice } from "@/lib/advice/service";
import { threadComments, withRedditComments } from "@/lib/reddit/arctic";
import { commentSources, redditPostId, sourceLines, topComments } from "@/lib/reddit/comments";
import type { TipSource } from "@/lib/savings/types";

const thread = (id: string, url: string, title = "How many days?"): TipSource => ({ id, kind: "reddit", title, url, domain: "reddit.com", snippet: "post text" });

afterEach(() => {
  delete process.env.ARCTIC_SHIFT;
});

describe("Reddit comments (pure)", () => {
  it("finds the post id in a Reddit link", () => {
    expect(redditPostId("https://www.reddit.com/r/travel/comments/1hrtq6e/is_a_week_enough_time_for_peru/")).toBe("1hrtq6e");
    expect(redditPostId("https://old.reddit.com/r/solotravel/comments/abc123")).toBe("abc123");
    expect(redditPostId("https://www.tripadvisor.com/ShowTopic-x")).toBeNull();
  });

  it("keeps real comments only, best first", () => {
    const kept = topComments(
      [
        { id: "a", body: "[deleted]", score: 90 },
        { id: "b", body: "nice", score: 30 },
        { id: "c", body: "I am a bot, and this action was performed automatically.", score: 5 },
        { id: "d", body: "Downvoted opinion that is long enough to count.", score: -4 },
        { id: "e", body: "4 days minimum if you want the main sights.", score: 48 },
        { id: "f", body: "Honestly **5 days** is [perfect](https://x.y).", score: 212 },
      ],
      5,
    );
    expect(kept.map((c) => c.id)).toEqual(["f", "e"]);
    expect(kept[0].body).toBe("Honestly 5 days is perfect.");
  });

  it("turns comments into numbered sources that link to the comment", () => {
    const s = commentSources([{ s: thread("S1", "https://www.reddit.com/r/travel/comments/abc123/title/?utm=1"), comments: [{ id: "k9", body: "Five days was right for us.", score: 12 }] }], 3);
    expect(s[0]).toMatchObject({ id: "S4", url: "https://www.reddit.com/r/travel/comments/abc123/title/k9/", about: "How many days?", score: 12, domain: "reddit.com" });
    expect(sourceLines(s)).toContain('(on the thread "How many days?")');
  });
});

describe("Arctic Shift (fixtures)", () => {
  const sources = [thread("S1", "https://www.reddit.com/r/travel/comments/fixtureStay1/"), thread("S2", "https://www.tripadvisor.com/ShowTopic-fixtureStay2"), thread("S3", "https://www.reddit.com/r/solotravel/comments/noSuchThread1/")];

  it("adds the top comments of Reddit threads as extra sources", async () => {
    const r = await withRedditComments(sources);
    expect(r.commentsRead).toBe(2); // deleted, one-word, bot and downvoted comments are dropped
    expect(r.sources.map((s) => s.id)).toEqual(["S1", "S2", "S3", "S4", "S5"]);
    expect(r.sources[3]).toMatchObject({ score: 212, snippet: expect.stringContaining("5 days") });
    expect(r.sources[3].url).toBe("https://www.reddit.com/r/travel/comments/fixtureStay1/c1/");
  });

  it("is skipped cleanly when turned off or when a thread can't be read", async () => {
    expect(await threadComments("noSuchThread1")).toEqual([]);
    expect(await threadComments("not a valid id!")).toEqual([]);
    process.env.ARCTIC_SHIFT = "off";
    expect(await withRedditComments(sources)).toEqual({ sources, commentsRead: 0 });
  });

  it("trip-length advice still verifies against what sources state", async () => {
    const r = await stayAdvice("Lisbon");
    expect(r.advice).toMatchObject({ minDays: 4, maxDays: 5 });
  });
});
