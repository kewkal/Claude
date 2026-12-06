// Client-safe types for "fill in the blanks": trip-length advice, the trip brief, and automatic heads-up checks.
import type { TipSource, WebTip } from "@/lib/savings/types";

/** How long travelers say to stay. Every number here appears in a cited source. */
export interface StayAdvice {
  destination: string;
  minDays: number;
  maxDays: number;
  /** AI one-liner on what that length covers, from the snippets. */
  why: string;
  sourceIds: string[];
  domains: string[];
  crossChecked: boolean;
  sources: TipSource[];
  /** "ai": Claude read the posts and the range was snapped to numbers they state. "counted": no AI, the middle of the lengths mentioned. */
  method?: "ai" | "counted";
  fetchedAt: string;
}

export interface AreaPick {
  name: string;
  why: string; // AI
  sourceIds: string[];
  domains: string[];
  crossChecked: boolean;
}

/** Entry rules for U.S. citizens, copied from the State Department's country page. */
export interface EntryRules {
  country: string;
  url: string;
  advisoryLevel: number | null;
  advisoryText: string | null;
  visa: string[];
  passport: string[];
  vaccinations: string[];
  fetchedAt: string;
}

export interface TripBrief {
  stay: StayAdvice | null;
  /** Airport → city options travelers describe (prices only when a cited source states them). */
  transfers: WebTip[];
  areas: AreaPick[];
  entry: EntryRules | null;
  /** "domestic" when no passport is needed; null when the country couldn't be worked out. */
  country: string | null;
  domestic: boolean;
  sources: TipSource[];
  notes: string[];
  searchesUsed: number;
  pagesRead: number;
  /** Reddit comments read through Arctic Shift (free). */
  commentsRead?: number;
  fetchedAt: string;
}

export type HeadsUpSeverity = "action" | "warn" | "info";

/** A thing worth knowing before you go, computed from the trip's own data (not AI). */
export interface HeadsUp {
  id: string;
  severity: HeadsUpSeverity;
  icon: string;
  title: string;
  detail: string;
}
