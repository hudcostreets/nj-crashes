/** Point-in-polygon / coverage helpers for county (and muni) boundary features. */
import type { Feature } from "geojson"
import type { Bbox } from "./v2"

/** `[w, s, e, n]` of a (Multi)Polygon feature. */
export function featureBbox(f: Feature): Bbox {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
    const visit = (c: unknown): void => {
        if (!Array.isArray(c)) return
        if (typeof c[0] === "number") {
            const [x, y] = c as number[]
            if (x < w) w = x
            if (x > e) e = x
            if (y < s) s = y
            if (y > n) n = y
        } else c.forEach(visit)
    }
    const g = f.geometry
    if (g && "coordinates" in g) visit(g.coordinates)
    return [w, s, e, n]
}

export function bboxesIntersect([w, s, e, n]: Bbox, [w2, s2, e2, n2]: Bbox): boolean {
    return w <= e2 && w2 <= e && s <= n2 && s2 <= n
}

/** Samples per side of the grid `viewCoverage` tests against the polygon. */
export const COVER_GRID = 12

/** Fraction of `view` inside `f` (polygon, not bbox: a muni's bbox takes in rivers and neighbors),
 *  from a `COVER_GRID`² grid of cell-center samples. */
export function viewCoverage(f: Feature, view: Bbox, grid = COVER_GRID): number {
    const [w, s, e, n] = view
    if (e <= w || n <= s) return 0
    const bbox = cachedFeatureBbox(f)
    if (!bboxesIntersect(bbox, view)) return 0
    let hits = 0
    for (let i = 0; i < grid; i++) {
        const x = w + (e - w) * (i + 0.5) / grid
        for (let j = 0; j < grid; j++) {
            const y = s + (n - s) * (j + 0.5) / grid
            if (featureContains(f, [x, y])) hits++
        }
    }
    return hits / (grid * grid)
}

const bboxCache = new WeakMap<Feature, Bbox>()

/** `featureBbox`, memoized per feature. */
export function cachedFeatureBbox(f: Feature): Bbox {
    let bbox = bboxCache.get(f)
    if (!bbox) { bbox = featureBbox(f); bboxCache.set(f, bbox) }
    return bbox
}

/** Even-odd ray cast over every ring of a (Multi)Polygon, so holes (e.g. a doughnut-hole muni
 *  inside its surrounding township) are excluded. */
function inRings(rings: number[][][], x: number, y: number): boolean {
    let inside = false
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j]
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
        }
    }
    return inside
}

export function featureContains(f: Feature, [x, y]: [number, number]): boolean {
    const g = f.geometry
    if (g?.type === "Polygon") return inRings(g.coordinates, x, y)
    if (g?.type === "MultiPolygon") return g.coordinates.some(p => inRings(p, x, y))
    return false
}
