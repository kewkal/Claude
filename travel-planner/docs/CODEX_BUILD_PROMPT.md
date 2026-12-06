# Build prompt: a grounded, single-user trip planner

Paste everything below the line into Codex as the first message of a new project.

---

You are building a personal trip-planning web app for one user (me). I will use it mostly on an iPhone, added to the home screen. Work in phases, show me the plan and the list of accounts and keys I need before you write code, and wait for my go-ahead before Phase 1.

## The promise the app makes

Every fact on screen traces to a real source. The app never invents a venue, price, rating, review, opening hour or flight. Anything written by an AI model is visibly labeled "AI". Money math is done in code, never by the model. When a source has no answer, the app says so plainly instead of guessing.

Treat this as the top rule. When a feature could be richer by letting the model fill gaps, don't.

## Stack

- Next.js (App Router) with TypeScript and Tailwind, deployed on Vercel. Read the installed Next.js version's own docs before writing code; conventions change between major versions.
- Supabase Postgres through its REST API, with row-level security on and no policies, accessed only from the server with the secret key. Include an in-memory database with the same interface for local development and tests.
- One password gate for the whole app (password in an env var, signed session cookie). Read-only share links are the only public pages.
- An LLM for the three jobs listed under "What the model does". Put all model calls behind one module so the provider can be swapped in one file. Use the provider's JSON-schema structured output and keep schemas to plain types: no nullable type arrays, no numeric or string constraints. Use a boolean or an empty string for "no answer".
- Vitest for tests, with saved JSON fixtures. Tests must never touch the network: stub `fetch` to throw.

All API keys are server-side only. Nothing secret may reach the browser bundle. Add a check for this to the build.

## Data sources (only these)

1. **SerpApi** for Google Flights, Google Hotels, Google Maps, Tripadvisor, Google Events, YouTube, and plain Google Search (used with `site:reddit.com` and `site:tripadvisor.com` to find traveler discussions).
2. **Open-Meteo** for weather (forecast when the trip is close, historical averages otherwise).
3. **Arctic Shift** (`arctic-shift.photon-reddit.com`, free, no key) to read the top-level comments of Reddit threads that Google already found. Use only the comments-by-thread call; its keyword search times out on busy subreddits. Treat every failure as "no extra comments".
4. **Firecrawl** (optional key) to read one page at a time: an attraction's official site for admission prices, and the US State Department country page for entry rules.
5. **Frankfurter** (ECB reference rates, free, no key) for currency conversion.

Do not scrape any site directly from the app, and do not use the Amadeus self-service API.

## One gateway per paid source

Every SerpApi request goes through a single function that does, in order: normalize the parameters, look up a cache row, check the monthly quota, fetch, write the cache, log usage.

- Cache lifetimes per engine: flights 30 minutes, hotels 6 hours, events 1 day, places and reviews 7 days, Google Search 30 days.
- Two identical requests at the same moment share one paid call.
- Quota meter: read the real monthly limit and usage from SerpApi's account endpoint. Warn at 80%, stop at 100%, and allow a time-limited override that asks for confirmation on each call.
- Track model spend against a monthly dollar budget the same way.
- A "Search Saver" setting trims optional searches.
- Before any multi-search action, show how many uncached searches it will use.

Cache rows cannot hold null. Wrap "no result" in an object, and never cache an empty answer for long.

## Features

**Plan a trip.** Inputs: origin (any US airport, city or state), 1 to 3 destinations, fixed dates or a flexible window with a trip length, travelers, rooms, cabin, budget, trip styles (cinematic, cultural, adventure, luxury, relaxation, foodie, nightlife, romantic) and pace.

- Flights are checked first. If the typed place has no flights, retry once with its nearest airports. If there are still none, stop with a clear message and spend nothing further.
- Then fetch hotels, places per style, events on the dates, and weather into one "dataset". Give every item a short reference id (F1, H3, P12, E2).
- Produce three versions, Lean, Balanced and Splurge. Code picks the flight and hotel for each; the model arranges the days.
- A server-side validator strips anything the model returns that is not in the dataset, is duplicated, or is an event on the wrong date, and shows me what it removed.
- With more than one destination, show a side-by-side comparison first, with no model calls.

**Budget engine (pure code).** Lines for flights, lodging, activities, food, local transport and a 10% buffer. Each line carries its basis: sourced, estimate, calculated, or entered by me. Stops with no price count as $0 and are listed; I can type my own price for those.

**Trip page.** Summary with total, budget and remaining; a sticky Lean/Balanced/Splurge switcher; a jump bar to each section; day cards with weather, travel-time estimates between stops, a computed "vibe" label per day from my styles (for example "Adventure + Cinematic day"), an AI-written description of how the day will feel, and a per-day ticket total. Edit mode supports reorder, move, remove, add, swap days, regenerate one day, and change flight or hotel. Every edit is validated against the dataset and recomputes costs. Also: save, rename, duplicate, share link, print.

**Flights.**
- Search with filters and a ±3-day flexible view.
- Results open with four tiles (cheapest, fastest, best value, cheapest nonstop), then groups by number of stops with a sort control.
- "Nearby airports" is on by default: send every airport within 100 miles as one comma-separated departure id, which costs one search and catches low-cost carriers at secondary airports.
- Flag red-eyes, tight and long layovers, self-transfers, basic economy and no-carry-on fares.
- Inside a trip, the same picker changes the flight for one version only.

**Smarter routes.** Compare the cheapest single ticket with two-ticket routes through hub airports: origin to hub on one ticket, hub to destination on another. Choose hubs from where the regular itineraries connect, plus any I type. Require 3 hours between tickets, try flying in the day before when nothing connects, verify the return for the best route, and show the risks of separate tickets on every result.

**Real prices (on tap).** Hotel prices by booking site from Google Hotels property details; ticket prices from Tripadvisor; admission prices read off official sites; prices listed in other currencies converted with the rate and date shown. Update the budget and show the found prices where they belong on the page.

**Ways to save.** Tips computed from the trip's own data, plus tips from Reddit, forums and YouTube.

**Before you go.** Automatic checks computed from the trip's data with no model and no searches: a stop planned on a day it is closed, a flight leaving from a different airport than I typed, landing the day after departure, landing hours before check-in, jet lag from the flight's own times, bag-fee fares, over-packed days, a hotel far from the stops, rain or heat, foreign currency. On tap: how many days travelers recommend, airport-to-hotel options, where to stay, and entry rules.

**Hotels and Explore** tabs for standalone search, and a **Settings** page with the usage meters, value of time, meal costs by price level, and the review threshold for a "Verified" badge.

## What the model does (and nothing else)

1. Arrange dataset items into days and write short notes, a day title and a day description.
2. Extract tips, picks, areas and trip lengths from search results and Reddit comments.
3. Read an admission price off lines copied from a web page.

Verification rules, all enforced in code and unit-tested:

- A tip or pick survives only if a cited source exists and actually names it.
- "Cross-checked" means two or more different websites.
- A dollar amount stays only if a cited snippet contains it.
- A website price counts only if the quoted line is on the page and contains that number.
- A recommended trip length snaps to the nearest length a source states; if the model fails, fall back to counting the lengths mentioned in post titles.
- Notes may not contain prices or ratings; drop any sentence that does.

## iPhone requirements

- 17px base text, the system font, light and dark mode, filled inputs, cards without borders, a frosted header and bottom tab bar.
- Inputs at 16px or larger so focus does not zoom.
- Date fields must not overflow two-column layouts (iOS gives them a minimum width).
- Tap targets of at least 44px, using invisible hit-area padding where the visible control is smaller.
- Numeric keypad on number fields; no autocorrect on airport codes.
- Safe-area padding for the notch and home indicator.
- A web app manifest and Apple touch icon so "Add to Home Screen" opens it full-screen.
- Verify each page at 390px wide with no horizontal scrolling.

## How to work

- Phases: (1) scaffold, auth, database, gateway and meters; (2) flights; (3) hotels; (4) explore and places; (5) planner, budget and trip page; (6) edits, share, print; (7) on-tap features. End every phase with tests passing and a short note of what I can try.
- Write the grounding and math logic as pure functions with tests before the UI that uses it.
- Give me a setup guide in plain language: which accounts to create, which keys go where in Vercel, and the SQL to run in Supabase. Never ask me to paste a key into chat.
- After each change, tell me what you verified and what you could not verify, and separate sample-data results from live results.
- Ask before adding any data source or paid service that is not listed above.

## Definition of done

- Searching a real route shows real flights, and the total matches Google Flights for the same travelers.
- A trip builds in three versions with nothing on the page that is not in the fetched data.
- With no flights available, nothing is built and nothing further is spent.
- Every AI-written sentence is labeled, every sourced number links to its source, and every estimate says it is an estimate.
- The app is usable one-handed on an iPhone from the home screen.
