"use client";

import { useState } from "react";
import { fmtDuration, fmtTime, fmtTimestamp, fmtUsd } from "@/lib/format";
import type { Dataset, RefFlight } from "@/lib/planner/types";

const GROUPS: { id: string; label: string; test: (f: RefFlight) => boolean }[] = [
  { id: "nonstop", label: "Nonstop", test: (f) => !f.split && f.stops === 0 },
  { id: "one", label: "1 stop", test: (f) => !f.split && f.stops === 1 },
  { id: "more", label: "2+ stops", test: (f) => !f.split && f.stops >= 2 },
  { id: "split", label: "2-ticket routes via a hub", test: (f) => !!f.split },
];

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000);
}

function Row({ f, current, currentPrice, readOnly, busy, onPick }: { f: RefFlight; current: boolean; currentPrice: number | null; readOnly: boolean; busy: boolean; onPick: () => void }) {
  const first = f.segments[0];
  const last = f.segments[f.segments.length - 1];
  const plus = dayDiff(first.from.time, last.to.time);
  const delta = f.priceTotal !== null && currentPrice !== null ? f.priceTotal - currentPrice : null;
  return (
    <li className={`rounded-xl px-3 py-2.5 ${current ? "bg-accent-soft" : "bg-surface-2"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-snug">{f.airlines.join(" + ")}</p>
          <p className="text-sm tabular-nums">
            {fmtTime(first.from.time)} {first.from.code} → {fmtTime(last.to.time)} {last.to.code}
            {plus > 0 && <sup className="ml-0.5 text-xs text-muted">+{plus}</sup>}
          </p>
          <p className="text-xs text-muted">
            {fmtDuration(f.totalDurationMin)} · {f.stops === 0 ? "nonstop" : `${f.stops} stop${f.stops > 1 ? "s" : ""} (${f.layovers.map((l) => l.code).join(", ")})`}
            {f.flags.some((x) => x.kind === "red_eye") && " · red-eye"}
            {f.flags.some((x) => x.kind === "no_carry_on") && " · no carry-on"}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-bold tabular-nums">{fmtUsd(f.priceTotal)}</p>
          {current ? (
            <p className="text-xs font-semibold text-accent">Current</p>
          ) : delta !== null ? (
            <p className={`text-xs font-semibold ${delta > 0 ? "text-warn" : "text-ok"}`}>{delta > 0 ? `+${fmtUsd(delta)}` : delta < 0 ? `−${fmtUsd(-delta)}` : "same price"}</p>
          ) : null}
        </div>
      </div>
      {f.split && (
        <details className="mt-1.5 text-xs text-muted">
          <summary className="cursor-pointer font-semibold text-warn">
            ⚠ 2 tickets · change in {f.split.hub}
            {f.split.savingsUsd !== null && f.split.savingsUsd > 0 ? ` · ${fmtUsd(f.split.savingsUsd)} less than the cheapest regular fare` : ""}
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {f.split.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <p className="mt-1">
            {f.split.links.positioning && (
              <a href={f.split.links.positioning} target="_blank" rel="noopener noreferrer" className="mr-3 font-semibold text-accent">
                Ticket 1 on Google Flights ↗
              </a>
            )}
            {f.split.links.longHaul && (
              <a href={f.split.links.longHaul} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent">
                Ticket 2 ↗
              </a>
            )}
          </p>
        </details>
      )}
      {!current && !readOnly && (
        <button type="button" className="btn btn-ghost btn-sm mt-2 w-full" onClick={onPick} disabled={busy}>
          Use this flight
        </button>
      )}
    </li>
  );
}

/**
 * Every fetched flight for this trip, grouped nonstop / 1 stop / 2+ stops / 2-ticket routes.
 * Picking one changes only the version you're looking at (e.g. a nonstop on an otherwise Lean trip).
 */
export function FlightPicker({
  ds,
  currentRef,
  versionLabel,
  readOnly,
  busy,
  routesBusy,
  onPick,
  onFindRoutes,
}: {
  ds: Dataset;
  currentRef: string | null;
  versionLabel: string;
  readOnly: boolean;
  busy: boolean;
  routesBusy: boolean;
  onPick: (ref: string) => void;
  onFindRoutes: (hubs: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [via, setVia] = useState("");
  const opts = ds.flights?.options ?? [];
  if (!opts.length) return null;
  const current = opts.find((o) => o.ref === currentRef) ?? null;
  const cheapestNonstop = opts.filter((o) => o.stops === 0 && !o.split && o.priceTotal !== null).sort((a, b) => a.priceTotal! - b.priceTotal!)[0];
  const rs = ds.flights?.routeSearch;

  return (
    <div className="no-print mt-3 border-t border-border pt-3">
      <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold text-accent" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>
          ✈️ Change flight · {opts.length} option{opts.length > 1 ? "s" : ""}
          {cheapestNonstop ? <span className="font-normal text-muted"> · nonstop from {fmtUsd(cheapestNonstop.priceTotal)}</span> : <span className="font-normal text-muted"> · no nonstop found</span>}
        </span>
        <span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-4">
          <p className="text-xs text-muted">Changes the flight for the {versionLabel} plan only. Hotel and activities stay as they are; the budget updates.</p>
          {GROUPS.map((g) => {
            const list = opts.filter(g.test).sort((a, b) => (a.priceTotal ?? Infinity) - (b.priceTotal ?? Infinity));
            if (!list.length) {
              return g.id === "nonstop" ? (
                <p key={g.id} className="text-sm text-muted">
                  <span className="font-semibold text-text">Nonstop:</span> none found for these dates and airports.
                </p>
              ) : null;
            }
            return (
              <div key={g.id}>
                <p className="eyebrow mb-1.5">{g.label}</p>
                <ul className="space-y-2">
                  {list.map((f) => (
                    <Row key={f.ref} f={f} current={f.ref === currentRef} currentPrice={current?.priceTotal ?? null} readOnly={readOnly} busy={busy} onPick={() => onPick(f.ref)} />
                  ))}
                </ul>
              </div>
            );
          })}

          {!readOnly && (
            <div className="rounded-xl bg-surface-2 p-3">
              <p className="text-sm font-semibold">🧭 Smarter routes</p>
              <p className="mt-0.5 text-xs text-muted">
                Tries a flight to a hub city plus a separate ticket from there (e.g. Baltimore → Houston, then Houston → your destination). Hubs come from where the regular flights connect, plus any you add. About 2 searches per hub (up to 3 hubs) + 2 to check the return.
              </p>
              <div className="mt-2 flex gap-2">
                <input className="input flex-1" placeholder="Via (optional), e.g. IAH, LAX" value={via} onChange={(e) => setVia(e.target.value.toUpperCase())} aria-label="Hub airports to try" />
                <button
                  type="button"
                  className="btn shrink-0 px-4"
                  disabled={busy || routesBusy}
                  onClick={() => onFindRoutes(via.split(/[,\s]+/).map((s) => s.trim()).filter((s) => /^[A-Z]{3}$/.test(s)))}
                >
                  {routesBusy ? "Searching…" : "Find"}
                </button>
              </div>
              {rs && (
                <div className="mt-2 text-xs text-muted">
                  <p>
                    Last run {fmtTimestamp(rs.fetchedAt)}: tried{" "}
                    {rs.hubsTried.map((h) => `${h.code}${h.found ? " ✓" : " ✗"}`).join(", ") || "no hubs"} · {rs.searchesUsed} search{rs.searchesUsed === 1 ? "" : "es"}.
                  </p>
                  {rs.notes.map((n) => (
                    <p key={n}>{n}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
