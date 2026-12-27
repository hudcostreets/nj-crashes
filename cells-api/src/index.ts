/** Cloudflare Worker entrypoint for `crashes-cells-api`.
 *
 *  Endpoints:
 *    GET /v1/cells?res=N[&cells=<s2 tokens>][&years=Y0-Y1][&severities=fip][&polygon=lon,lat,...|&bbox=w,s,e,n]
 *    GET /v1/manifest                   # the cached manifest (`year_range` is part of the public interface)
 *    GET /healthz
 *
 *  The `cells` param lists the S2 shard cells the client wants; omitted, it
 *  is every shard (the manifest's `shard_cells`: NJ is two l4 cells).
 *  `polygon` (or `bbox`, a rectangle) is what narrows a response to the
 *  viewport. `/v1/cells` and the manifest's `year_range` are used by other
 *  sites (cars.dont.fit): see "Using the data elsewhere" in the README
 *  before renaming or removing a parameter or field. Responses are cached on the client by URL —
 *  pan within already-fetched shards = no worker calls.
 *  Caching: the response carries an ETag derived from the request params
 *  + the manifest's `data_version` (+ D1's `_metadata.source_md5`). A push
 *  that activates a new build (`manifest.json`, re-read each minute) or a
 *  D1 import changes it → invalidates. Browser TTL 1h + 24h
 *  stale-while-revalidate; edge copy a week (its key embeds the version).
 */
import { R2Store } from "@rdub/file-tree/stores/r2"
import { createHandlers } from "@rdub/file-tree/server"
import { CAPABILITIES, cellsCacheKey, handleCellsRequest, HttpError, parseCellsRequest } from "./cells"
import { Timing } from "./timing"
import { loadD1Version, loadManifest, servingVersion } from "./manifest"
import { handleGet, handleList, handleZipEntries, handleZipEntry } from "./raw"
import { insertVote, listVotes, requireWriteAuth, updateVote } from "./tune"

/** The last year whose NJ DOT data is final, in `/v1/manifest` as `final_through`. 2001–2023 come from NJDOT's
 *  published annual tables; later years from its newer system (AASHTOWare), still revised as late reports and fatal
 *  reclassifications arrive. */
const FINAL_THROUGH = 2023

interface Env {
    CELLS_BUCKET: R2Bucket
    CORS_ORIGIN: string
    CELLS_PREFIX: string
    /** Per-cell rollup (counts + labels + packed per-year counts `by_year`),
     *  `cells_s2_l{level}`. Serves any year range (tables without `by_year`:
     *  all-years only); a missing binding or any D1 error falls through to
     *  the R2 parquet pyramid. See specs/cells-d1-years.md. */
    CELLS_S2_DB?: D1Database
    /** Picker-tuning preference votes (`/v1/tune/votes`, see `tune.ts`).
     *  Optional so a deploy without the binding still serves cells. */
    TUNE_DB?: D1Database
    /** Bearer credential required to write votes. Unset ⇒ writes are
     *  refused (fail closed). Set via `wrangler secret put TUNE_TOKEN`. */
    TUNE_TOKEN?: string
}

function corsHeaders(env: Env, extra: HeadersInit = {}): HeadersInit {
    return {
        "Access-Control-Allow-Origin": env.CORS_ORIGIN ?? "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS, POST, PATCH",
        "Access-Control-Allow-Headers": "Content-Type, If-None-Match, Range, Authorization",
        // Browsers strip non-safelisted response headers from JS
        // unless explicitly exposed. The text/CSV viewers parse
        // `Content-Range` to learn total file size from a 1-byte
        // range probe; without this, `fetchSize` throws.
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, ETag, Content-Disposition, Server-Timing",
        // Without this, cross-origin Resource Timing entries report 0
        // for `encodedBodySize`/`transferSize` — `/tune/ab` records
        // wire bytes per fetch (see `useCellsApi.getWireBytes`).
        "Timing-Allow-Origin": "*",
        "Content-Type": "application/json",
        ...extra,
    }
}

/** Merge CORS headers onto a response that already has its own
 *  Content-Type / Content-Range / etc. from `handleGet`/`handleZipEntry`. */
function applyCors(headers: Headers, env: Env): void {
    headers.set("Access-Control-Allow-Origin", env.CORS_ORIGIN ?? "*")
    headers.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, ETag, Content-Disposition")
    headers.set("Timing-Allow-Origin", "*")
}

async function etagFor(req: Request, dataVersion: string): Promise<string> {
    const url = new URL(req.url)
    const buf = new TextEncoder().encode(`${url.pathname}?${url.searchParams}|${dataVersion}`)
    const digest = await crypto.subtle.digest("SHA-1", buf)
    const hex = Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, "0")).join("")
    return `"${hex.slice(0, 16)}"`
}

/** Browser-facing `Cache-Control` for `/v1/cells` (unchanged). */
const CELLS_BROWSER_CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=86400"
/** Edge-cache copy's TTL: a week. Safe because the key embeds `data_version`. */
const CELLS_EDGE_CACHE_CONTROL = "public, max-age=604800"

function jsonReplacer(_key: string, value: unknown): unknown {
    return typeof value === "bigint" ? value.toString() : value
}

export default {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        const url = new URL(request.url)
        const { pathname } = url

        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders(env) })
        }
        // `/v1/tune/votes` is the one writable surface (POST a vote,
        // PATCH a verdict); everything else is read-only.
        const isTuneWrite = pathname.startsWith("/v1/tune/votes")
            && (request.method === "POST" || request.method === "PATCH")
        if (request.method !== "GET" && request.method !== "HEAD" && !isTuneWrite) {
            return new Response("method not allowed", { status: 405, headers: corsHeaders(env) })
        }

        try {
            if (isTuneWrite) {
                requireWriteAuth(request, env.TUNE_TOKEN)
                const body = await request.json()
                // PATCH /v1/tune/votes/<id> — POST /v1/tune/votes appends.
                const idPart = pathname.slice("/v1/tune/votes".length).replace(/^\//, "")
                if (request.method === "PATCH") {
                    const id = parseInt(idPart, 10)
                    if (isNaN(id)) throw new HttpError(400, "PATCH requires /v1/tune/votes/<id>")
                    return new Response(JSON.stringify(await updateVote(env.TUNE_DB, id, body)), {
                        headers: corsHeaders(env),
                    })
                }
                // Voter identity is NULL until $oa/auth lands; a token
                // write is by definition the local admin.
                return new Response(JSON.stringify(await insertVote(env.TUNE_DB, body, null)), {
                    headers: corsHeaders(env),
                })
            }
            if (pathname === "/v1/tune/votes") {
                return new Response(JSON.stringify(await listVotes(env.TUNE_DB, url)), {
                    headers: corsHeaders(env, { "Cache-Control": "no-store" }),
                })
            }
            // HEAD is allowed for `/v1/raw/get` (hyparquet's
            // asyncBufferFromUrl probes file size via HEAD before
            // issuing range reads). For other endpoints HEAD is
            // rejected — callers should issue GETs.
            if (request.method === "HEAD") {
                if (pathname !== "/v1/raw/get") {
                    return new Response("HEAD not supported on this endpoint", {
                        status: 405, headers: corsHeaders(env),
                    })
                }
                const resp = await handleGet(env.CELLS_BUCKET, url, request)
                const headers = new Headers(resp.headers)
                applyCors(headers, env)
                return new Response(null, { status: resp.status, headers })
            }
            if (pathname === "/healthz") {
                return new Response("ok", { headers: corsHeaders(env, { "Content-Type": "text/plain" }) })
            }
            const prefix = env.CELLS_PREFIX || "cells"
            if (pathname === "/v1/manifest") {
                const m = await loadManifest(env.CELLS_BUCKET, prefix)
                // The slim manifest no longer carries per-combo `shard_cells`
                // (the worker reads shards with `missingOk`, so it needs no
                // existence set). This projection is now defensive: it drops
                // the arrays if a legacy 9 MB manifest is still in R2 during
                // rollout. The top-level `shard_cells` (34 r4 cells, ~600 B)
                // stays — the client uses it to NJ-clip `polygonToCells`.
                const out = {
                    ...m,
                    capabilities: CAPABILITIES,
                    final_through: FINAL_THROUGH,
                    pyramid_combos: (m.pyramid_combos ?? []).map(c => ({
                        shard_res: c.shard_res,
                        data_res: c.data_res,
                        shard_count: c.shard_count ?? c.shard_cells?.length,
                        row_count: c.row_count,
                        byte_size: c.byte_size,
                    })),
                }
                return new Response(JSON.stringify(out, jsonReplacer), { headers: corsHeaders(env) })
            }
            if (pathname === "/v1/cells") {
                const t0 = Date.now()
                const timing = new Timing()
                const db = env.CELLS_S2_DB
                const [manifest, d1v] = await timing.time("manifest", () => Promise.all([
                    loadManifest(env.CELLS_BUCKET, prefix),
                    loadD1Version(db),
                ]))
                // After the manifest: `cells` defaults to its shards
                const cellsReq = parseCellsRequest(url, manifest.shard_cells)
                const version = servingVersion(manifest, d1v)
                const tag = await etagFor(request, version)
                if (request.headers.get("If-None-Match") === tag) {
                    return new Response(null, { status: 304, headers: corsHeaders(env, { ETag: tag }) })
                }
                // Edge cache (`caches.default`, per colo). A Worker's own
                // responses never enter CF's CDN cache — `Cache-Control` on
                // them only reaches the browser — so before this, every pan,
                // year toggle, or second visitor to the same snapped viewport
                // re-ran the full R2 read (measured 2026-09-28: the same URL
                // 3× in a row = 1.6-1.8 s each). Keyed on the canonical
                // (param-sorted) URL + `data_version` (+ D1 stamp), so a
                // cutover or D1 import invalidates by construction. `caches` is absent under
                // `wrangler dev --local` / vitest; skip there.
                const cache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined
                const cacheKey = new Request(cellsCacheKey(url, version), { method: "GET" })
                if (cache) {
                    const hit = await timing.time("cache_lookup", () => cache.match(cacheKey))
                    if (hit) {
                        timing.note("cache", "hit")
                        timing.add("total", Date.now() - t0)
                        const headers = new Headers(hit.headers)
                        headers.set("Server-Timing", timing.header())
                        headers.set("Cache-Control", CELLS_BROWSER_CACHE_CONTROL)
                        return new Response(hit.body, { status: hit.status, headers })
                    }
                    timing.note("cache", "miss")
                }
                const body = await handleCellsRequest(env.CELLS_BUCKET, prefix, cellsReq, db, timing, manifest)
                const ts = Date.now()
                const json = JSON.stringify(body, jsonReplacer)
                timing.add("serialize", Date.now() - ts)
                timing.count("json_bytes", json.length)
                if (cache) {
                    // Stored copy: long TTL (the key embeds `data_version`).
                    ctx.waitUntil(cache.put(cacheKey, new Response(json, {
                        headers: corsHeaders(env, { ETag: tag, "Cache-Control": CELLS_EDGE_CACHE_CONTROL }),
                    })))
                }
                timing.add("total", Date.now() - t0)
                return new Response(json, {
                    headers: corsHeaders(env, {
                        ETag: tag,
                        "Cache-Control": CELLS_BROWSER_CACHE_CONTROL,
                        "Server-Timing": timing.header(),
                    }),
                })
            }
            if (pathname === "/v1/raw/list") {
                const body = await handleList(env.CELLS_BUCKET, url)
                return new Response(JSON.stringify(body), {
                    headers: corsHeaders(env, {
                        "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
                    }),
                })
            }
            if (pathname === "/v1/raw/zip-entries") {
                const body = await handleZipEntries(env.CELLS_BUCKET, url)
                return new Response(JSON.stringify(body), {
                    headers: corsHeaders(env, {
                        "Cache-Control": "public, max-age=86400, immutable",
                    }),
                })
            }
            if (pathname === "/v1/raw/get") {
                const resp = await handleGet(env.CELLS_BUCKET, url, request)
                // handleGet sets its own Content-Type; merge CORS only.
                const headers = new Headers(resp.headers)
                applyCors(headers, env)
                return new Response(resp.body, { status: resp.status, headers })
            }
            if (pathname === "/v1/raw/zip-entry") {
                const resp = await handleZipEntry(env.CELLS_BUCKET, url)
                const headers = new Headers(resp.headers)
                applyCors(headers, env)
                return new Response(resp.body, { status: resp.status, headers })
            }
            // `/v1/files/*` — generic file-tree endpoints via @rdub/file-tree.
            // Parallel to `/v1/raw/*` for now; once @rdub/file-tree gains
            // zip/parquet support, `/v1/raw/*` can fold into this.
            if (pathname.startsWith("/v1/files/")) {
                const handlers = createHandlers(
                    R2Store(env.CELLS_BUCKET, { prefixes: ["raw/"] }),
                    { basePath: "/v1/files", corsOrigin: env.CORS_ORIGIN ?? "*" },
                )
                const resp = await handlers.handle(request)
                if (resp) {
                    const headers = new Headers(resp.headers)
                    applyCors(headers, env)
                    return new Response(resp.body, { status: resp.status, headers })
                }
            }
            return new Response("not found", { status: 404, headers: corsHeaders(env) })
        } catch (e) {
            if (e instanceof HttpError) {
                return new Response(JSON.stringify({ error: e.message }), {
                    status: e.status, headers: corsHeaders(env),
                })
            }
            console.error(`${request.method} ${url.pathname}${url.search}:`, e)
            return new Response(JSON.stringify({ error: "internal error" }), {
                status: 500, headers: corsHeaders(env),
            })
        }
    },
}
