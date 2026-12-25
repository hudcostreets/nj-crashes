/** Rows-read budgets per route and scope (`specs/d1-rows-read.md` step 4). D1 bills rows read, and a plan can look
 *  indexed while reading the whole table (the forced `dt_severity` on counts read every crash per request), so each
 *  test runs a page's real request against production's schema, filled with synthetic rows (`seed.ts`), and checks
 *  both the answer and the rows read (`X-D1-Rows-Read`). Budgets follow from each query's plan: the rows its index
 *  walk must read, plus one row per range to see it has ended. D1 also counts each row that goes through a sort, so a
 *  query whose ORDER BY its index can't serve reads its rows twice. */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { getPlatformProxy } from "wrangler"
import { Env, handle } from "../src/index"
import { BIG, Crash, Data, generate, N_CRASHES, N_NJSP, seed, TINY } from "./seed"

let env: Env
let dispose: () => Promise<void>
const data: Data = generate()

beforeAll(async () => {
	const proxy = await getPlatformProxy<Env>({ configPath: "wrangler.toml", persist: false })
	env = proxy.env
	dispose = proxy.dispose
	await seed(env, data)
}, 300_000)

afterAll(async () => {
	await dispose?.()
})

async function get(path: string): Promise<{ body: unknown; rowsRead: number }> {
	const res = await handle(new Request(`http://api.test${path}`), env)
	expect(res.status).toBe(200)
	return { body: await res.json(), rowsRead: Number(res.headers.get("X-D1-Rows-Read")) }
}

type Scope = { name: string; cc?: number; mc?: number }
const SCOPES: Scope[] = [
	{ name: "state" },
	{ name: "county", cc: BIG.cc },
	{ name: "big town", ...BIG },
	{ name: "tiny town", ...TINY },
]
const inScope = ({ cc, mc }: Scope) => (c: { cc: number; mc: number }) => (cc === undefined || c.cc === cc) && (mc === undefined || c.mc === mc)
const query = (params: Record<string, string | number | undefined>) =>
	new URLSearchParams(Object.entries(params).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString()
const injuryOrFatal = (c: Crash) => c.severity !== "p"
const byDtDesc = (a: { dt: string }, b: { dt: string }) => a.dt < b.dt ? 1 : a.dt > b.dt ? -1 : 0

/** The page's default `before`: the day after the data's end. */
const BEFORE = "2026-01-01"
const LIMIT = 10

describe("/njdot/crashes: a page of injury and fatal crashes, newest first", () => {
	for (const scope of SCOPES) {
		for (const offset of [0, 490]) {
			it(`${scope.name}, offset ${offset}`, async () => {
				const { body, rowsRead } = await get(`/njdot/crashes?${query({ cc: scope.cc, mc: scope.mc, before: BEFORE, limit: LIMIT, offset })}`)
				const matches = data.crashes.filter(c => inScope(scope)(c) && injuryOrFatal(c) && c.dt <= BEFORE).sort(byDtDesc)
				expect((body as Crash[]).map(c => c.id)).toEqual(matches.slice(offset, offset + LIMIT).map(c => c.id))
				const want = offset + LIMIT
				let budget: number
				if (scope.mc !== undefined) {
					// `cc_mc_severity_dt`: newest first within each severity, stopping once it has `want` of them, then the
					// two merged by a sort.
					const n = (s: string) => Math.min(want, matches.filter(c => c.severity === s).length)
					budget = n("i") + n("f") + Math.min(want, matches.length) + 8
				} else {
					// `dt_severity`: every crash newest first (any severity, any place) until `want` match.
					const all = data.crashes.filter(c => c.dt <= BEFORE).sort(byDtDesc)
					const last = matches[Math.min(want, matches.length) - 1]
					budget = all.findIndex(c => c.id === last.id) + 1 + 4
				}
				expect(rowsRead).toBeLessThanOrEqual(budget)
			})
		}
	}
})

describe("/njdot/crashes/count", () => {
	for (const scope of SCOPES) {
		it(`${scope.name}, everything before the data's end`, async () => {
			const { body, rowsRead } = await get(`/njdot/crashes/count?${query({ cc: scope.cc, mc: scope.mc, before: BEFORE })}`)
			const scoped = data.crashes.filter(inScope(scope))
			expect(body).toEqual([{ total: scoped.filter(c => injuryOrFatal(c) && c.dt <= BEFORE).length }])
			// A town's count reads its injury and fatal crashes from `cc_mc_severity_dt`; a county's, all of its crashes
			// (`cc=?` is the index's only usable prefix); the state's, every crash. The page doesn't ask for the last two
			// (its totals come from static monthly counts); forcing `dt_severity` made every scope read every crash.
			const budget = (scope.mc !== undefined ? scoped.filter(injuryOrFatal).length : scoped.length) + 4
			expect(rowsRead).toBeLessThanOrEqual(budget)
		})
		it(`${scope.name}, the first half of a month (what the page asks for a date it's given)`, async () => {
			const [after, before] = ["2019-06-01", "2019-06-16"]
			const { body, rowsRead } = await get(`/njdot/crashes/count?${query({ cc: scope.cc, mc: scope.mc, after, before })}`)
			const inWindow = (c: Crash) => c.dt >= after && c.dt <= before
			expect(body).toEqual([{ total: data.crashes.filter(c => inScope(scope)(c) && injuryOrFatal(c) && inWindow(c)).length }])
			// A town reads its injury and fatal crashes in the window; a county or the state, every crash in the window.
			const budget = scope.mc !== undefined
				? data.crashes.filter(c => inScope(scope)(c) && injuryOrFatal(c) && inWindow(c)).length + 4
				: data.crashes.filter(inWindow).length + 4
			expect(rowsRead).toBeLessThanOrEqual(budget)
		})
	}
})

describe("/njdot/crash: one crash, with its vehicles and people", () => {
	it("a crash in the big town reads that crash, not the town's", async () => {
		const crash = data.crashes.find(c => c.cc === BIG.cc && c.mc === BIG.mc && c.id <= 5_000)!
		const { body, rowsRead } = await get(`/njdot/crash?${query({ year: crash.year, cc: crash.cc, mc: crash.mc, case: crash.case })}`)
		const { vehicles, occupants, pedestrians } = body as { crash: Crash; vehicles: unknown[]; occupants: unknown[]; pedestrians: unknown[] }
		const people = (rows: { crash_id: number }[]) => rows.filter(r => r.crash_id === crash.id).length
		expect((body as { crash: Crash }).crash.id).toEqual(crash.id)
		expect([vehicles.length, occupants.length, pedestrians.length]).toEqual([people(data.vehicles), people(data.occupants), people(data.pedestrians)])
		// Each of the four lookups reads its matches, sorts them, and reads one row past them.
		const lookup = (n: number) => 2 * n + 2
		expect(rowsRead).toBeLessThanOrEqual(lookup(1) + lookup(vehicles.length) + lookup(occupants.length) + lookup(pedestrians.length))
	})
})

describe("/njdot/{vehicles,occupants,pedestrians}?crash_ids=", () => {
	const ids = [3, 50, 51, 400, 1_234, 4_999]
	for (const [table, rows] of [["vehicles", data.vehicles], ["occupants", data.occupants], ["pedestrians", data.pedestrians]] as const) {
		it(table, async () => {
			const { rowsRead } = await get(`/njdot/${table}?crash_ids=${ids.join(",")}`)
			const matches = (rows as { crash_id: number }[]).filter(r => ids.includes(r.crash_id)).length
			// Per id: its rows, one past them, and the id itself (SQLite steps through the IN list); occupants and
			// pedestrians also sort their rows.
			expect(rowsRead).toBeLessThanOrEqual((table === "vehicles" ? 1 : 2) * matches + 2 * ids.length)
		})
	}
})

describe("/njdot/year-stats, /njdot/victim-severity", () => {
	for (const path of ["/njdot/year-stats", "/njdot/victim-severity"]) {
		for (const scope of SCOPES.slice(0, 3)) {
			it(`${path}, ${scope.name}`, async () => {
				const { body, rowsRead } = await get(`${path}?${query({ cc: scope.cc, mc: scope.mc })}`)
				const n = scope.mc !== undefined ? data.cmyc[`${scope.cc}-${scope.mc}`] : scope.cc !== undefined ? data.cyc[scope.cc] : data.yc
				expect((body as unknown[]).length).toEqual(n)
				// The scope's rows, read and sorted (`ORDER BY y, condition` in mixed directions).
				expect(rowsRead).toBeLessThanOrEqual(2 * n + 2)
			})
		}
	}
})

describe("/njsp/crashes, /njsp/crashes/count", () => {
	for (const scope of SCOPES) {
		const scoped = () => data.njsp.filter(inScope(scope))
		it(`list, ${scope.name}`, async () => {
			const { body, rowsRead } = await get(`/njsp/crashes?${query({ cc: scope.cc, mc: scope.mc, limit: LIMIT, offset: 0 })}`)
			expect((body as { id: number }[]).map(c => c.id)).toEqual(scoped().sort(byDtDesc).slice(0, LIMIT).map(c => c.id))
			// A town or the state walks `cc_mc_dt` / `dt` newest first; a county reads and sorts its crashes (`cc=?` is
			// the only usable prefix).
			const budget = scope.cc !== undefined && scope.mc === undefined ? 2 * scoped().length + 4 : LIMIT + 2
			expect(rowsRead).toBeLessThanOrEqual(budget)
		})
		it(`count, ${scope.name}`, async () => {
			const { body, rowsRead } = await get(`/njsp/crashes/count?${query({ cc: scope.cc, mc: scope.mc })}`)
			expect(body).toEqual([{ total: scoped().length }])
			expect(rowsRead).toBeLessThanOrEqual(scoped().length + 2)
		})
	}
})

it("the synthetic state has the shape the budgets rely on", () => {
	const county = data.crashes.filter(c => c.cc === BIG.cc).length
	const big = data.crashes.filter(inScope({ name: "", ...BIG })).length
	const tiny = data.crashes.filter(inScope({ name: "", ...TINY })).length
	expect([data.crashes.length, data.njsp.length]).toEqual([N_CRASHES, N_NJSP])
	expect(county / N_CRASHES).toBeGreaterThan(0.06)
	expect(big / county).toBeGreaterThan(0.2)
	expect(tiny).toBeGreaterThan(10)
	expect(tiny / N_CRASHES).toBeLessThan(0.001)
})
