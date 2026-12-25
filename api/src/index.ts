/**
 * Crashes API — Cloudflare Worker with D1 bindings.
 *
 * Endpoints:
 *   GET /njdot/crashes?cc=&mc=&before=&limit=&offset=
 *   GET /njdot/crashes/count?cc=&mc=&before=&after=
 *   GET /njdot/crash?year=&cc=&mc=&case=
 *   GET /njdot/vehicles?crash_ids=1,2,3
 *   GET /njdot/occupants?crash_ids=1,2,3
 *   GET /njdot/pedestrians?crash_ids=1,2,3
 *   GET /njdot/year-stats?cc=&mc=
 *   GET /njdot/victim-severity?cc=&mc=
 *   GET /njsp/crashes?cc=&mc=&yearFrom=&yearTo=&types=&page=&limit=
 *   GET /njsp/crashes/count?cc=&mc=&yearFrom=&yearTo=&types=
 *
 * Every response carries `X-D1-Rows-Read`: the D1 rows its queries read (`rows-read.ts`).
 */

import { RowsRead } from "./rows-read"

export interface Env {
	CRASHES_DB: D1Database
	VEHICLES_DB: D1Database
	OCCUPANTS_DB: D1Database
	PEDESTRIANS_DB: D1Database
	CMYMC_DB: D1Database
	NJSP_CRASHES_DB: D1Database
	CORS_ORIGIN: string
}

function corsHeaders(env: Env): HeadersInit {
	return {
		"Access-Control-Allow-Origin": env.CORS_ORIGIN,
		"Access-Control-Allow-Methods": "GET, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type",
		"Access-Control-Expose-Headers": "X-D1-Rows-Read",
		"Content-Type": "application/json",
	}
}

function intParam(url: URL, name: string): number | null {
	const v = url.searchParams.get(name)
	if (v === null) return null
	const n = parseInt(v, 10)
	return isNaN(n) ? null : n
}

function strParam(url: URL, name: string): string | null {
	return url.searchParams.get(name)
}

/** The index for a page of NJDOT crashes, newest first. Rows read per page, measured on the full table (2001–2025):
 *  - a town: `cc_mc_severity_dt` reads a few dozen (26 for East Newark, 28 for Jersey City); walking `dt_severity`
 *    newest first until a page of the town's crashes turns up read 166k for East Newark.
 *  - a county or the state: `dt_severity` (905 for Hudson, 50 statewide). The planner's own pick for a county,
 *    `cc_mc_severity_dt` on `cc` alone, read and sorted the whole county (582k for Hudson). */
function njdotListIndex(mc: number | null): string {
	return mc !== null ? "cc_mc_severity_dt" : "dt_severity"
}

/** Build WHERE clause for NJDOT crashes (severity='i'|'f', optional cc/mc, `dt` ≤ `before`, `dt` ≥ `after`). */
function njdotWhere(cc: number | null, mc: number | null, before: string | null, after: string | null = null): { clause: string; params: unknown[] } {
	const conditions: string[] = ["(severity = ?1 OR severity = ?2)"]
	const params: unknown[] = ["i", "f"]

	if (cc !== null) {
		params.push(cc)
		conditions.push(`cc = ?${params.length}`)
		if (mc !== null) {
			params.push(mc)
			conditions.push(`mc = ?${params.length}`)
		}
	}

	if (before) {
		params.push(before)
		conditions.push(`dt <= ?${params.length}`)
	}
	if (after) {
		params.push(after)
		conditions.push(`dt >= ?${params.length}`)
	}

	return { clause: conditions.join(" AND "), params }
}

/** Build WHERE clause for NJSP crashes (optional cc/mc, optional inclusive
 *  yearFrom/yearTo bounds on `dt`, optional victim-type filter `types`).
 *
 *  `types` is a string of single-char codes — `d` (driver), `p` (passenger),
 *  `e` (pedestrian), `c` (cyclist) — matching the `nst` URL param. Each
 *  selected type adds an OR predicate on its `*k` column; the OR group is
 *  AND'd into the WHERE. Unknown chars are ignored. Empty / unset / all-4
 *  → no filter. */
const NJSP_TYPE_COLS: Record<string, string> = { d: "dk", p: "ok", e: "pk", c: "bk" }

function njspWhere(
	cc: number | null,
	mc: number | null,
	yearFrom: number | null,
	yearTo: number | null,
	types: string | null,
): { clause: string; params: unknown[] } {
	const conditions: string[] = []
	const params: unknown[] = []

	if (cc !== null) {
		params.push(cc)
		conditions.push(`cc = ?${params.length}`)
		if (mc !== null) {
			params.push(mc)
			conditions.push(`mc = ?${params.length}`)
		}
	}

	if (yearFrom !== null) {
		params.push(`${yearFrom}-01-01`)
		conditions.push(`dt >= ?${params.length}`)
	}
	if (yearTo !== null) {
		params.push(`${yearTo}-12-31`)
		conditions.push(`dt <= ?${params.length}`)
	}

	if (types) {
		const cols = Array.from(new Set(types.split("")))
			.map((c) => NJSP_TYPE_COLS[c])
			.filter((c): c is string => !!c)
		// Only filter if the user has narrowed the selection — all 4 cols
		// means "any victim", which is every fatal crash already.
		if (cols.length > 0 && cols.length < 4) {
			conditions.push(`(${cols.map((c) => `${c} > 0`).join(" OR ")})`)
		}
	}

	const clause = conditions.length ? conditions.join(" AND ") : "1=1"
	return { clause, params }
}

/** A request past this many D1 rows read is logged, with each query's count. A page's own requests read at most about
 *  25k (a month of crashes statewide, `/njdot/crashes/count?after=`). */
export const LOG_ROWS_READ = 50_000

/** Answer `request`, counting the D1 rows read (`X-D1-Rows-Read`; logged past `LOG_ROWS_READ`). */
export async function handle(request: Request, env: Env): Promise<Response> {
	const rows = new RowsRead()
	const metered: Env = {
		...env,
		CRASHES_DB: rows.wrap(env.CRASHES_DB),
		VEHICLES_DB: rows.wrap(env.VEHICLES_DB),
		OCCUPANTS_DB: rows.wrap(env.OCCUPANTS_DB),
		PEDESTRIANS_DB: rows.wrap(env.PEDESTRIANS_DB),
		CMYMC_DB: rows.wrap(env.CMYMC_DB),
		NJSP_CRASHES_DB: rows.wrap(env.NJSP_CRASHES_DB),
	}
	const response = await handleRequest(request, metered)
	response.headers.set("X-D1-Rows-Read", String(rows.total))
	if (rows.total > LOG_ROWS_READ) {
		const url = new URL(request.url)
		console.warn(JSON.stringify({ msg: "d1 rows read", path: url.pathname, search: url.search, rows_read: rows.total, queries: rows.queries }))
	}
	return response
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url)
	const path = url.pathname

	// NJDOT crashes — paginated, filtered
	if (path === "/njdot/crashes") {
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const before = strParam(url, "before")
		const limit = intParam(url, "limit") ?? 10
		const offset = intParam(url, "offset") ?? 0
		const { clause, params } = njdotWhere(cc, mc, before)
		params.push(limit, offset)
		const sql = `SELECT * FROM crashes INDEXED BY ${njdotListIndex(mc)} WHERE ${clause} ORDER BY dt DESC LIMIT ?${params.length - 1} OFFSET ?${params.length}`
		const result = await env.CRASHES_DB.prepare(sql).bind(...params).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// NJDOT crashes count
	if (path === "/njdot/crashes/count") {
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const before = strParam(url, "before")
		const after = strParam(url, "after")
		const { clause, params } = njdotWhere(cc, mc, before, after)
		// With `after` (the page counts one partial month; whole months come from static files), the same index as a
		// page of crashes: a county or the state reads the window's rows from `dt_severity`. Without it, no hint: the
		// planner counts from `cc_mc_severity_dt` alone (a covering index), reading only the scope's rows. Forcing
		// `dt_severity` for every count read every crash before `before`, i.e. the whole table.
		const hint = after ? ` INDEXED BY ${njdotListIndex(mc)}` : ""
		const sql = `SELECT count(*) as total FROM crashes${hint} WHERE ${clause}`
		const result = await env.CRASHES_DB.prepare(sql).bind(...params).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// NJDOT single crash by natural PK (year, cc, mc, case) — joins V/O/P
	// in one round-trip. `case` is URL-decoded by the URL parser.
	if (path === "/njdot/crash") {
		const year = intParam(url, "year")
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const caseStr = strParam(url, "case")
		if (year === null || cc === null || mc === null || !caseStr) {
			return Response.json({ error: "year, cc, mc, case all required" }, { status: 400, headers: corsHeaders(env) })
		}
		// `ORDER BY id`: a few (year, cc, mc, case) repeat (Princeton Boro/Twp; AASHTO case numbers reused within a year)
		const crashSql = `SELECT * FROM crashes WHERE year = ?1 AND cc = ?2 AND mc = ?3 AND "case" = ?4 ORDER BY id LIMIT 1`
		const crash = await env.CRASHES_DB.prepare(crashSql).bind(year, cc, mc, caseStr).first()
		if (!crash) {
			return Response.json({ error: "not found" }, { status: 404, headers: corsHeaders(env) })
		}
		const id = (crash as { id: number }).id
		const [vehicles, occupants, pedestrians] = await Promise.all([
			env.VEHICLES_DB.prepare(
				"SELECT id, crash_id, vn, make, model, vy, color, type, damage, damage_loc, impact_loc, departure, dir, hit_run FROM vehicles WHERE crash_id = ?1 ORDER BY vn",
			).bind(id).all().then(r => r.results),
			env.OCCUPANTS_DB.prepare(
				"SELECT crash_id, vehicle_id, pos, condition, eject, age, sex, inj_loc, inj_type FROM occupants WHERE crash_id = ?1 ORDER BY vehicle_id, pos",
			).bind(id).all().then(r => r.results),
			env.PEDESTRIANS_DB.prepare(
				"SELECT crash_id, pn, condition, age, sex, inj_loc, inj_type, cyclist FROM pedestrians WHERE crash_id = ?1 ORDER BY cyclist, pn",
			).bind(id).all().then(r => r.results),
		])
		return Response.json({ crash, vehicles, occupants, pedestrians }, { headers: corsHeaders(env) })
	}

	// NJDOT vehicles/occupants/pedestrians by crash_ids
	if (path === "/njdot/vehicles" || path === "/njdot/occupants" || path === "/njdot/pedestrians") {
		const idsStr = strParam(url, "crash_ids")
		if (!idsStr) {
			return Response.json({ error: "crash_ids required" }, { status: 400, headers: corsHeaders(env) })
		}
		const ids = idsStr.split(",").map(Number).filter(n => !isNaN(n))
		if (ids.length === 0) {
			return Response.json([], { headers: corsHeaders(env) })
		}
		const placeholders = ids.map((_, i) => `?${i + 1}`).join(", ")
		const table = path.split("/").pop()!
		let columns: string
		if (table === "vehicles") {
			columns = "crash_id, damage, damage_loc, impact_loc, departure, type"
		} else if (table === "occupants") {
			columns = "crash_id, pos, condition, eject, age, sex, inj_loc, inj_type"
		} else {
			columns = "crash_id, condition, age, sex, inj_loc, inj_type, cyclist"
		}
		const db = table === "vehicles" ? env.VEHICLES_DB
			: table === "occupants" ? env.OCCUPANTS_DB
			: env.PEDESTRIANS_DB
		let extraWhere = ""
		let orderBy = ""
		if (table === "occupants") {
			extraWhere = " AND condition >= 1 AND condition < 5"
			orderBy = " ORDER BY crash_id, condition, pos"
		} else if (table === "pedestrians") {
			extraWhere = " AND condition >= 1 AND condition < 5"
			orderBy = " ORDER BY crash_id, condition, cyclist"
		}
		const sql = `SELECT ${columns} FROM ${table} WHERE crash_id IN (${placeholders})${extraWhere}${orderBy}`
		const result = await db.prepare(sql).bind(...ids).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// NJDOT year stats from cmymc.db
	if (path === "/njdot/year-stats") {
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const table = (cc ? "c" : "") + (mc ? "m" : "") + "yc"
		const conditions: string[] = []
		const params: unknown[] = []
		if (cc !== null) {
			params.push(cc)
			conditions.push(`cc = ?${params.length}`)
			if (mc !== null) {
				params.push(mc)
				conditions.push(`mc = ?${params.length}`)
			}
		}
		const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""
		const sql = `SELECT y, condition, drivers + passengers + pedestrians + cyclists as total, num_crashes FROM ${table} ${where} ORDER BY y DESC, condition ASC`
		const result = await env.CMYMC_DB.prepare(sql).bind(...params).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// NJDOT victim-severity breakdown from cmymc.db
	if (path === "/njdot/victim-severity") {
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const table = (cc ? "c" : "") + (mc ? "m" : "") + "yc"
		const conditions: string[] = []
		const params: unknown[] = []
		if (cc !== null) {
			params.push(cc)
			conditions.push(`cc = ?${params.length}`)
			if (mc !== null) {
				params.push(mc)
				conditions.push(`mc = ?${params.length}`)
			}
		}
		const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""
		const sql = `SELECT y, condition, drivers, passengers, pedestrians, cyclists, num_crashes FROM ${table} ${where} ORDER BY y ASC, condition ASC`
		const result = await env.CMYMC_DB.prepare(sql).bind(...params).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// NJSP crashes — paginated, filtered
	if (path === "/njsp/crashes") {
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const yearFrom = intParam(url, "yearFrom")
		const yearTo = intParam(url, "yearTo")
		const limit = intParam(url, "limit") ?? 10
		const offset = intParam(url, "offset") ?? 0
		const types = url.searchParams.get("types")
		const { clause, params } = njspWhere(cc, mc, yearFrom, yearTo, types)
		params.push(limit, offset)
		const sql = `SELECT * FROM crashes WHERE ${clause} ORDER BY dt DESC LIMIT ?${params.length - 1} OFFSET ?${params.length}`
		const result = await env.NJSP_CRASHES_DB.prepare(sql).bind(...params).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// NJSP crashes count
	if (path === "/njsp/crashes/count") {
		const cc = intParam(url, "cc")
		const mc = intParam(url, "mc")
		const yearFrom = intParam(url, "yearFrom")
		const yearTo = intParam(url, "yearTo")
		const types = url.searchParams.get("types")
		const { clause, params } = njspWhere(cc, mc, yearFrom, yearTo, types)
		const sql = `SELECT count(*) as total FROM crashes WHERE ${clause}`
		const result = await env.NJSP_CRASHES_DB.prepare(sql).bind(...params).all()
		return Response.json(result.results, { headers: corsHeaders(env) })
	}

	// Status: report source MD5 and import timestamp for each database
	if (path === "/status") {
		const dbs: Record<string, D1Database> = {
			crashes: env.CRASHES_DB,
			vehicles: env.VEHICLES_DB,
			occupants: env.OCCUPANTS_DB,
			pedestrians: env.PEDESTRIANS_DB,
			cmymc: env.CMYMC_DB,
			"njsp-crashes": env.NJSP_CRASHES_DB,
		}
		const status: Record<string, unknown> = {}
		for (const [name, db] of Object.entries(dbs)) {
			try {
				const r = await db.prepare("SELECT * FROM _metadata LIMIT 1").first()
				status[name] = r ?? { error: "no _metadata table" }
			} catch {
				status[name] = { error: "no _metadata table" }
			}
		}
		return Response.json(status, { headers: corsHeaders(env) })
	}

	return Response.json({ error: "Not found" }, { status: 404, headers: corsHeaders(env) })
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		if (request.method === "OPTIONS") {
			return new Response(null, { headers: corsHeaders(env) })
		}
		// Edge-cache GET responses. Crash data changes at most daily
		// (njsp-crashes / cmymc imports) or annually (njdot), so a 1h TTL
		// keeps the homepage's repeated queries off D1 after the first hit.
		//
		// Explicit `Vary: Accept-Encoding` overrides CF's default
		// `Vary: Origin` (auto-added when responses set CORS headers).
		// We send `Access-Control-Allow-Origin: *` — identical bytes per
		// Origin — so keying the cache by Origin only forks the cache
		// uselessly. Forking matters at deploy time: old per-Origin entries
		// outlive their data because each Origin's TTL clock is independent.
		const cache = caches.default
		const hit = await cache.match(request)
		if (hit) return hit
		let response: Response
		try {
			response = await handle(request, env)
		} catch (e) {
			const message = e instanceof Error ? e.message : "Internal error"
			return Response.json({ error: message }, { status: 500, headers: corsHeaders(env) })
		}
		if (request.method === "GET" && response.status === 200) {
			response.headers.set("Cache-Control", "public, max-age=3600")
			response.headers.set("Vary", "Accept-Encoding")
			ctx.waitUntil(cache.put(request, response.clone()))
		}
		return response
	},
}
