# finn-lytics – architecture & team contract

Analytics workbench for FINN (finn.com) car-subscription offers, scraped hourly.

## Stack
- **SQLite** via Node's built-in `node:sqlite` (`lib/db.ts`), file `db/finnlytics.db` (WAL, gitignored).
- **Next.js 15 App Router** (`app/`), server components query SQLite synchronously via `all/get/run` from `@/lib/db`.
  Pages that read data must `export const dynamic = "force-dynamic"`.
- **Importer** in TypeScript run directly by Node 26 (type stripping): `node scripts/ingest.ts`.
  Code shared by importer + Next must be strip-types compatible: no enums / namespaces / parameter
  properties, relative imports WITH `.ts` extension (e.g. `import { openDb } from "../db.ts"`).
  `@/` alias works only inside Next, not in `scripts/` or `lib/ingest/`.
- **Charts**: `components/TimeChart.tsx` (recharts, client). One y-axis per chart (never dual axis);
  categorical colors `var(--series-1..8)` in fixed order; pin an entity's color via `slot`.
  Price charts use `step: true` (idealo style). Bands (min–max range) via `bands`.
- **UI primitives**: `components/ui.tsx` (PageHeader, Card, Stat, Grid, Table, Delta, Pill, link helpers).
  Formatting: locale-aware `fmt` from getI18n()/useI18n() (`lib/i18n/format.ts`); `lib/format.ts` is legacy (German only).
  Events: `describeEvent(e, t)` / `eventTypeLabel(type, t)` from `lib/events.ts`. Tailwind 4 tokens: bg-card, border-border, text-muted, text-accent,
  text-up (price up = red), text-down (price down = green).

## Raw data (read-only, never move/delete)
- `~/cars_{actor}_{YYYYMMDD_HHMMSS}.json` – full catalogue per file (`{total_results, results[], offset}`),
  actor ∈ finn-b2b-portal | ops_b2c_customerportal. The two actors' files of the same run are
  **byte-identical** – every record contains both `b2b_*` (net) and `b2c_*` (gross) prices. Store once.
- `./data/YYYYMMDD/finn_cars_[{actor}_]offset{N}_{YYYYMMDD_HHMMSS}.json` (Feb–Aug 2025, 107k files, 9.6 GB):
  same record schema, paginated 9 cars/file. Feb–Apr 2025 runs are often partial (coverage < 50 %).
- `./data/finn_cars_YYYYMMDD_HHMMSS.json`, `./cars_*_{ts}.json` (project root) – a few more.
- Files without a timestamp (`cars_finn-b2b-portal.json`) are skipped.
- Record: `id` = offer id (`brand-model-uid-color`), `uid` config id, `brand.id`, `model`, `availability`
  (units), `available_from`, `price` {msrp, b2c_6/12/18/24/…, b2b_…, `*_old` = strike-through price,
  extra_km_price, extra_500..extra_5000}, `downpayment_prices`, `product_group[]` (promo campaigns),
  `product_label.label` ('Reduziert', 'Schnell verfügbar', …), `fuel`, `cartype`, `power`, `color_list[]` …

## Database (see `lib/db.ts` SCHEMA for exact columns)
| table | grain | written by |
|---|---|---|
| files | raw file | importer |
| snapshots | hour (`ts` = 'YYYY-MM-DD HH:00' local) with coverage / complete (≥ 0.95) | importer |
| cars | offer (latest attributes, first_seen/last_seen) | importer |
| obs | snapshot × offer (prices per term b2c/b2b, min_b2c "ab"-Preis, availability, label, groups) | importer |
| events | change log (types listed in schema) | importer (timeline pass) |
| daily | day × offer, last value of day + units_out/units_in; **no interpolation** – missing days have no row and must render as gaps (`FINN_INTERPOLATE_DAYS` can re-enable) | importer (timeline pass) |
| alert_rules / alert_hits | alerting | UI (rules, read flag) / importer (hits) |
| saved_queries | workbench | UI |
| meta | key/value: `ingest_status` (JSON), `timeline_checkpoint`, `alerts_through_ts`, … | importer |

Price semantics: `b2c_*` gross monthly rate (Privatkunde), `b2b_*` net (Geschäftskunde).
Headline price = `min_b2c` (cheapest term, "ab X €/Monat"). For apples-to-apples comparisons over time
prefer a fixed term, but note coverage: in Dec 2026 only ~66 % of offers have a 12-month price,
~45 % a 6-month and ~10 % 18/24 months, so fixed-term comparisons drop offers – show the coverage. Leasing factor = monthly / msrp × 100.

Aggregates for model/brand (idealo-style): from `daily` group by day, brand[, model]:
min / avg / max of the chosen price column, count(*) offers, sum(availability) units, sum(units_out).
Beware mix effects in averages; the like-for-like price index chains per-offer day-over-day ratios.

## File ownership (agents must not edit files owned by others)
- **Foundation (lead)**: lib/db.ts, lib/format.ts, components/TimeChart.tsx, components/ui.tsx,
  app/layout.tsx, app/globals.css, docs/ARCHITECTURE.md. Need a change? Add a small helper in your own
  files instead, or report it.
- **Agent A – ingest**: lib/ingest/**, scripts/**, lib/watcher.ts, instrumentation.ts, package.json scripts.
- **Agent B – explore UI**: app/page.tsx, app/changes/**, app/cars/**, app/brands/**, lib/queries/explore.ts,
  lib/events.ts (describeEvent), components/explore/**.
- **Agent C – analytics**: app/insights/**, app/forecasts/**, lib/analytics/**, lib/forecast.ts, components/analytics/**.
- **Agent D – tools**: app/workbench/**, app/alerts/**, app/data/**, app/api/**, components/tools/**.

## Gotchas
- **Snapshot ids are NOT chronological** (history was backfilled after recent data). Never use
  `max(snapshot_id)` / `ORDER BY snapshot_id` for "latest" – order by `snapshots.ts` or use `cars.last_seen`.
- Rows from `all/get` are plain objects (safe to pass to client components); raw `db().prepare()` rows are not.
- `TimeChart` connects nulls by default; pass `connectNulls={false}` to render data gaps. The user wants
  missing data shown as **no data**, never interpolated: every missing day (and in hourly views every
  missing hour stretch > 2 h) must break the line.
- Catalogue churn is high: offers/models flap out and back in. Use `details.relisted` / `details.new_ever`
  to separate genuinely new items from relistings.
- i18n: all UI strings via `t()` (`lib/i18n/server.ts` getI18n / `lib/i18n/client.tsx` useI18n), keys per area in
  `lib/i18n/messages/<area>.ts`; metric explanations in `lib/i18n/glossary.ts` (ⓘ via `info=` props, `/glossary`).
- API errors shown in the UI: `{ error (English), code?, vars? }` → UI translates `tools.err.<code>`.
- Extra dev servers must run with `FINN_WATCH=0` so only one folder watcher exists.
