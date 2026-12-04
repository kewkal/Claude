"use client";

import { fmtDuration, fmtUsd } from "@/lib/format";
import type { OrganizedFlights } from "@/lib/flights/organize";
import type { FlightOption } from "@/lib/flights/types";

const TILES = [
  { key: "cheapest", icon: "💰", label: "Cheapest" },
  { key: "fastest", icon: "⚡", label: "Fastest" },
  { key: "value", icon: "⭐", label: "Best value" },
  { key: "nonstop", icon: "🎯", label: "Cheapest nonstop" },
] as const;

/** Four at-a-glance answers above a flight list. Tapping one jumps to (or picks) that flight. */
export function FlightTopPicks<T extends FlightOption>({ picks, currentId, onPick }: { picks: OrganizedFlights<T>["picks"]; currentId?: string | null; onPick: (o: T) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="list" aria-label="Top picks">
      {TILES.map((t) => {
        const o = picks[t.key];
        if (!o) {
          return t.key === "nonstop" ? (
            <div key={t.key} role="listitem" className="rounded-2xl bg-surface-2 px-3 py-2.5 text-left">
              <p className="text-xs font-semibold text-muted">
                {t.icon} {t.label}
              </p>
              <p className="mt-0.5 text-sm text-muted">None for these dates</p>
            </div>
          ) : null;
        }
        const on = currentId === o.id;
        return (
          <button
            key={t.key}
            type="button"
            role="listitem"
            onClick={() => onPick(o)}
            className={`min-h-[4.6rem] rounded-2xl px-3 py-2.5 text-left transition active:scale-[0.98] ${on ? "bg-accent-soft ring-2 ring-accent" : "bg-surface-2"}`}
          >
            <p className={`text-xs font-semibold ${on ? "text-accent" : "text-muted"}`}>
              {t.icon} {t.label}
            </p>
            <p className="mt-0.5 text-[1.05rem] font-extrabold leading-tight tabular-nums">{fmtUsd(o.priceTotal)}</p>
            <p className="truncate text-xs text-muted">
              {fmtDuration(o.totalDurationMin)} · {o.stops === 0 ? "nonstop" : `${o.stops} stop${o.stops > 1 ? "s" : ""}`}
            </p>
          </button>
        );
      })}
    </div>
  );
}

/** Header for a group of flights: "1 stop · 4 · from $998 · fastest 10h 50m". */
export function FlightGroupHeader({ label, count, fromPrice, fastestMin }: { label: string; count: number; fromPrice: number | null; fastestMin: number | null }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-1 pt-2">
      <h3 className="text-[1.05rem] font-bold">
        {label} <span className="text-sm font-normal text-muted">· {count}</span>
      </h3>
      <p className="text-xs text-muted">
        {fromPrice !== null && `from ${fmtUsd(fromPrice)}`}
        {fromPrice !== null && fastestMin !== null && " · "}
        {fastestMin !== null && `fastest ${fmtDuration(fastestMin)}`}
      </p>
    </div>
  );
}
