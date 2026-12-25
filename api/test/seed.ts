/** Synthetic databases for the rows-read budget tests: production's schemas (`schema/*.sql`, from
 *  `scripts/d1-schemas.py`) filled with deterministic fake rows. What matters for rows read is the shape, not the
 *  values: towns of very different sizes (Hudson County has a big one, `mc=6`, like Jersey City, and a tiny one,
 *  `mc=2`, like East Newark), most crashes property-damage only, and dates spread over 2001–2025. A plan that walks
 *  the state's crashes newest-first looking for one tiny town's, or counts the whole table, then reads far more rows
 *  than the page it returns. */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Env } from "../src/index"

export const N_CRASHES = 100_000
export const N_NJSP = 14_000
/** Crashes (ids 1..) that get vehicles, occupants and pedestrians. */
export const N_WITH_PEOPLE = 5_000
export const YEARS = [2001, 2025] as const
export const BIG = { cc: 9, mc: 6 }
export const TINY = { cc: 9, mc: 2 }
const COUNTIES = 21
const TOWNS = 12

export type Crash = { id: number; year: number; cc: number; mc: number; case: string; dt: string; severity: "f" | "i" | "p" }
export type NjspCrash = { id: number; cc: number; mc: number; dt: string; tk: number; dk: number; ok: number; pk: number; bk: number }
export type Data = {
	crashes: Crash[]
	njsp: NjspCrash[]
	vehicles: { id: number; crash_id: number; vn: number }[]
	occupants: { id: number; crash_id: number; vehicle_id: number; pos: number; condition: number }[]
	pedestrians: { id: number; crash_id: number; pn: number; condition: number; cyclist: number }[]
	/** `cmymc`'s `yc` / `cyc` / `cmyc` (yearly victims by condition, statewide / county / town). */
	yc: number
	cyc: Record<number, number>
	cmyc: Record<string, number>
}

/** mulberry32: a small seeded PRNG, so every run builds the same databases. */
function rng(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

/** Towns with their share of crashes: counties alike except Hudson (`cc=9`, about 8% of the state), towns by a Zipf
 *  law within each county, Hudson's `mc=6` the biggest and its `mc=2` about 0.03% of the state. */
function towns(): { cc: number; mc: number; w: number }[] {
	const out: { cc: number; mc: number; w: number }[] = []
	for (let cc = 1; cc <= COUNTIES; cc++) {
		const county = cc === BIG.cc ? 1.7 : 1
		const ws: Record<number, number> = {}
		for (let mc = 1; mc <= TOWNS; mc++) ws[mc] = mc ** -1.2
		if (cc === BIG.cc) {
			ws[BIG.mc] = 1
			ws[1] = 6 ** -1.2
			ws[TINY.mc] = 0.012
		}
		const sum = Object.values(ws).reduce((a, b) => a + b, 0)
		for (let mc = 1; mc <= TOWNS; mc++) out.push({ cc, mc, w: county * ws[mc] / sum })
	}
	return out
}

function sampler(rand: () => number): () => { cc: number; mc: number } {
	const ts = towns()
	const total = ts.reduce((a, t) => a + t.w, 0)
	const cum: number[] = []
	let acc = 0
	for (const t of ts) cum.push(acc += t.w / total)
	return () => {
		const u = rand()
		let lo = 0, hi = cum.length - 1
		while (lo < hi) {
			const mid = (lo + hi) >> 1
			if (cum[mid] < u) lo = mid + 1
			else hi = mid
		}
		return ts[lo]
	}
}

const pad = (n: number) => String(n).padStart(2, "0")

/** A unique `YYYY-MM-DD HH:MM:SS` in `year`, so "newest first" has no ties. */
function dtSampler(rand: () => number): (year: number) => string {
	const seen = new Set<string>()
	return (year) => {
		for (;;) {
			const dt = `${year}-${pad(1 + Math.floor(rand() * 12))}-${pad(1 + Math.floor(rand() * 28))} ${pad(Math.floor(rand() * 24))}:${pad(Math.floor(rand() * 60))}:${pad(Math.floor(rand() * 60))}`
			if (!seen.has(dt)) {
				seen.add(dt)
				return dt
			}
		}
	}
}

export function generate(): Data {
	const rand = rng(20261225)
	const town = sampler(rand)
	const dtFor = dtSampler(rand)
	const seq: Record<string, number> = {}
	const crashes: Crash[] = []
	for (let id = 1; id <= N_CRASHES; id++) {
		const { cc, mc } = town()
		const year = YEARS[0] + Math.floor(rand() * (YEARS[1] - YEARS[0] + 1))
		const u = rand()
		const severity = u < 0.003 ? "f" : u < 0.23 ? "i" : "p"
		const key = `${year}-${cc}-${mc}`
		seq[key] = (seq[key] ?? 0) + 1
		crashes.push({ id, year, cc, mc, case: `${String(year).slice(2)}-${seq[key]}`, dt: dtFor(year), severity })
	}
	const njspDt = dtSampler(rand)
	const njsp: NjspCrash[] = []
	for (let id = 1; id <= N_NJSP; id++) {
		const { cc, mc } = town()
		const year = 2001 + Math.floor(rand() * 26)
		const type = Math.floor(rand() * 4)
		njsp.push({ id, cc, mc, dt: njspDt(year), tk: 1, dk: +(type === 0), ok: +(type === 1), pk: +(type === 2), bk: +(type === 3) })
	}
	const vehicles: Data["vehicles"] = []
	const occupants: Data["occupants"] = []
	const pedestrians: Data["pedestrians"] = []
	for (let crash_id = 1; crash_id <= N_WITH_PEOPLE; crash_id++) {
		const nv = 1 + Math.floor(rand() * 3)
		for (let vn = 1; vn <= nv; vn++) {
			const vehicle_id = vehicles.length + 1
			vehicles.push({ id: vehicle_id, crash_id, vn })
			const no = Math.floor(rand() * 4)
			for (let pos = 1; pos <= no; pos++) occupants.push({ id: occupants.length + 1, crash_id, vehicle_id, pos, condition: 1 + Math.floor(rand() * 5) })
		}
		if (rand() < 0.1) pedestrians.push({ id: pedestrians.length + 1, crash_id, pn: 1, condition: 1 + Math.floor(rand() * 5), cyclist: +(rand() < 0.3) })
	}
	const nYears = YEARS[1] - YEARS[0] + 1
	const cyc: Record<number, number> = {}
	const cmyc: Record<string, number> = {}
	for (let cc = 1; cc <= COUNTIES; cc++) {
		cyc[cc] = nYears * 5
		for (let mc = 1; mc <= TOWNS; mc++) cmyc[`${cc}-${mc}`] = nYears * 5
	}
	return { crashes, njsp, vehicles, occupants, pedestrians, yc: nYears * 5, cyc, cmyc }
}

const SCHEMA_DIR = join(dirname(fileURLToPath(import.meta.url)), "schema")

/** Production's tables and indexes, one statement at a time (`exec` splits on newlines, and some are multi-line). */
async function createSchema(db: D1Database, name: string, extra: string[]) {
	const stmts = readFileSync(join(SCHEMA_DIR, `${name}.sql`), "utf8").split(/;\n/).map(s => s.trim()).filter(Boolean)
	await db.batch([...stmts, ...extra].map(s => db.prepare(s)))
}

type Value = number | string | null
const lit = (v: Value) => v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`

/** Insert `rows` as multi-row INSERT literals of at most 200 rows (larger ones run local D1 out of memory). */
async function insert(db: D1Database, table: string, cols: string[], rows: Value[][]) {
	const head = `INSERT INTO "${table}" (${cols.map(c => `"${c}"`).join(", ")}) VALUES `
	const stmts: D1PreparedStatement[] = []
	let values: string[] = []
	let size = head.length
	for (const row of rows) {
		const v = `(${row.map(lit).join(", ")})`
		if (size + v.length + 2 > 20_000 || values.length >= 200) {
			stmts.push(db.prepare(head + values.join(", ")))
			values = []
			size = head.length
		}
		values.push(v)
		size += v.length + 2
	}
	if (values.length) stmts.push(db.prepare(head + values.join(", ")))
	for (let i = 0; i < stmts.length; i += 20) await db.batch(stmts.slice(i, i + 20))
}

/** Indexes the code relies on that production doesn't have yet. Each needs a one-off `CREATE INDEX` there; then
 *  re-run `scripts/d1-schemas.py` and drop it from here. */
export const PENDING_INDEXES: Record<string, string[]> = {
	crashes: [`CREATE INDEX year_cc_mc_case ON crashes(year, cc, mc, "case")`],
}

export async function seed(env: Env, data: Data) {
	const conditions = [1, 2, 3, 4, 5]
	const years = Array.from({ length: YEARS[1] - YEARS[0] + 1 }, (_, i) => YEARS[0] + i)
	await createSchema(env.CRASHES_DB, "crashes", PENDING_INDEXES.crashes ?? [])
	await insert(env.CRASHES_DB, "crashes", ["id", "year", "cc", "mc", "mc_dot", "case", "dt", "severity"],
		data.crashes.map(c => [c.id, c.year, c.cc, c.mc, c.mc, c.case, c.dt, c.severity]))
	await createSchema(env.VEHICLES_DB, "vehicles", PENDING_INDEXES.vehicles ?? [])
	await insert(env.VEHICLES_DB, "vehicles", ["id", "crash_id", "vn"], data.vehicles.map(v => [v.id, v.crash_id, v.vn]))
	await createSchema(env.OCCUPANTS_DB, "occupants", PENDING_INDEXES.occupants ?? [])
	await insert(env.OCCUPANTS_DB, "occupants", ["id", "crash_id", "vehicle_id", "pos", "condition"],
		data.occupants.map(o => [o.id, o.crash_id, o.vehicle_id, o.pos, o.condition]))
	await createSchema(env.PEDESTRIANS_DB, "pedestrians", PENDING_INDEXES.pedestrians ?? [])
	await insert(env.PEDESTRIANS_DB, "pedestrians", ["id", "crash_id", "pn", "condition", "cyclist"],
		data.pedestrians.map(p => [p.id, p.crash_id, p.pn, p.condition, p.cyclist]))
	await createSchema(env.CMYMC_DB, "cmymc", PENDING_INDEXES.cmymc ?? [])
	const victims = ["drivers", "passengers", "pedestrians", "cyclists", "num_crashes"]
	await insert(env.CMYMC_DB, "yc", ["y", "condition", ...victims], years.flatMap(y => conditions.map(c => [y, c, 1, 1, 1, 1, 4])))
	await insert(env.CMYMC_DB, "cyc", ["cc", "y", "condition", ...victims],
		Object.keys(data.cyc).flatMap(cc => years.flatMap(y => conditions.map(c => [+cc, y, c, 1, 1, 1, 1, 4]))))
	await insert(env.CMYMC_DB, "cmyc", ["cc", "mc", "y", "condition", ...victims],
		Object.keys(data.cmyc).flatMap(k => {
			const [cc, mc] = k.split("-").map(Number)
			return years.flatMap(y => conditions.map(c => [cc, mc, y, c, 1, 1, 1, 1, 4]))
		}))
	await createSchema(env.NJSP_CRASHES_DB, "njsp-crashes", PENDING_INDEXES["njsp-crashes"] ?? [])
	await insert(env.NJSP_CRASHES_DB, "crashes", ["id", "cc", "mc", "dt", "tk", "dk", "ok", "pk", "bk"],
		data.njsp.map(c => [c.id, c.cc, c.mc, c.dt, c.tk, c.dk, c.ok, c.pk, c.bk]))
}
