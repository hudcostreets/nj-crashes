import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { parquetRead } from "hyparquet"

export type ParquetTiming = {
    fetchMs: number
    parseMs: number
    totalMs: number
    bytes: number
}

export type ParquetResult<T> = {
    data: T[] | null
    /** The file `data` came from: while `keepPrevious` shows the last file, not `url` */
    dataUrl: string | null
    loading: boolean
    error: string | null
    timing: ParquetTiming | null
}

type Loaded<T> = { url: string, rows: T[], timing: ParquetTiming }

async function load<T>(url: string, columns: string[] | undefined): Promise<Loaded<T>> {
    const startTime = performance.now()
    const fetchStart = performance.now()
    const response = await fetch(url)
    if (!response.ok) {
        console.error(`❌ [${url}] Error: ${response.status}`)
        throw new Error(`Failed to fetch ${url}: ${response.status}`)
    }
    const buffer = await response.arrayBuffer()
    const fetchEnd = performance.now()

    const parseStart = performance.now()
    const rows: T[] = []
    await parquetRead({
        file: buffer,
        columns,
        rowFormat: 'object',  // Return rows as {col: value} objects
        onComplete: (data: unknown) => {
            if (Array.isArray(data)) {
                for (const row of data as Record<string, unknown>[]) {
                    // hyparquet reads int64 as BigInt; callers' row types say `number`
                    // (cf. DuckDB-WASM's `castBigIntToDouble`). These counts and codes
                    // stay far below 2^53.
                    for (const k in row) {
                        const v = row[k]
                        if (typeof v === 'bigint') row[k] = Number(v)
                    }
                    rows.push(row as T)
                }
            }
        },
    })
    const parseEnd = performance.now()
    const endTime = performance.now()
    console.log(
        `📊 [${url}] ${(endTime - startTime).toFixed(0)}ms total ` +
        `(${(fetchEnd - fetchStart).toFixed(0)}ms fetch, ` +
        `${(parseEnd - parseStart).toFixed(0)}ms parse) ` +
        `${(buffer.byteLength / 1024).toFixed(1)} KB, ${rows.length} rows`
    )
    return {
        url,
        rows,
        timing: {
            fetchMs: fetchEnd - fetchStart,
            parseMs: parseEnd - parseStart,
            totalMs: endTime - startTime,
            bytes: buffer.byteLength,
        },
    }
}

/**
 * Hook to load a parquet file and parse it with hyparquet (cached: a file loads once, see `queryClient`).
 *
 * @param url - URL to the parquet file (e.g., "/data/njdot/ys.parquet"); `null` loads nothing
 * @param columns - Optional list of columns to read (reads all if not specified)
 * @param keepPrevious - While another `url` loads, keep returning the last one's rows (`dataUrl` says which), so a
 *   chart can stay up instead of emptying
 */
export function useParquet<T extends Record<string, unknown>>(
    url: string | null,
    columns?: string[],
    { keepPrevious = false }: { keepPrevious?: boolean } = {},
): ParquetResult<T> {
    const query = useQuery({
        queryKey: ["parquet", url, columns?.join(",") ?? null],
        queryFn: () => load<T>(url!, columns),
        enabled: url !== null,
        placeholderData: keepPrevious ? keepPreviousData : undefined,
    })
    const error = query.error ? query.error.message : null
    return {
        data: query.data?.rows ?? null,
        dataUrl: query.data?.url ?? null,
        loading: url !== null && (query.isPending || query.isPlaceholderData),
        error,
        timing: query.data?.timing ?? null,
    }
}
