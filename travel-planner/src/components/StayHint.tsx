"use client";

import { useState } from "react";
import type { StayAdvice } from "@/lib/advice/types";
import { api, ApiError } from "@/lib/client/api";
import { KIND_ICON, KIND_LABEL } from "@/lib/savings/types";

/** Plan page: "How long should I stay?" — travelers' recommended trip length, with sources, before you pick dates. */
export function StayHint({ destination, currentDays, onUse }: { destination: string; currentDays: number | null; onUse: (days: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<{ for: string; advice: StayAdvice | null } | null>(null);
  const dest = destination.trim();
  const shown = res && res.for === dest ? res : null;

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ advice: StayAdvice | null }>("/api/advice/stay", { method: "POST", json: { destination: dest } });
      setRes({ for: dest, advice: r.advice });
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  if (!shown) {
    return (
      <div>
        <button type="button" className="text-sm font-semibold text-accent disabled:opacity-50" onClick={ask} disabled={busy || dest.length < 2}>
          {busy ? "Checking what travelers say…" : `💡 Not sure how long? See how many days travelers recommend${dest ? ` for ${dest}` : ""}`}
        </button>
        {dest.length < 2 && <p className="text-xs text-muted">Enter a destination first.</p>}
        {!busy && dest.length >= 2 && <p className="text-xs text-muted">1 search + 1 small Claude call, then saved for 30 days.</p>}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    );
  }

  const a = shown.advice;
  if (!a) return <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">The sources found didn&apos;t give a clear number of days for {dest}.</p>;
  const range = a.minDays === a.maxDays ? `${a.minDays}` : `${a.minDays}–${a.maxDays}`;
  return (
    <div className="rounded-xl bg-accent-soft px-3 py-2.5 text-sm">
      <p className="font-semibold">
        💡 Travelers suggest {range} days in {dest}
        {currentDays !== null && <span className="font-normal text-muted"> · you have {currentDays}</span>}
      </p>
      {a.why && (
        <p className="mt-0.5 text-ai">
          <span className="mr-1 rounded bg-ai-soft px-1 py-px text-xs font-bold uppercase tracking-wide">AI</span>
          {a.why}
        </p>
      )}
      {a.method === "counted" && <p className="mt-0.5 text-xs text-muted">Counted from the trip lengths mentioned in {a.sources.length} posts (a rough guide).</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {a.crossChecked ? <span className="chip bg-ok-soft text-ok">✓ Cross-checked · {a.domains.length} sites</span> : <span className="chip bg-warn-soft text-warn">Single source</span>}
        {a.sources.map((s) => (
          <a key={s.id} href={s.url} target="_blank" rel="noopener noreferrer" className="chip bg-surface text-text" title={s.title}>
            {KIND_ICON[s.kind]} {s.kind === "web" || s.kind === "forum" ? s.domain : KIND_LABEL[s.kind]}
          </a>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {[...new Set([a.minDays, a.maxDays])].map((n) => (
          <button key={n} type="button" className="btn btn-ghost btn-sm bg-surface" onClick={() => onUse(n)}>
            Use {n} days
          </button>
        ))}
      </div>
    </div>
  );
}
