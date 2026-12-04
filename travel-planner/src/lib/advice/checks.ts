// Automatic heads-up checks: things worth knowing before you go, worked out from the trip's own
// fetched data. No AI, no searches, so they're always on and update after every edit.
import { localMinutes } from "@/lib/flights/routes-core";
import { fmtDate, fmtTime } from "@/lib/format";
import { parseMoney } from "@/lib/prices/extract";
import { ITEMS_PER_DAY } from "@/lib/planner/prompt";
import { findRef, type RefPlace, type TripRecord, type VersionKey } from "@/lib/planner/types";
import type { HeadsUp, StayAdvice } from "./types";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const weekday = (ymd: string) => WEEKDAYS[new Date(`${ymd}T12:00:00Z`).getUTCDay()];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** "3:00 PM" -> minutes after midnight. */
function clock(s: string | undefined): number | null {
  const m = /(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(s ?? "");
  if (!m) return null;
  let h = +m[1] % 12;
  if (/pm/i.test(m[3] ?? "")) h += 12;
  if (!m[3]) h = +m[1];
  return h * 60 + +m[2];
}

/** Hours the destination is ahead of (+) or behind (−) home, from the flight's own local times and duration. */
export function timeShiftHours(depLocal: string, arrLocal: string, durationMin: number): number | null {
  const a = localMinutes(depLocal);
  const b = localMinutes(arrLocal);
  if (a === null || b === null || !durationMin) return null;
  return Math.round((b - a - durationMin) / 60);
}

export function computeHeadsUp(trip: TripRecord, vk: VersionKey, stay?: StayAdvice | null): HeadsUp[] {
  const ds = trip.dataset;
  const v = trip.plan.versions[vk];
  const out: HeadsUp[] = [];
  const f = v.flightRef ? findRef(ds, v.flightRef) : null;
  const h = v.hotelRef ? findRef(ds, v.hotelRef) : null;
  const flight = f?.kind === "flight" ? f.item : null;
  const hotel = h?.kind === "hotel" ? h.item : null;

  // 1) Stops planned on a day the place is closed.
  for (const d of v.days) {
    const wd = weekday(d.date);
    for (const b of d.blocks)
      for (const it of b.items) {
        const r = findRef(ds, it.ref);
        if (r?.kind !== "place") continue;
        const hours = r.item.weeklyHours?.[wd];
        if (hours && /closed/i.test(hours)) {
          out.push({ id: `closed:${it.ref}:${d.date}`, severity: "action", icon: "🚫", title: `${r.item.name} is closed on ${cap(wd)}s`, detail: `It's planned for ${fmtDate(d.date)}. Move it to another day (Edit → move).` });
        }
      }
  }

  if (flight) {
    const first = flight.segments[0];
    const last = flight.segments[flight.segments.length - 1];

    // Wrong-airport trap: the flight leaves from a nearby airport, not the one you typed.
    const typed = trip.inputs.origin.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(typed) && first.from.code !== typed) {
      out.push({ id: "other-airport", severity: "action", icon: "📍", title: `This flight leaves from ${first.from.code}, not ${typed}`, detail: `${first.from.name}. Put the right airport in your calendar and check how you'll get there.` });
    }

    // Overnight flight: you land on a later date than you leave.
    const landsOn = last.to.time.slice(0, 10);
    if (landsOn > first.from.time.slice(0, 10)) {
      out.push({
        id: "next-day",
        severity: "warn",
        icon: "🌙",
        title: `You land on ${fmtDate(landsOn)}, the day after you leave`,
        detail: hotel ? `Hotel prices here start ${fmtDate(ds.startDate)}. If you don't need the room that first night, start the booking on ${fmtDate(landsOn)} and save a night.` : `Double-check dates on anything you book for arrival day.`,
      });
    }

    // 2) Landing long before hotel check-in.
    const arr = clock(last.to.time.slice(11));
    const checkIn = clock(hotel?.checkInTime);
    if (hotel && arr !== null && checkIn !== null && checkIn - arr >= 180) {
      out.push({
        id: "early-arrival",
        severity: "warn",
        icon: "🧳",
        title: `You land ${Math.round((checkIn - arr) / 60)} hours before check-in`,
        detail: `Arrival ${fmtTime(last.to.time)}, check-in at ${hotel.name} is ${hotel.checkInTime}. Ask the hotel about early check-in or bag storage.`,
      });
    }

    // 3) Jet lag, from the flight's own times.
    const shift = timeShiftHours(first.from.time, last.to.time, flight.totalDurationMin);
    if (shift !== null && Math.abs(shift) >= 5) {
      out.push({
        id: "jet-lag",
        severity: "info",
        icon: "🕐",
        title: `${ds.destination} is ${Math.abs(shift)} hours ${shift > 0 ? "ahead of" : "behind"} home`,
        detail: `Expect jet lag for the first couple of days. Keep the first full day light and get daylight early.`,
      });
    }

    // 4) Fare traps.
    if (flight.flags.some((x) => x.kind === "no_carry_on")) {
      out.push({ id: "bags", severity: "action", icon: "🎒", title: "Your fare doesn't include a full carry-on", detail: "Add the bag fee (each way, per person) before comparing with other flights. It's cheaper online than at the airport." });
    } else if (flight.flags.some((x) => x.kind === "basic_economy")) {
      out.push({ id: "basic", severity: "warn", icon: "🎟️", title: "Basic economy fare", detail: "Usually no seat choice or changes. Check the bag rules before you book." });
    }
    if (flight.split) out.push({ id: "split", severity: "action", icon: "🔀", title: `Two separate tickets via ${flight.split.hub}`, detail: flight.split.warnings[0] });
    const tight = flight.flags.find((x) => x.kind === "short_layover");
    if (tight) out.push({ id: "tight", severity: "warn", icon: "⏱", title: "Tight connection", detail: `${tight.detail}. A short delay can make you miss it.` });
  }

  // Over-packed days and a hotel that's far from everything (from the plan's own travel estimates).
  const fromHotel: number[] = [];
  v.days.forEach((d, i) => {
    const items = d.blocks.flatMap((b) => b.items);
    const travel = items.reduce((s, it) => s + (it.travel?.minutes ?? 0), 0);
    for (const it of items) if (it.travel && it.travel.fromRef === v.hotelRef && it.travel.minutes != null) fromHotel.push(it.travel.minutes);
    if (items.length >= 6 || travel >= 150) {
      out.push({
        id: `packed:${d.date}`,
        severity: "warn",
        icon: "🥵",
        title: `Day ${i + 1} is packed`,
        detail: `${items.length} stops and about ${Math.round(travel / 6) / 10} hrs getting around. Travelers' most common regret is over-scheduling; consider moving a stop.`,
      });
    }
  });
  if (hotel && fromHotel.length >= 2) {
    const avg = Math.round(fromHotel.reduce((s, x) => s + x, 0) / fromHotel.length);
    if (avg >= 35) out.push({ id: "hotel-far", severity: "warn", icon: "🏨", title: `Your hotel is about ${avg} min from where your days start`, detail: `That's ${avg * 2} min a day there and back. A pricier hotel closer in can cost less overall (see Change hotel in Edit).` });
  }

  // Booking direct: when the hotel's own site is close to the cheapest third-party price.
  const offers = hotel ? (ds.priceCheck?.hotels.find((x) => x.ref === hotel.ref)?.offers ?? []) : [];
  const cheapestOffer = offers.find((o) => o.totalUsd !== null);
  const official = offers.find((o) => o.official && o.totalUsd !== null);
  if (cheapestOffer && official && !cheapestOffer.official && official.totalUsd! - cheapestOffer.totalUsd! <= Math.max(25, cheapestOffer.totalUsd! * 0.05)) {
    out.push({ id: "book-direct", severity: "info", icon: "🤝", title: "Booking direct costs about the same", detail: `${official.seller} is only $${Math.round(official.totalUsd! - cheapestOffer.totalUsd!)} more than ${cheapestOffer.seller}. Direct bookings are easier to change or fix if something goes wrong.` });
  }

  // 5) Trip length vs what travelers recommend.
  const days = ds.dates.length;
  if (stay) {
    if (days < stay.minDays) {
      out.push({ id: "too-short", severity: "warn", icon: "📅", title: `Travelers suggest ${stay.minDays === stay.maxDays ? stay.minDays : `${stay.minDays}–${stay.maxDays}`} days; you have ${days}`, detail: "It'll be tight. Trim the list or add a day if you can." });
    } else if (days > stay.maxDays + 2) {
      out.push({ id: "too-long", severity: "info", icon: "📅", title: `You have ${days} days; travelers suggest ${stay.minDays === stay.maxDays ? stay.minDays : `${stay.minDays}–${stay.maxDays}`}`, detail: "Plenty of slack. A good trip for day trips or a second base." });
    }
  }

  // 6) Not enough fetched places to fill the days at this pace.
  const [lo] = ITEMS_PER_DAY[trip.inputs.pace].split("–").map(Number);
  const sights = ds.places.filter((p) => p.category !== "food" && p.category !== "events").length;
  if (days > 2 && sights < (days - 2) * lo) {
    out.push({ id: "thin", severity: "info", icon: "🗺️", title: "Not many sights were found for this many days", detail: `${sights} sights for ${days} days at a ${trip.inputs.pace} pace. Add trip styles, or plan day trips.` });
  }

  // 7) Weather.
  const rainy = ds.weather.filter((w) => (w.precipChance ?? 0) >= 50).length;
  if (rainy >= Math.max(2, Math.ceil(ds.weather.length / 2))) {
    out.push({ id: "rain", severity: "info", icon: "🌧️", title: `Rain likely on ${rainy} of ${ds.weather.length} days`, detail: "Pack a rain jacket and keep indoor stops handy." });
  }
  const highs = ds.weather.map((w) => w.highF).filter((x): x is number => x !== null);
  if (highs.length && Math.max(...highs) >= 90) out.push({ id: "heat", severity: "info", icon: "🥵", title: `Highs up to ${Math.round(Math.max(...highs))}°F`, detail: "Plan outdoor stops for the morning and carry water." });
  if (highs.length && Math.min(...highs) <= 40) out.push({ id: "cold", severity: "info", icon: "🧥", title: `Highs as low as ${Math.round(Math.min(...highs))}°F`, detail: "Pack layers." });

  // 8) Foreign currency (from prices the sources list).
  const currencies = new Set(
    ds.places
      .map((p: RefPlace) => (p.price.display ? parseMoney(p.price.display)?.currency : undefined))
      .filter((c): c is string => !!c && c !== "USD"),
  );
  if (currencies.size) {
    out.push({ id: "currency", severity: "info", icon: "💱", title: `Prices there are in ${[...currencies].join(", ")}`, detail: "Use a card with no foreign transaction fee and pay in the local currency when a card machine asks." });
  }

  // 9) Budget and missing prices.
  if (v.costs.overBudget) out.push({ id: "over", severity: "action", icon: "💸", title: `Over budget by $${Math.abs(Math.round(v.costs.remaining)).toLocaleString("en-US")}`, detail: "Open Smart upgrades or switch the flight or hotel to bring it down." });
  if (v.costs.unpricedItems.length && !ds.priceCheck) {
    out.push({ id: "unpriced", severity: "info", icon: "💲", title: `${v.costs.unpricedItems.length} stop${v.costs.unpricedItems.length > 1 ? "s have" : " has"} no price yet`, detail: "Tap Get real prices so the budget is complete." });
  }

  const order = { action: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}
