"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/client/api";
import { fmtDuration, fmtTime, fmtUsd } from "@/lib/format";
import type { RouteSearchResult, SplitLeg, SplitRoute } from "@/lib/flights/routes-core";
import type { FlightOption, FlightSearchInput } from "@/lib/flights/types";
import { ErrorState } from "@/components/ui";

function Flight({ o, label, price, priceNote }: { o: FlightOption; label: string; price?: number | null; priceNote?: string }) {
  const a = o.segments[0];
  const b = o.segments[o.segments.length - 1];
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
        <p className="text-sm font-semibold">{o.airlines.join(" + ")}</p>
        <p className="text-sm tabular-nums">
          {a.from.time.slice(5, 10).replace("-", "/")} {fmtTime(a.from.time)} {a.from.code} → {fmtTime(b.to.time)} {b.to.code}
        </p>
        <p className="text-xs text-muted">
          {fmtDuration(o.totalDurationMin)} · {o.stops === 0 ? "nonstop" : `${o.stops} stop${o.stops > 1 ? "s" : ""}`}
          {o.flags.some((f) => f.kind === "no_carry_on") && " · no carry-on"}
        </p>
      </div>
      {price !== undefined && (
        <div className="shrink-0 text-right">
          <p className="font-semibold tabular-nums">{fmtUsd(price)}</p>
          {priceNote && <p className="text-xs text-muted">{priceNote}</p>}
        </div>
      )}
    </div>
  );
}

function Wait({ l, hub }: { l: SplitLeg; hub: string }) {
  return (
    <p className={`my-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold ${l.overnight ? "bg-warn-soft text-warn" : "bg-surface-2 text-muted"}`}>
      {l.overnight ? `🛏 Overnight in ${hub}` : `⏱ ${fmtDuration(l.waitMin)} in ${hub}`} · collect bags, check in again
    </p>
  );
}

function RouteCard({ r, roundTrip }: { r: SplitRoute; roundTrip: boolean }) {
  // Each ticket is priced once. On round trips that's the ticket's round-trip price (from the checked return when there is one).
  const t1 = r.inbound ? r.inbound.positioning.priceTotal : r.outbound.positioning.priceTotal;
  const t2 = r.inbound ? r.inbound.longHaul.priceTotal : r.outbound.longHaul.priceTotal;
  const note = roundTrip ? "round trip" : undefined;
  return (
    <div className="card space-y-2 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-bold">Via {r.hub}</p>
          <p className="text-xs text-muted">
            2 tickets · {fmtDuration(r.outboundMin)} outbound{r.hubReason === "yours" ? " · hub you asked for" : r.hubReason === "layover" ? " · where regular flights connect" : ""}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-extrabold tabular-nums">{fmtUsd(r.totalUsd)}</p>
          {r.savingsUsd !== null && (
            <p className={`text-xs font-semibold ${r.savingsUsd > 0 ? "text-ok" : "text-muted"}`}>{r.savingsUsd > 0 ? `saves ${fmtUsd(r.savingsUsd)}` : `${fmtUsd(-r.savingsUsd)} more`}</p>
          )}
        </div>
      </div>
      <div className="rounded-xl bg-surface-2/60 p-3">
        <Flight o={r.outbound.positioning} label="Ticket 1" price={t1} priceNote={note} />
        <Wait l={r.outbound} hub={r.hub} />
        <Flight o={r.outbound.longHaul} label="Ticket 2" price={t2} priceNote={note} />
      </div>
      {roundTrip && r.inbound && (
        <div className="rounded-xl bg-surface-2/60 p-3">
          <p className="mb-1 text-xs font-semibold text-ok">✓ Return connection checked · included in the prices above</p>
          <Flight o={r.inbound.longHaul} label="Return · ticket 2" />
          <Wait l={r.inbound} hub={r.hub} />
          <Flight o={r.inbound.positioning} label="Return · ticket 1" />
        </div>
      )}
      <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted">
        {r.warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3 text-xs font-semibold">
        {r.links.positioning && (
          <a href={r.links.positioning} target="_blank" rel="noopener noreferrer" className="text-accent">
            Book ticket 1 on Google Flights ↗
          </a>
        )}
        {r.links.longHaul && (
          <a href={r.links.longHaul} target="_blank" rel="noopener noreferrer" className="text-accent">
            Book ticket 2 ↗
          </a>
        )}
      </div>
    </div>
  );
}

/** Flights page: compare the regular itineraries with 2-ticket routes through hubs. */
export function RoutesPanel({ input }: { input: FlightSearchInput }) {
  const [via, setVia] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<RouteSearchResult | null>(null);
  if (input.tripType === "multi_city") return null;
  const roundTrip = input.tripType === "round_trip";

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const hubs = via.split(/[,\s]+/).map((s) => s.trim()).filter((s) => /^[A-Z]{3}$/.test(s));
      setResult(await api<RouteSearchResult>("/api/flights/routes", { method: "POST", json: { input, hubs } }));
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3" aria-label="Smarter routes">
      <div>
        <h2 className="section-title">🧭 Smarter routes</h2>
        <p className="text-sm text-muted">A flight to a hub city plus a separate ticket from there, e.g. Baltimore → Houston, then Houston → your destination. Sometimes much cheaper than one ticket.</p>
      </div>
      <div className="card space-y-2 p-4">
        <div className="flex gap-2">
          <input className="input flex-1" placeholder="Via (optional), e.g. IAH, LAX" value={via} onChange={(e) => setVia(e.target.value.toUpperCase())} aria-label="Hub airports to try" />
          <button type="button" className="btn shrink-0 px-4" onClick={run} disabled={busy}>
            {busy ? "Searching…" : "Find routes"}
          </button>
        </div>
        <p className="text-xs text-muted">Hubs come from where the regular flights connect, plus any you add. About 2 searches per hub (up to 3 hubs){roundTrip ? " + 2 to check the return" : ""}. Cached results are free.</p>
      </div>
      {error && <ErrorState message={error.message} code={error.code} />}
      {result && (
        <>
          {result.baseline.option && (
            <p className="text-sm">
              Cheapest regular ticket: <span className="font-semibold">{fmtUsd(result.baseline.option.priceTotal)}</span> ({result.baseline.option.airlines.join(" + ")},{" "}
              {result.baseline.option.stops === 0 ? "nonstop" : `${result.baseline.option.stops} stop`}).
            </p>
          )}
          {result.routes.map((r) => (
            <RouteCard key={r.id} r={r} roundTrip={roundTrip} />
          ))}
          <div className="space-y-0.5 text-xs text-muted">
            {result.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
            <p>
              Tried {result.hubsTried.map((h) => `${h.code}${h.found ? " ✓" : " ✗"}`).join(", ") || "no hubs"} · {result.searchesUsed} search{result.searchesUsed === 1 ? "" : "es"} used.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
