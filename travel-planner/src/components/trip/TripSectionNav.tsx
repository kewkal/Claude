"use client";

import { useEffect, useRef, useState } from "react";

export interface NavSection {
  id: string;
  label: string;
}

/**
 * Jump bar for the trip page: one tap to each section, with the section you're reading highlighted.
 * Sits under the Lean / Balanced / Splurge switcher so it's always within thumb reach.
 */
export function TripSectionNav({ sections }: { sections: NavSection[] }) {
  const [active, setActive] = useState(sections[0]?.id ?? "");
  const bar = useRef<HTMLDivElement>(null);
  const ids = sections.map((s) => s.id).join(",");

  useEffect(() => {
    const els = ids.split(",").map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    // A section is "current" while its top is in the upper part of the screen.
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = els.find((el) => seen.get(el.id));
        if (first) setActive(first.id);
      },
      { rootMargin: "-170px 0px -55% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);

  useEffect(() => {
    // Keep the highlighted chip in view inside the scrolling bar.
    const chip = bar.current?.querySelector<HTMLElement>(`[data-id="${active}"]`);
    if (chip && bar.current) bar.current.scrollTo({ left: chip.offsetLeft - 16, behavior: "smooth" });
  }, [active]);

  return (
    <div ref={bar} className="scroll-x -mx-4 mt-2 flex gap-1.5 px-4" role="navigation" aria-label="Trip sections">
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          data-id={s.id}
          aria-current={active === s.id ? "true" : undefined}
          onClick={() => {
            setActive(s.id);
            document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
          className={`chip min-h-[2.1rem] shrink-0 px-3.5 text-[0.85rem] ${active === s.id ? "bg-text text-bg" : "bg-surface-2 text-text"}`}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
