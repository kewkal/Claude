"use client";

import { useMemo, useState } from "react";
import { computeHeadsUp } from "@/lib/advice/checks";
import type { HeadsUp } from "@/lib/advice/types";
import { api, ApiError } from "@/lib/client/api";
import { fmtTimestamp } from "@/lib/format";
import type { TripRecord, VersionKey } from "@/lib/planner/types";
import { KIND_ICON, KIND_LABEL, type TipSource } from "@/lib/savings/types";
import { ErrorState } from "@/components/ui";

const TONE: Record<HeadsUp["severity"], string> = {
  action: "bg-danger-soft text-danger",
  warn: "bg-warn-soft text-warn",
  info: "bg-surface-2 text-muted",
};
const TONE_LABEL: Record<HeadsUp["severity"], string> = { action: "Fix", warn: "Check", info: "FYI" };

// What experienced travelers say people forget (Rick Steves forum "absolute essentials" thread; r/travel "biggest travel mistake" threads).
const CHECKLIST_INTL = [
  "Passport: check the expiry date against the rule above, and keep a photo and a paper copy",
  "Print or screenshot visas, tickets and hotel confirmations (phones die, Wi-Fi fails)",
  "Tell your bank and card company you're traveling; bring a second card",
  "Phone: set up an eSIM or roaming plan before you leave, and download offline maps",
  "Travel insurance with medical cover",
  "Medications in your carry-on, plus a plug adapter",
  "Re-read every flight time: AM vs PM, the date you land, and which airport",
];
const CHECKLIST_DOMESTIC = [
  "REAL ID or passport for the flight",
  "Screenshot tickets and hotel confirmations",
  "Medications and chargers in your carry-on",
  "Re-read every flight time: AM vs PM, the date you land, and which airport",
];

function Sources({ ids, byId }: { ids: string[]; byId: Map<string, TipSource> }) {
  return (
    <>
      {ids.map((id) => {
        const s = byId.get(id);
        if (!s) return null;
        return (
          <a key={id} href={s.url} target="_blank" rel="noopener noreferrer" className="chip bg-surface-2 text-text" title={s.title}>
            {KIND_ICON[s.kind]} {s.kind === "web" || s.kind === "forum" ? s.domain : KIND_LABEL[s.kind]}
          </a>
        );
      })}
    </>
  );
}

const Checked = ({ on, n }: { on: boolean; n: number }) =>
  on ? <span className="chip bg-ok-soft text-ok">✓ Cross-checked · {n} sites</span> : <span className="chip bg-warn-soft text-warn">Single source</span>;

/** "Before you go": automatic heads-up checks (always on) plus the on-demand trip brief. */
export function BriefPanel({ trip, version, readOnly, onTrip }: { trip: TripRecord; version: VersionKey; readOnly: boolean; onTrip: (t: TripRecord) => void }) {
  const brief = trip.dataset.brief;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [showAll, setShowAll] = useState(false);
  const heads = useMemo(() => computeHeadsUp(trip, version, brief?.stay), [trip, version, brief?.stay]);
  const days = trip.dataset.dates.length;
  const byId = new Map((brief?.sources ?? []).map((s) => [s.id, s]));
  const stayById = new Map((brief?.stay?.sources ?? []).map((s) => [s.id, s]));
  const shown = showAll ? heads : heads.slice(0, 4);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ trip: TripRecord }>(`/api/trips/${trip.id}/brief`, { method: "POST" });
      onTrip(r.trip);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="sec-brief" className="jump space-y-3" aria-label="Before you go">
      <div>
        <h2 className="section-title">Before you go</h2>
        <p className="text-sm text-muted">Things worth knowing that you didn&apos;t have to ask about. The checks come from this trip&apos;s own data and update when you edit.</p>
      </div>

      {heads.length > 0 ? (
        <div className="card divide-y divide-border">
          {shown.map((h) => (
            <div key={h.id} className="flex gap-3 px-4 py-3">
              <span className="text-lg leading-6" aria-hidden>
                {h.icon}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-snug">
                  {h.title} <span className={`chip ml-1 align-middle ${TONE[h.severity]}`}>{TONE_LABEL[h.severity]}</span>
                </p>
                <p className="mt-0.5 text-sm text-muted">{h.detail}</p>
              </div>
            </div>
          ))}
          {heads.length > 4 && (
            <button type="button" className="no-print w-full px-4 py-2.5 text-left text-sm font-semibold text-accent" onClick={() => setShowAll((s) => !s)}>
              {showAll ? "Show fewer" : `Show all ${heads.length} checks`}
            </button>
          )}
        </div>
      ) : (
        <p className="card p-4 text-sm text-muted">✓ No issues spotted in this plan.</p>
      )}

      {error && <ErrorState message={error.message} code={error.code} />}

      {!brief && !readOnly && (
        <div className="card space-y-2 p-4">
          <p className="text-sm">
            <span className="font-semibold">Fill in the blanks:</span> how many days travelers recommend, the best way from the airport, where to stay, and visa and passport rules.
          </p>
          <button type="button" className="btn w-full" onClick={run} disabled={busy}>
            {busy ? "Reading Reddit, forums & official pages…" : "🧠 Fill in the blanks"}
          </button>
          <p className="text-center text-xs text-muted">About 3 searches + 2 small Claude calls + 1 page read. Reddit comments are read for free. Saved with the trip.</p>
        </div>
      )}

      {brief && (
        <>
          <div className="card divide-y divide-border">
            <div className="px-4 py-3">
              <p className="eyebrow">📅 How long to stay</p>
              {brief.stay ? (
                <>
                  <p className="mt-1 text-[1.05rem] font-bold">
                    Travelers suggest {brief.stay.minDays === brief.stay.maxDays ? brief.stay.minDays : `${brief.stay.minDays}–${brief.stay.maxDays}`} days
                    <span className="ml-2 text-sm font-normal text-muted">
                      you have {days}
                      {days >= brief.stay.minDays && days <= brief.stay.maxDays + 2 ? " ✓" : ""}
                    </span>
                  </p>
                  {brief.stay.why && (
                    <p className="mt-1 text-[0.9rem] leading-relaxed text-ai">
                      <span className="mr-1 rounded bg-ai-soft px-1 py-px text-xs font-bold uppercase tracking-wide">AI</span>
                      {brief.stay.why}
                    </p>
                  )}
                  {brief.stay.method === "counted" && <p className="mt-1 text-xs text-muted">Counted from the trip lengths mentioned in {brief.stay.sources.length} posts (a rough guide).</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Checked on={brief.stay.crossChecked} n={brief.stay.domains.length} />
                    <Sources ids={brief.stay.sourceIds} byId={stayById} />
                  </div>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted">The sources found didn&apos;t give a clear number of days for {trip.dataset.destination}.</p>
              )}
            </div>

            <div className="px-4 py-3">
              <p className="eyebrow">🚕 From the airport</p>
              {brief.transfers.length === 0 && <p className="mt-1 text-sm text-muted">No airport-transfer advice was found in the sources.</p>}
              {brief.transfers.map((t, i) => (
                <div key={i} className="mt-2">
                  <p className="text-[0.95rem] leading-relaxed">{t.text}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Checked on={t.crossChecked} n={t.domains.length} />
                    <Sources ids={t.sourceIds} byId={byId} />
                  </div>
                </div>
              ))}
            </div>

            {brief.areas.length > 0 && (
              <div className="px-4 py-3">
                <p className="eyebrow">🏘️ Where travelers say to stay</p>
                {brief.areas.map((a) => (
                  <div key={a.name} className="mt-2">
                    <p className="font-semibold">{a.name}</p>
                    {a.why && (
                      <p className="text-[0.9rem] leading-relaxed text-ai">
                        <span className="mr-1 rounded bg-ai-soft px-1 py-px text-xs font-bold uppercase tracking-wide">AI</span>
                        {a.why}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Checked on={a.crossChecked} n={a.domains.length} />
                      <Sources ids={a.sourceIds} byId={byId} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="px-4 py-3">
              <p className="eyebrow">🛂 Entry rules{brief.country ? ` · ${brief.country}` : ""}</p>
              {brief.domestic ? (
                <p className="mt-1 text-sm">No passport or visa needed: this trip stays inside the U.S.</p>
              ) : brief.entry ? (
                <div className="mt-1 space-y-2 text-sm">
                  {brief.entry.advisoryLevel !== null && (
                    <p>
                      <span className={`chip mr-1.5 ${brief.entry.advisoryLevel >= 3 ? "bg-danger-soft text-danger" : brief.entry.advisoryLevel === 2 ? "bg-warn-soft text-warn" : "bg-ok-soft text-ok"}`}>Level {brief.entry.advisoryLevel} of 4</span>
                      {brief.entry.advisoryText}
                    </p>
                  )}
                  {[
                    ["Visa", brief.entry.visa],
                    ["Passport", brief.entry.passport],
                    ["Vaccinations", brief.entry.vaccinations],
                  ].map(([label, lines]) =>
                    (lines as string[]).length ? (
                      <div key={label as string}>
                        <p className="font-semibold">{label as string}</p>
                        <ul className="list-disc pl-5 text-muted">
                          {(lines as string[]).map((l) => (
                            <li key={l}>{l}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null,
                  )}
                  <p className="text-xs text-muted">
                    For U.S. citizens, copied from the{" "}
                    <a href={brief.entry.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent">
                      State Department page ↗
                    </a>{" "}
                    on {fmtTimestamp(brief.entry.fetchedAt)}. Rules change: confirm before you book.
                  </p>
                </div>
              ) : (
                <p className="mt-1 text-sm text-muted">
                  Not available here.{" "}
                  {brief.country && (
                    <a href={`https://travel.state.gov/en/international-travel/travel-advisories.html`} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent">
                      Look up {brief.country} on travel.state.gov ↗
                    </a>
                  )}
                </p>
              )}
            </div>

            <details className="px-4 py-3">
              <summary className="cursor-pointer text-sm font-semibold text-accent">🧾 Pre-trip checklist (what travelers say people forget)</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
                {(brief.domestic ? CHECKLIST_DOMESTIC : CHECKLIST_INTL).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">General advice from travel forums, not specific to this trip.</p>
            </details>
          </div>

          <div className="space-y-0.5 text-center text-xs text-muted">
            {brief.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
            <p>
              Checked {fmtTimestamp(brief.fetchedAt)} · {brief.searchesUsed} search{brief.searchesUsed === 1 ? "" : "es"}, {brief.pagesRead} page read{brief.pagesRead === 1 ? "" : "s"}
              {brief.commentsRead ? `, ${brief.commentsRead} Reddit comments read (free)` : ""}. Advice is kept only when a linked source says it.
            </p>
            {!readOnly && (
              <button type="button" className="font-semibold text-accent" onClick={run} disabled={busy}>
                {busy ? "Checking…" : "Check again"}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
