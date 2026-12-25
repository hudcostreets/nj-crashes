/** D1 rows read by one request, summed over its queries (`meta.rows_read`). D1 bills rows read, and a query whose plan
 *  looks indexed can still read the whole table (`specs/d1-rows-read.md`), so the API reports this per request: the
 *  `X-D1-Rows-Read` header, a log line past a threshold, and the rows-read budget tests (`api/test/`). */
export class RowsRead {
	total = 0
	queries: { sql: string; rows_read: number }[] = []

	add(sql: string, rowsRead: number | undefined) {
		const n = rowsRead ?? 0
		this.total += n
		this.queries.push({ sql, rows_read: n })
	}

	/** `db`, with every statement's `all()` / `first()` / `run()` counted. `first()` runs as `all()`: D1 runs the whole
	 *  query either way, and only `all()` returns `meta`. */
	wrap(db: D1Database): D1Database {
		const meter = this
		const wrapStmt = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => new Proxy(stmt, {
			get(target, prop) {
				if (prop === "bind") return (...values: unknown[]) => wrapStmt(target.bind(...values), sql)
				if (prop === "all" || prop === "run") {
					return async () => {
						const result = await target[prop]()
						meter.add(sql, result.meta.rows_read)
						return result
					}
				}
				if (prop === "first") {
					return async (column?: string) => {
						const result = await target.all<Record<string, unknown>>()
						meter.add(sql, result.meta.rows_read)
						const row = result.results[0] ?? null
						return column === undefined ? row : row?.[column] ?? null
					}
				}
				const value = Reflect.get(target, prop)
				return typeof value === "function" ? value.bind(target) : value
			},
		})
		return new Proxy(db, {
			get(target, prop) {
				if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql), sql)
				const value = Reflect.get(target, prop)
				return typeof value === "function" ? value.bind(target) : value
			},
		})
	}
}
