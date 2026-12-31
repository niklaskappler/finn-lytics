# finn-lytics

Analytics workbench for the FINN car-subscription catalogue, built from the hourly scrapes.

## Run
```bash
pnpm install
pnpm build && pnpm start          # http://localhost:3000  (or: pnpm dev)
```
Requires Node ≥ 24 (`node:sqlite`). While the app is running it watches `~` and `~/Finn_Data` for new
`cars_*.json` files (written by `crawler.py` via cron) and imports them automatically; files missed while
the app was down are imported on the next start. `FINN_WATCH=0` disables the watcher.

## Pages
Übersicht · Änderungen (change log) · Marken → Modell → Konfiguration → Fahrzeug (KPIs, price history
idealo-style, catalogue tree, demand / stock flows, activity) · Fahrzeuge (faceted list, price search) ·
Nicht mehr gelistet · Analysen (predefined analyses incl. down payment and a FINN revenue estimate) ·
Prognosen · SQL-Workbench · Alerts (rules, inbox, browser Web Push) · Daten & Import · Glossar.

## Data
SQLite at `db/finnlytics.db` (gitignored, never commit data). Raw JSON files are only read, never modified.
See `docs/ARCHITECTURE.md` for schema, semantics and gotchas. Key conventions:
- offers are keyed by FINN's `uid`; a configuration (FINN card) groups its colour variants
- time series use `daily_cmp` (card colours only) so they stay comparable across the colour-data start (29.12.2026)
- no interpolation: days without data are gaps ("Keine Daten"), absence while data exists is "Nicht gelistet"
- ab-price = monthly rate **without** down payment; finn.com shows the price **with** down payment
  (`dp_min_b2c`, `dp_source` = `api` delivered / `derived` reconstructed, shown with "≈")

## Maintenance
```bash
pnpm ingest                                         # import new files
pnpm ingest:full                                    # rebuild events / daily tables (~20 s)
node --no-warnings scripts/reparse-prices.ts --nas  # re-read price fields from raw files (incl. NAS)
node --no-warnings scripts/backfill-dp.ts           # reconstruct missing down-payment prices
node --no-warnings scripts/backfill-configs.ts      # regroup colour variants into configurations
```

## Development
Features land via pull requests; CI (`.github/workflows/ci.yml`) runs types, lint and a production build on
every PR and push to `main`. Locally: `pnpm check` (types + lint) and `pnpm build`.
