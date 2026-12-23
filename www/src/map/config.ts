/** Base URL for sharded map data (parquet + geojson).
 *
 *  Local dev: unset → falls back to `/njdot/map`, which Vite serves
 *  directly out of `www/public/njdot/map/`.
 *
 *  Prod build: `deploy-worker.sh` sets `VITE_MAP_BASE_URL=https://crashes-data.hccs.dev/njdot/map`
 *  so shards are fetched from R2 instead of bundled into the CFP deploy.
 */
export const MAP_BASE_URL = (
    (import.meta.env.VITE_MAP_BASE_URL as string | undefined) ?? "/njdot/map"
).replace(/\/+$/, "")

/** Base URL for the dynamic cells API (CFW worker reading from R2 — see
 *  `specs/cfw-cells-api.md`).
 *
 *  Local dev: defaults to the dev server's `/cells` proxy (prod's worker, or
 *  `CELLS_TARGET`; see `vite.config.ts`). Prod: set `VITE_CELLS_API_BASE` to the
 *  worker's domain. */
export const CELLS_API_BASE = (
    (import.meta.env.VITE_CELLS_API_BASE as string | undefined)
    ?? `${typeof window === "undefined" ? "http://localhost:4006" : window.location.origin}/cells`
).replace(/\/+$/, "")
