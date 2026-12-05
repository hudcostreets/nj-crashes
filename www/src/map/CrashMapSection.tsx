/** Crash-map panel — the single map implementation behind both the
 *  Home.tsx `#map` embed and the standalone full-screen `/map` route.
 *
 *  Scope (cc, mc) comes from the caller. With `fullScreen` set, it fills
 *  the viewport (the `/map` route); otherwise it's an embedded,
 *  drag-resizable panel. Either way: cells-api backend, year-range
 *  selects, severity Legend, bins controls, debug drawer.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useUrlState, viewStateParam, cleanUrl, optFloatParam, boolParam, enumParam } from "use-prms"
import { usePageFilters, YEAR_RANGE_DEFAULT } from "@/src/PageFiltersContext"
import { useCellsApi, CELLS_MAX } from "@/src/map/useCellsApi"
import { bboxRing, clippedAreaPx } from "@/src/map/areaBudget"
import type { CellsApiFilter } from "@/src/map/useCellsApi"
import { HEAT_RENDER_DEFAULT, type MapMode, type HeatRender, type ViewState } from "@/src/map/CrashMap"
import type { HeatTileFilter } from "@/src/map/useHeatTiles"
import type { StackedCell } from "@/src/map/StackedCellLayer"
import { useTheme } from "@/src/contexts/ThemeContext"
import type { Feature, FeatureCollection } from "geojson"
import { useQueries, useQuery } from "@tanstack/react-query"
import { FiMaximize2, FiMinimize2, FiHome } from "react-icons/fi"
import useSessionStorageState from "use-session-storage-state"
import { useToolboxOpen } from "@/src/map/useToolboxOpen"
import { mapChrome } from "@/src/map/mapChrome"
import { useMapActions } from "@/src/map/useMapActions"
import { useRoadSelection } from "@/src/map/roads/useRoadSelection"
import { useRoadSearch } from "@/src/map/roads/useRoadSearch"
import { RoadPanel } from "@/src/map/roads/RoadPanel"
import { HoverDrawer } from "@/src/map/roads/HoverDrawer"
import { bboxFromViewport, loadManifestV2 } from "@/src/map/v2"
import {
    AREA_FILL_NONE_ABOVE, areaFillScale, bboxesIntersect, featureAt, featureBbox, fetchCounties, fetchCounty, fetchMunis,
    outlineLabel, viewCoverage,
} from "@/src/map/boundaries"
import type { Bbox, MapManifestV2 } from "@/src/map/v2"
import { fitBoundsToView, lerpView, metersPerPixel, HEAT_C_SIGMA_PX, HEAT_C_PX_TARGET, HEAT_C_FLOOR, HEAT_C_OPACITY } from "@/src/map/CrashMap"

import { circleRadiusPx, cellPxTargetFor, pickRes as pickerPick, BINS_BUDGET, HEAT_LEGACY_MIN_CELL_PX, maxCellsFor, viewportBinsBudget } from "@/src/map/picker"
import {
    pickS2LevelForPixels, s2PickEdgeMeters,
    S2_EDGE_METERS, S2_MAX_LEVEL, S2_MIN_LEVEL, S2_PICK_MULT,
} from "@/src/map/s2"
import { DebugOverlay } from "@/src/map/DebugOverlay"
import { stableClip, type Clipped } from "@/src/map/stableClip"
import { YearSelect } from "@/src/lib/year-select"

/** Level to report when a response arrives with no picker plan attached.
 *
 *  Was `9` — an *H3 resolution* (r9 ≈ 174 m, the old statewide default)
 *  used as an S2 level after the migration, where l9 is a 15 km cell. It
 *  only ever surfaced in the debug readout, but it's the same class of
 *  units confusion that made the label gate a no-op, and if it had reached
 *  the render layer it would have drawn 7.6 km columns. */
const S2_FALLBACK_LEVEL = 12

function planRes(result: { plan?: { kind: string; res: number } | null }): number {
    return result.plan?.kind === "cell" ? result.plan.res : S2_FALLBACK_LEVEL
}

const CrashMap = lazy(() => import("@/src/map/CrashMap").then(m => ({ default: m.CrashMap })))

const STATE_BBOX: [number, number, number, number] = [-75.7, 38.9, -73.9, 41.4]

/** Statewide zoom from which hover/click drill-down targets munis instead of counties. */
const MUNI_PICK_MIN_ZOOM = 10

/** Stable `useQueries` combiner (a stable reference lets TSQ memoize the combined array). */
const combineData = <T,>(results: { data?: T }[]): (T | undefined)[] => results.map(r => r.data)

/** Approximate visible-viewport pixel dims used for the shard-selection
 *  bbox + cell-level picking. Full-screen fills the window; the embed
 *  is width-capped at 1280 and a fixed 480px tall (its real height varies
 *  with the user's drag-resize, but 480 is a fine picker midpoint). */
function viewportDims(fullScreen: boolean): [number, number] {
    if (typeof window === "undefined") return [1280, 480]
    return fullScreen
        ? [window.innerWidth, window.innerHeight]
        : [Math.min(window.innerWidth, 1280), 480]
}

/** Extract a polygon's outer ring (`[lon, lat][]`) from the first
 *  Polygon/MultiPolygon feature in a FeatureCollection. For
 *  MultiPolygon, takes the largest sub-polygon by vertex count (good
 *  proxy for a county's mainland vs. small islands). Returns undefined
 *  when nothing usable is found.
 *
 *  Used to send the active scope's admin boundary to the cells-api
 *  worker as a `polygon=` clip — drops cells whose center isn't in the
 *  county/muni so the embedded map doesn't show neighboring areas
 *  spilling out around the admin boundary. */
function extractOuterRing(fc: FeatureCollection): [number, number][] | undefined {
    const feat = fc.features[0]
    if (!feat) return undefined
    const g = feat.geometry as any
    if (g?.type === "Polygon" && Array.isArray(g.coordinates?.[0])) {
        return g.coordinates[0] as [number, number][]
    }
    if (g?.type === "MultiPolygon" && Array.isArray(g.coordinates)) {
        let largest: [number, number][] | undefined
        for (const poly of g.coordinates) {
            const ring = poly?.[0] as [number, number][] | undefined
            if (ring && (!largest || ring.length > largest.length)) largest = ring
        }
        return largest
    }
    return undefined
}

/** Per-county initial view overrides (mobile + desktop pairs, lerped by width).
 *  Keys are numeric county codes (cc). Captured from user-tuned `?llz=` URLs
 *  and used instead of `initialBounds` auto-fit for these scopes. Add entries
 *  by loading the map, dragging to the desired framing at mobile and desktop
 *  viewport widths, and copying the `?llz=` values into this table. */
const LLZ_OVERRIDES: Record<number, { mobile: ViewState; desktop: ViewState }> = {
    2: {  // Bergen (single value — good at both widths)
        mobile:  { latitude: 40.9267, longitude: -74.0606, zoom: 9.66, pitch: 45, bearing: 0 },
        desktop: { latitude: 40.9267, longitude: -74.0606, zoom: 9.66, pitch: 45, bearing: 0 },
    },
    9: {  // Hudson
        mobile:  { latitude: 40.7135, longitude: -74.0956, zoom: 10.63, pitch: 45, bearing: 0 },
        desktop: { latitude: 40.7119, longitude: -74.0936, zoom: 10.84, pitch: 45, bearing: 0 },
    },
    13: {  // Monmouth
        mobile:  { latitude: 40.1719, longitude: -74.3069, zoom: 8.65, pitch: 45, bearing: 0 },
        desktop: { latitude: 40.2188, longitude: -74.3049, zoom: 9.61, pitch: 45, bearing: 0 },
    },
}

/** Statewide initial view for the full-screen `/map` route. The
 *  `fitBoundsToView` auto-fit leaves NJ at ~45% of a tall full-screen
 *  viewport (the pitch model + padding zoom out generously) — these
 *  hand-tuned values frame NJ much tighter. Full-screen only: the short
 *  `#map` embed keeps the bbox auto-fit (height-appropriate). Re-tune by
 *  dragging to taste at mobile + desktop widths and copying `?llz=`. */
const STATEWIDE_VIEW: { mobile: ViewState; desktop: ViewState } = {
    mobile:  { latitude: 39.90, longitude: -74.60, zoom: 7.85, pitch: 45, bearing: 0 },
    desktop: { latitude: 39.9695, longitude: -74.6721, zoom: 7.18, pitch: 36, bearing: -1 },
}

/** `llz` URL param: "lat lng zoom pitch bearing" (signed-delim — `+` or
 *  `-` separates instead of `_`, so URLs read like `40.71-74.09+10.84+45+0`).
 *  Pitch/bearing optional; missing pitch falls back to 45 (the deck.gl 3D
 *  tilt default we use for crash-map embeds). Overrides the auto-fit. */
const llzParam = viewStateParam({
    default: null,
    pitchFallback: 45,
})

/** Legacy `v` URL param (parquet-backed CrashMapPage, pre-unification):
 *  `lat_lon_zoom_pitch_bearing` — underscore-separated. Migrated to the new
 *  `llz` param via `cleanUrl({ deprecated: { v: parseLegacyV } })` on mount;
 *  see the `useEffect` below. */
function parseLegacyV(raw: string): { llz?: { latitude: number; longitude: number; zoom: number; pitch: number; bearing: number } } {
    const parts = raw.split("_").map(Number)
    if (parts.length < 3 || parts.some(Number.isNaN)) return {}
    const [latitude, longitude, zoom, pitch = 45, bearing = 0] = parts
    return { llz: { latitude, longitude, zoom, pitch, bearing } }
}

// Year range is read from the page-level `<PageFiltersProvider>` (URL
// param `yr`). Both the Home embed and the fullscreen `/map` route wrap
// this component in a provider, so `usePageFilters()` is never null in
// practice.

export type Props = {
    /** County code (1-21) or null for statewide. */
    cc: number | null
    /** Municipality code (within cc) or null. */
    mc: number | null
    /** Initial / default embed height in px. User can drag-resize the
     *  bottom edge; the choice persists in SS, with a reset button to
     *  restore this default. Defaults to 600px. Ignored when `fullScreen`. */
    height?: number
    /** Optional `href` for the full-screen icon (bottom-right). Omit to hide.
     *  Ignored when `fullScreen` (the corner icon becomes a minimize button). */
    fullScreenHref?: string
    /** Geographic scope label rendered in the subtitle (e.g.
     *  "Jersey City, Hudson County"). When omitted, the subtitle is hidden. */
    scopeLabel?: string
    /** Render as a full-viewport standalone page (the `/map` route) instead
     *  of an embedded panel: fills 100vw×100vh, no drag-resize, the header
     *  becomes a top-center overlay, and the corner icon is a "back to
     *  charts" minimize button (→ `detailsHref`). */
    fullScreen?: boolean
    /** Charts-page href for the full-screen minimize button. */
    detailsHref?: string
    /** Outline-polygon click handler (geo drill-down). The full-screen
     *  `/map` route uses it to navigate statewide → county / muni, and
     *  county → muni. Receives a county or muni GeoJSON feature. */
    onOutlineClick?: (feature: any) => void
}

/** Geo + time filter state assembled by the section. `viewport`-less
 *  when the view hasn't initialized yet. */
type CrashFilter = {
    yearRange: [number, number]
    ccs?: number[]
    mc?: number
    severities?: Set<"f" | "i" | "p">
    viewport?: Bbox
    viewportLat?: number
    zoom?: number
    cellPxTarget?: number
}

export function CrashMapSection({
    cc, mc, height: defaultHeight = 600, fullScreenHref, scopeLabel,
    fullScreen = false, detailsHref, onOutlineClick,
}: Props) {
    const { actualTheme } = useTheme()
    // Persist render mode in the URL (`?mode=`) so it survives reload/nav
    // and is shareable; default `bins` is omitted from the URL. `scatter`
    // is the "Points" button's value.
    const [mode, setMode] = useUrlState<MapMode>("mode", enumParam<MapMode>("bins", ["scatter", "heatmap", "bins"]))
    // Density-render strategy within Heatmap mode (`?hr=`); the default (`c`, tiled baked KDE)
    // is omitted from the URL. See `specs/map-heatmap-render-strategies.md`,
    // `specs/map-mobile-perf.md` § Round 3.
    const [heatRender, setHeatRender] = useUrlState<HeatRender>("hr", enumParam<HeatRender>(HEAT_RENDER_DEFAULT, ["c", "legacy", "b"]))
    // Strategy C fetches its own tiles (`useHeatTiles`); the section's cells fetch is skipped.
    const heatTiles = mode === "heatmap" && heatRender === "c"
    // Year range comes from the page-level filter provider — same `yr`
    // URL param that drives the NJSP/NJDOT plots + tables below. Fallback
    // to a static default lets the map still render if someone drops the
    // component in without a provider (should not happen on our routes).
    const filters = usePageFilters()
    const yearRange = filters?.yearRange ?? YEAR_RANGE_DEFAULT
    const setYearRange = filters?.setYearRange ?? (() => {})
    const [severities, setSeverities] = useState<Set<"f" | "i" | "p">>(() => new Set(["f", "i", "p"]))
    // `hpx` (cell-pixel target) and `hs` (bar height scale) are URL-persisted
    // so a shared map link reproduces the exact viz — otherwise slider tweaks
    // silently reset on page reload. Defaults chosen to feel neutral across
    // muni + county scopes.
    // • `hpx` — cell px target. Higher = coarser cells (fewer, chunkier).
    // • `hs`  — bar height *scale*: the tallest bin's rendered height
    //           is `hs × maxDim(regionBbox)` in meters. So `hs=0.3` means
    //           "tallest bar ≈ 30% of the region's largest dimension" —
    //           consistent visual weight regardless of zoom / muni size.
    const [cellPxTargetUrl, setCellPxTargetUrl] = useUrlState("hpx", optFloatParam(), { debounce: 100 })
    const [heightScaleUrl, setHeightScaleUrl] = useUrlState("hs", optFloatParam(), { debounce: 100 })
    // `cellAuto` — when true (default), cellPxTarget grows with zoom so
    // close-up views get chunkier, more-pickable cells; when false, the
    // manual slider value wins. `?ha=false` to opt out of adaptive.
    const [cellAutoUrl, setCellAutoUrl] = useUrlState("ha", boolParam)
    // Bins-per-viewport budget — target cell count that fills the map
    // canvas. Lower = coarser cells = fewer bins = faster /cells. The
    // spec (`specs/autores-bins-budget.md`) sweeps {3k, 5k, 8k}; the
    // module default lives in `picker.ts` (`BINS_BUDGET`). URL param
    // `?bins=<N>` for A/B eval via `/dev/ab`.
    const [binsUrl, setBinsUrl] = useUrlState("bins", optFloatParam(), { debounce: 100 })
    // Heatmap strategy-C sharpness knobs, for live tuning across viewports:
    // `?hsig=` = KDE kernel σ as a fraction of the S2 cell edge (default 0.6),
    // `?hcpx=` = target cell size in px fed to the per-tile level picker
    // (default 3). Smaller = crisper (tighter kernel / finer cells) but beadier
    // + costlier. Undefined → the `HEAT_C_*` defaults in CrashMap.
    const [heatSigUrl, setHeatSigUrl] = useUrlState("hsig", optFloatParam({ encoding: "string" }), { debounce: 100 })
    const [heatCpxUrl, setHeatCpxUrl] = useUrlState("hcpx", optFloatParam({ encoding: "string" }), { debounce: 100 })
    // `?hop=` = strategy-C layer opacity (0–1, default 0.82). <1 lets the
    // basemap + county borders read through the opaque dense core.
    const [heatOpUrl, setHeatOpUrl] = useUrlState("hop", optFloatParam({ encoding: "string" }), { debounce: 100 })
    // `?hfl=` = colormap lift for the faintest density (a lone crash), 0–0.6.
    const [heatFloorUrl, setHeatFloorUrl] = useUrlState("hfl", optFloatParam({ encoding: "string" }), { debounce: 100 })
    const binsBudget = binsUrl ?? BINS_BUDGET
    void setBinsUrl
    // Budget scaled to the viewport's size (phones get proportionally fewer,
    // not equally many, cells — `viewportBinsBudget`), and the per-request
    // `maxCells` backstop derived from it.
    const viewportBudget = useMemo(() => {
        const [vpw, vph] = viewportDims(fullScreen)
        return viewportBinsBudget(vpw * vph, binsBudget)
    }, [fullScreen, binsBudget])
    const requestMaxCells = maxCellsFor(viewportBudget, CELLS_MAX)
    // `boolParam` default is `false`; we invert to keep the URL absent
    // when the user is on the default (auto=on). `?ha=1` when disabled.
    const cellAuto = !cellAutoUrl
    const setHexAuto = (v: boolean) => setCellAutoUrl(!v)
    const heightScale = heightScaleUrl ?? 0.2
    const setHeightScale = (v: number) => setHeightScaleUrl(v === 0.2 ? null : v)
    const manualCellPx = cellPxTargetUrl ?? 1.7
    const setCellPxTarget = (v: number) => setCellPxTargetUrl(v === 1.7 ? null : v)
    // Drawer defaults open on the full-screen route (room to spare) and
    // closed in the embed (don't occlude the small panel on first paint).
    // Narrow full-screen maps (phones) start with the drawer closed — open, it
    // covers most of the map (`mapChrome`).
    const [drawerOpen, setDrawerOpen] = useToolboxOpen(
        fullScreen && (typeof window === "undefined" || mapChrome(window.innerWidth, 0).drawerDefaultOpen),
    )
    const [debugOpen, setDebugOpen] = useSessionStorageState<boolean>("hccs.crashmap.debugOpen", { defaultValue: false })
    // Picker-threshold knobs (debug section). SS-persisted so a debugging
    // session survives page reloads. Defaults match `pickFetchPlanV2`.
    // User-resizable map height (drag bottom edge of the wrapper; CSS
    // `resize: vertical`). Persisted per session. Reset (↺) restores the
    // caller-provided default.
    const [mapHeight, setMapHeight] = useSessionStorageState<number>("hccs.crashmap.height", { defaultValue: defaultHeight })
    // Debounce URL writes during drag — without it, every per-frame
    // `setLlz` calls `history.replaceState` + dispatches a synthetic
    // `popstate`, which forces every `useUrlState` hook (and the router)
    // to re-evaluate. At ~60fps that's enough sub-50ms work to make the
    // basemap tile-render visibly stutter behind the (GPU-driven) deck.gl
    // polygon layer. State updates still apply immediately via use-prms's
    // `pendingRef`, so the map keeps tracking the cursor.
    const [llz, setLlz] = useUrlState("llz", llzParam, { debounce: 100 })

    // One-shot migration: rewrite legacy `v=lat_lon_zoom_pitch_bearing` URLs
    // (parquet-backed CrashMapPage, pre-unification) into the new `llz=`
    // form, then strip `v=`. No-op when `v=` isn't present (cleanUrl
    // early-returns without touching history). The migrated `llz=` value
    // is picked up by the `useUrlState` hook above on the next popstate
    // cleanUrl dispatches, so the user briefly sees the auto-fit before
    // snapping to the bookmarked view — acceptable for a stale-link migrate.
    useEffect(() => {
        cleanUrl({ llz: llzParam }, {
            deprecated: { v: parseLegacyV },
        })
    }, [])

    // Pre-fetch the v2 manifest so we can derive a sensible initial
    // viewport from the county/muni bbox before the user has moved the
    // map. Otherwise the picker's no-viewport fallback (r6 single-file)
    // gives us only ~14 cells for Hudson — not granular enough.
    const [v2Manifest, setV2Manifest] = useState<MapManifestV2 | null>(null)
    useEffect(() => {
        loadManifestV2().then(m => { if (m) setV2Manifest(m) }).catch(() => {})
    }, [])

    // Camera override: per-county hand-tuned views apply on both the embed
    // and the full-screen route; the statewide hand-tuned view is
    // full-screen only (the short embed wants the height-appropriate bbox
    // auto-fit). Muni views always auto-fit from the muni bbox.
    const initialView =
        cc !== null && mc === null ? (LLZ_OVERRIDES[cc] ?? null)
        : cc === null && fullScreen ? STATEWIDE_VIEW
        : null

    // Approximate the section's visible viewport. Priority:
    //   1. live `llz` (round-tripped from CrashMap's viewState via URL)
    //   2. the hand-tuned `initialView` override (lerped by width) — keeps
    //      the fetch viewport aligned with the camera the user sees
    //   3. synthetic viewState from county/muni bbox via `fitBoundsToView`
    //   4. null (unknown — picker falls back to r6 single-file)
    const effectiveView: ViewState | null = useMemo(() => {
        if (llz) return llz
        const [w, h] = viewportDims(fullScreen)
        if (initialView) return lerpView(initialView, w)
        const bbox: [number, number, number, number] | undefined =
            cc !== null && mc !== null ? v2Manifest?.muni_bboxes?.[`${cc}-${mc}`]
            : cc !== null ? v2Manifest?.county_bboxes?.[cc]
            : STATE_BBOX
        if (!bbox) return null
        return fitBoundsToView(bbox, w, h, mode === "bins" ? 45 : 0)
    }, [llz, cc, mc, mode, v2Manifest, fullScreen, initialView])

    // Effective hex-pixel target. When `cellAuto` is on, look up the
    // preferred H3 resolution for the current integer zoom, then set the
    // target to that resolution's on-screen diameter (× 0.99 for slack).
    // This is a `Record<zoom, res>` calibration table — much easier to
    // reason about than fitting a curve through anchor points, and lets
    // us tune each zoom step independently.
    //
    // Math: `hex_px(z, lat, r) = 2 × H3_RADIUS_METERS[r] × 2^z /
    // (156543 × cos(lat))`. Fully deterministic; only latitude (NJ
    // range 39-41°) varies materially. VP size doesn't factor in —
    // that's what makes this stable across the embed + full-screen.
    //
    // Density-adaptive would feedback-loop (cellPxTarget → picker res →
    // cells → cellPxTarget), so intentionally ignored here.
    const outlineQ = useQuery({
        queryKey: ["outline", cc],
        queryFn: () => (cc === null ? fetchCounties() : fetchCounty(cc)),
        staleTime: Infinity,
    })
    const outline = outlineQ.data ?? null
    // Muni outline: only when a muni is selected. The county's muni file is ~30-130 KB; filter
    // client-side to the single feature matching our mc.
    const scopeMunisQ = useQuery({
        queryKey: ["munis", cc],
        queryFn: () => fetchMunis(cc!),
        enabled: cc !== null,
        staleTime: Infinity,
    })
    const muniOutline = useMemo((): FeatureCollection | null => {
        if (cc === null || mc === null || !scopeMunisQ.data) return null
        const feat = scopeMunisQ.data.features.find(f => f.properties?.mc === mc)
        return feat ? { type: "FeatureCollection", features: [feat] } : null
    }, [cc, mc, scopeMunisQ.data])

    const circleRadiusPxValue = useMemo(
        () => circleRadiusPx(effectiveView?.zoom ?? 7),
        [effectiveView?.zoom],
    )

    const cellPxTarget = useMemo(() => {
        if (!cellAuto) return manualCellPx
        const [vpw, vph] = viewportDims(fullScreen)
        // Bins-budget the *scope*, not the viewport: for county/muni
        // views the fetch is clipped to the admin polygon, so the bin
        // count a level yields scales with the polygon's on-screen area,
        // not the screen's. Budget against `area(clip ∩ viewport)` in
        // px² — at a county-fits-viewport zoom this is a small fraction
        // of the screen (Hudson at z≈10.8: ~2%), pushing the pick ~2
        // levels finer; zoomed in until the polygon fills the viewport,
        // it converges to the unscoped target, so street-level scoped
        // views behave identically to statewide ones.
        // `autoCellPxTarget`'s 1px floor bounds how fine this can push
        // (≲2.5 levels at typical county shares). Geometry-adaptive, not
        // density-adaptive — no feedback loop through the fetched data.
        // Statewide overview is height-bound (NJ is tall/narrow), so the
        // surplus viewport around it is empty ocean/PA letterbox that
        // shouldn't spend bin budget — widening it otherwise steps the
        // pick coarser over the identical map. Clip `areaPx` to the state
        // bbox (∩ viewport). Applies to full-screen too: `clippedAreaPx`
        // is self-limiting — once zoomed inside NJ the ring covers the
        // whole viewport and the clip is a no-op — so it only refines the
        // zoomed-out overview and never touches the zoomed-in payload cliff.
        const clipRing = mc !== null && muniOutline
            ? extractOuterRing(muniOutline)
            : cc !== null && outline
              ? extractOuterRing(outline)
              : cc === null
                ? bboxRing(STATE_BBOX)
                : undefined
        const areaPx = clippedAreaPx(vpw * vph, clipRing, effectiveView, vpw, vph)
        return cellPxTargetFor(areaPx, viewportBudget)
    }, [cellAuto, manualCellPx, fullScreen, viewportBudget, cc, mc, outline, muniOutline, effectiveView])

    // The level the *fetch* asks for. Legacy Heatmap draws a 30 px kernel, so
    // cells under `HEAT_LEGACY_MIN_CELL_PX` are invisible detail; floor them
    // there (Bins/Points and the baked A/B/C strategies are sized to the cell
    // and keep the budgeted target).
    const fetchCellPxTarget = mode === "heatmap" && heatRender === "legacy"
        ? Math.max(cellPxTarget, HEAT_LEGACY_MIN_CELL_PX)
        : cellPxTarget

    // Picker-state snapshot: current S2 level + adjacent levels (one
    // coarser, one finer) as clickable jump targets. Neighbors outside
    // [S2_MIN_LEVEL, S2_MAX_LEVEL] are omitted from the carousel.
    const pickerInfo = useMemo(() => {
        if (!effectiveView) return null
        const { zoom, latitude } = effectiveView
        const mppx = metersPerPixel(zoom, latitude)
        const currRes = pickS2LevelForPixels(cellPxTarget, zoom, latitude)
        // `s2PickEdgeMeters`, not the raw table: clicking a snap chip sets
        // this px as the picker's target, and the picker compares it against
        // the *multiplied* edge. Using the raw edge here made the l20/l21
        // chips (pickMult 0.55/0.4) land one to two levels coarser than
        // their own label.
        const pxAt = (r: number): number | null => {
            if (r < S2_MIN_LEVEL || r > S2_MAX_LEVEL) return null
            return s2PickEdgeMeters(r, S2_PICK_MULT) / mppx
        }
        const levels: { res: number, px: number, isCurrent: boolean }[] = []
        for (const res of [currRes - 1, currRes, currRes + 1]) {
            const px = pxAt(res)
            if (px !== null) levels.push({ res, px, isCurrent: res === currRes })
        }
        return { levels }
    }, [effectiveView, cellPxTarget])

    // The picker's S2 level for the current view — shown in the toolbox
    // widget. Pure math on the `S2_EDGE_METERS` table.
    const s2Level = useMemo(() => {
        if (!effectiveView) return null
        return pickS2LevelForPixels(cellPxTarget, effectiveView.zoom, effectiveView.latitude)
    }, [effectiveView, cellPxTarget])

    const filter: CrashFilter = useMemo(() => {
        const base: CrashFilter = {
            yearRange,
            ccs: cc !== null ? [cc] : undefined,
            mc: mc ?? undefined,
            severities,
        }
        if (!effectiveView) return base
        const [w, h] = viewportDims(fullScreen)
        return {
            ...base,
            viewport: bboxFromViewport(effectiveView.latitude, effectiveView.longitude, effectiveView.zoom, w, h, effectiveView.pitch),
            viewportLat: effectiveView.latitude,
            zoom: effectiveView.zoom,
            cellPxTarget,
        }
    }, [yearRange, cc, mc, severities, effectiveView, cellPxTarget, fullScreen])

    // Data fetch goes through the cells-api worker (`useCellsApi`).
    // `v2Manifest` (loaded separately above) carries the county/muni
    // bboxes the rest of the section needs.
    const apiFilter: CellsApiFilter | null = useMemo(() => {
        if (heatTiles) return null
        if (!filter?.viewport || filter.viewportLat == null || filter.zoom == null) return null
        // Pull a polygon for clipping when on county/muni scope. Prefer
        // the muni outline (tightest), then the county outline. Skip
        // statewide (no admin-boundary scope to clip to). The worker
        // drops cells whose center isn't in the polygon — eliminates
        // the visible spillover into NYC/Bergen and shrinks response
        // size enough to make r10/r11 viable for county views.
        // Wait for the outline GeoJSON to load before firing — otherwise
        // we'd fetch once unclipped (pulling in NYC etc.) and refetch
        // once it lands, doubling the round trips on first paint.
        if (mc !== null && !muniOutline) return null
        if (mc === null && cc !== null && !outline) return null
        const clipPolygon = mc !== null && muniOutline
            ? extractOuterRing(muniOutline)
            : cc !== null && outline
              ? extractOuterRing(outline)
              : undefined
        return {
            yearRange: filter.yearRange,
            severities: filter.severities ?? new Set(["f", "i", "p"]),
            viewport: filter.viewport,
            viewportLat: filter.viewportLat,
            zoom: filter.zoom,
            cellPxTarget: fetchCellPxTarget,
            clipPolygon,
            maxCells: requestMaxCells,
        }
    }, [heatTiles, filter, cc, mc, outline, muniOutline, fetchCellPxTarget, requestMaxCells])
    // Strategy C (`?hr=c`) fetches per tile from its own bbox, so it needs only
    // the year/severity filter (not the viewport — the tile hook derives that).
    // `clipPolygon` (county / muni scope) clips each tile's request worker-side.
    const heatTileFilter: HeatTileFilter = useMemo(() => ({
        yearRange,
        severities,
        clipPolygon: (mc !== null && muniOutline ? extractOuterRing(muniOutline)
            : cc !== null && outline ? extractOuterRing(outline) : null) ?? null,
    }), [yearRange, severities, cc, mc, outline, muniOutline])
    // Adjacent-level prefetch only helps Bins, where zoom crosses S2 levels.
    // Heatmap/Points don't benefit (and it wastes a level's fetch), so gate it.
    // Heatmap never shows a cell tooltip, so it takes the lean fetch: counts
    // only, and (worker permitting) all years + severities in one response so
    // filter changes don't refetch. Strategy C self-fetches per tile.
    const apiResult = useCellsApi(apiFilter, { prefetchAdjacentLevels: mode === "bins", lean: mode === "heatmap" })
    const result = useMemo(() => {
        // Adapt the cells-api result into the shape consumers below expect.
        // `manifest` is the standalone v2-manifest state (loaded above for
        // bboxes/year_range); cells-api owns its own manifest internally.
        // Synthesize a FetchPlan with `kind:"cell"` + the API's actual res
        // so the debug overlay can highlight the row truly being rendered
        // (avoids the mismatch where renderRes picked finer than what the
        // API delivered under the cells cap).
        const manifest = v2Manifest
        // Heatmap C draws from its own tile fetches: nothing to wait for here.
        if (heatTiles) {
            return { status: "ready" as const, data: [] as StackedCell[], dataKind: "cell" as const, manifest: manifest!, refetching: false, plan: null }
        }
        const apiPlan = apiResult.plan
            ? ({
                kind: "cell" as const,
                res: apiResult.plan.res,
                shards: null,
                reason: apiResult.plan.reason,
                cellCount: apiResult.plan.cellCount,
                fetchedBytes: apiResult.plan.fetchedBytes,
            })
            : null
        // While refetching (debounced pan/zoom), keep showing the prior
        // cells if we have them — only flash through "loading" when there
        // is truly nothing to render.
        if (apiResult.status === "loading") {
            if (apiResult.data && apiResult.data.length > 0) {
                return {
                    status: "ready" as const,
                    data: apiResult.data,
                    dataKind: "cell" as const,
                    manifest: manifest!,
                    refetching: true,
                    plan: apiPlan,
                }
            }
            return { status: "loading" as const, manifest, plan: apiPlan }
        }
        if (apiResult.status === "error") {
            return { status: "error" as const, error: apiResult.error, manifest, plan: apiPlan }
        }
        return {
            status: "ready" as const,
            data: apiResult.data,
            dataKind: "cell" as const,
            manifest: manifest!,
            refetching: false,
            plan: apiPlan,
        }
    }, [apiResult, v2Manifest, heatTiles])

    // Level-change detection for the loading fade. Fade/desaturate the prior
    // bins only when the picker's *target* res actually changed (a zoom that
    // crossed a level boundary) — never on a pure pan (same res, new
    // viewport; the bins mostly stay put, so muting them is just noise).
    // Track the res of the *rendered data* (`result.plan.res`), not the
    // picker's target: the picker's target updates synchronously on scroll,
    // so keying off `targetRes` would clobber `shownTargetRes` to the new
    // value before `refetching` even flips true, and the res-change window
    // would never open.
    const targetRes = pickerInfo?.levels.find(l => l.isCurrent)?.res ?? null
    const shownDataRes = useRef<number | null>(null)
    useEffect(() => {
        if (result.status === "ready" && !result.refetching && result.plan?.kind === "cell") {
            shownDataRes.current = result.plan.res
        }
    }, [result])
    const resChanging = result.status === "ready" && result.refetching
        && shownDataRes.current !== null && targetRes !== null
        && shownDataRes.current !== targetRes

    // Worker handles budget enforcement via `?maxCells=`: dense shards
    // come back at a coarser res than requested. Client-side fallback
    // here is just a safety net (cumulative across shards may still
    // overshoot if shard splits + adaptive don't converge perfectly).
    //
    // Budget check is on the viewport-clipped set, not the full fetched
    // set: when the picker single-file-falls-back to statewide r9 (51
    // shards > maxHexShards), most of the 77k cells are off-screen.
    // Counting only in-viewport cells keeps r9 visible at z~9.5+ where
    // the viewport really only sees ~25k of them. We also hand the
    // viewport-clipped slice (with a small padding margin to avoid
    // edge pop-in mid-pan) to the renderer so it doesn't iterate the
    // statewide tail each frame.
    // The clip keeps its array identity while the viewport stays inside its padded window
    // (`stableClip`): a new array is a deck.gl data change, which re-splats the heatmap.
    const clipRef = useRef<Clipped<StackedCell> | null>(null)
    const readyCells = result.status === "ready" && result.dataKind === "cell" ? result.data as StackedCell[] : null
    const readyRes = result.status === "ready" ? planRes(result) : null
    const renderCells = useMemo<{ cells: StackedCell[]; res: number; coarsenedFrom: number | null } | null>(() => {
        if (!readyCells || readyRes === null) return null
        // The worker does `maxCells` coarsening server-side, so we trust
        // the plan's res — no client-side coarsening. Downstream render
        // uses the `dataRes` prop (from the plan).
        const clipped = stableClip(clipRef.current, readyCells, filter.viewport)
        clipRef.current = clipped
        return { cells: clipped.cells, res: readyRes, coarsenedFrom: null }
    }, [readyCells, readyRes, filter.viewport])

    const initialBounds: [number, number, number, number] = useMemo(() => {
        const m = result.manifest
        if (cc !== null && mc !== null) {
            const mb = m?.muni_bboxes?.[`${cc}-${mc}`]
            if (mb) return mb
        }
        if (cc !== null && m?.county_bboxes?.[cc]) return m.county_bboxes[cc]
        return STATE_BBOX
    }, [cc, mc, result.manifest])

    const bg = actualTheme === "dark" ? "rgba(30,30,30,0.95)" : "rgba(255,255,255,0.95)"
    const fg = actualTheme === "dark" ? "#e0e0e0" : "#333"
    const activeBg = actualTheme === "dark" ? "#6db3f2" : "#0066cc"

    const [y0min, y1max] = result.manifest?.year_range ?? [2001, 2023]
    // The page-level default range runs to `curYear` (2026), but map data
    // ends at the manifest's `year_range` (2025). Clamp for the header: a
    // `<select>` whose value isn't among its options silently renders the
    // first option, so the upper dropdown showed "2001" ("2001 – 2001")
    // while the actual filter spanned all years.
    const yr0 = Math.max(yearRange[0], y0min)
    const yr1 = Math.min(yearRange[1], y1max)

    const emptySeverities = severities.size === 0

    const toggleSeverity = (s: "f" | "i" | "p") => {
        const next = new Set(severities)
        if (next.has(s)) next.delete(s); else next.add(s)
        setSeverities(next)
    }
    // Heatmap C's current S2 level + cell size on screen, and the zoom where the
    // next level kicks in. Mirrors `useHeatTiles`: it picks the level at the
    // tile zoom `round(zoom)`, so levels switch at the x.5 zoom boundaries.
    const heatLevelInfo = useMemo(() => {
        if (mode !== "heatmap" || heatRender !== "c" || !effectiveView) return null
        const { zoom, latitude } = effectiveView
        const cpx = heatCpxUrl ?? HEAT_C_PX_TARGET
        const levelAt = (tz: number) => pickS2LevelForPixels(cpx, Math.max(6, Math.min(18, tz)), latitude)
        const tz = Math.round(zoom)
        const level = levelAt(tz)
        const mpp = 156543.03 * Math.cos(latitude * Math.PI / 180) / Math.pow(2, zoom)
        const cellPx = (S2_EDGE_METERS[level] ?? 0) / mpp
        let nextZoom: number | null = null
        let nextLevel = level
        for (let z = tz + 1; z <= 18; z++) {
            if (levelAt(z) !== level) { nextZoom = z - 0.5; nextLevel = levelAt(z); break }
        }
        return { level, cellPx, nextZoom, nextLevel }
    }, [mode, heatRender, effectiveView, heatCpxUrl])

    // Road selection (hover/click at street zooms → `?road=<slug>`, panel + table + export).
    const viewBbox = useMemo(() => {
        if (!effectiveView) return null
        const [w, h] = viewportDims(fullScreen)
        return bboxFromViewport(effectiveView.latitude, effectiveView.longitude, effectiveView.zoom, w, h, effectiveView.pitch)
    }, [effectiveView, fullScreen])
    // Hoverable roads drawn faintly under the data (`?rd=off` hides them).
    const [roadNet, setRoadNet] = useUrlState<"on" | "off">("rd", enumParam<"on" | "off">("on", ["on", "off"]))
    const roadNetwork = useMemo(() => ({ show: roadNet === "on", theme: actualTheme }), [roadNet, actualTheme])
    const roadSel = useRoadSelection(effectiveView, viewBbox, roadNetwork)
    // Geo drill-down targets: statewide, counties (munis of the in-view counties once zoomed to
    // `MUNI_PICK_MIN_ZOOM`, where a county fills the screen and the muni under the cursor is the
    // useful target); in a county view, its munis.
    const countyBboxes = useMemo(
        (): [number, Bbox][] | null => cc === null && outline
            ? outline.features.map(f => [f.properties?.cc as number, featureBbox(f)])
            : null,
        [cc, outline],
    )
    const muniPick = !!onOutlineClick && (cc !== null || (effectiveView?.zoom ?? 0) >= MUNI_PICK_MIN_ZOOM)
    const pickCcs = useMemo((): number[] => {
        if (!muniPick) return []
        if (cc !== null) return [cc]
        if (!viewBbox || !countyBboxes) return []
        return countyBboxes.filter(([, b]) => bboxesIntersect(b, viewBbox)).map(([c]) => c).sort((a, b) => a - b)
    }, [muniPick, cc, viewBbox, countyBboxes])
    const pickMunis = useQueries({
        queries: pickCcs.map(c => ({ queryKey: ["munis", c], queryFn: () => fetchMunis(c), staleTime: Infinity })),
        combine: combineData,
    })
    const pickOutline = useMemo((): FeatureCollection | undefined => {
        if (!onOutlineClick) return undefined
        if (!muniPick) return outline ?? undefined
        const features = pickMunis.flatMap(fc => fc?.features ?? []).filter(f => f.properties?.mc !== mc)
        return features.length ? { type: "FeatureCollection", features } : undefined
    }, [onOutlineClick, muniPick, outline, pickMunis, mc])
    // The muni / county under the cursor, hit-tested from the pointer position (like roads), so it
    // stays highlighted while a road is hovered too. A click goes to the road when there is one,
    // else drills into the area.
    const [hoveredOutline, setHoveredOutline] = useState<Feature | null>(null)
    useEffect(() => setHoveredOutline(null), [pickOutline])
    const { active: roadActive, onHover: roadHover, onClick: roadClick } = roadSel
    const onMapHover = useCallback((lngLat: [number, number] | null) => {
        if (roadActive) roadHover(lngLat)
        setHoveredOutline(lngLat && pickOutline ? featureAt(pickOutline.features, lngLat) : null)
    }, [roadActive, roadHover, pickOutline])
    // A tap on the map while the drawer is open only closes the drawer (the drawer effect below),
    // and marks that gesture here, so deck.gl's click for it (on pointerup, or ~300 ms later once a
    // double-tap is ruled out) doesn't also select a road or drill into an area. Cleared on every
    // pointerdown.
    const dismissTap = useRef(false)
    useEffect(() => {
        const clear = () => { dismissTap.current = false }
        window.addEventListener("pointerdown", clear, true)
        return () => window.removeEventListener("pointerdown", clear, true)
    }, [])
    const onMapClick = useCallback((lngLat?: [number, number], mods?: { shiftKey: boolean; touch?: boolean }) => {
        if (dismissTap.current) return
        if (roadClick(lngLat, mods)) return
        const f = lngLat && pickOutline ? featureAt(pickOutline.features, lngLat) : null
        // Zoomed in inside the area (its hover fill faded out), every tap lands on it, and jumping
        // out to the area-wide view is never what the tap meant.
        if (!f || !onOutlineClick) return
        if (viewBbox && viewCoverage(f, viewBbox) >= AREA_FILL_NONE_ABOVE) return
        onOutlineClick(f)
    }, [roadClick, pickOutline, onOutlineClick, viewBbox])
    const hoveredOutlineLabel = hoveredOutline ? outlineLabel(hoveredOutline, cc === null) : null
    // Drawn only when the area is a meaningful part of the view (not when zoomed in inside it).
    const hoverFill = useMemo(
        () => hoveredOutline && viewBbox ? areaFillScale(viewCoverage(hoveredOutline, viewBbox)) : 1,
        [hoveredOutline, viewBbox],
    )
    const zoomToRoad = (bbox: [number, number, number, number]) => {
        const [w, h] = viewportDims(fullScreen)
        setLlz(fitBoundsToView(bbox, w, h, 0))
    }
    useRoadSearch({ setRoad: roadSel.setRoad, zoomTo: zoomToRoad })

    // Omnibar / `m …` hotkeys for the toolbox controls.
    useMapActions({
        mode, setMode, heatRender, setHeatRender, severities, toggleSeverity,
        heightScale, setHeightScale, cellAuto, setCellAuto: setHexAuto, manualCellPx, setCellPxTarget,
        heatSig: heatSigUrl ?? null, setHeatSig: setHeatSigUrl,
        heatCpx: heatCpxUrl ?? null, setHeatCpx: setHeatCpxUrl,
        heatOp: heatOpUrl ?? null, setHeatOp: setHeatOpUrl,
        drawerOpen, setDrawerOpen, debugOpen, setDebugOpen,
    })
    const severityPhrase = formatSeverityPhrase(severities)

    // Pitch / bearing camera sliders. Read from the effective view; write
    // through `llz` — which, on first use, commits the override/auto-fit
    // view (so lat/lon/zoom stay put while only the tilt/rotation moves).
    const pitch = effectiveView?.pitch ?? 45
    const bearing = effectiveView?.bearing ?? 0
    const setPitch = (p: number) => { if (effectiveView) setLlz({ ...effectiveView, pitch: p }) }
    const setBearing = (b: number) => { if (effectiveView) setLlz({ ...effectiveView, bearing: b }) }

    // Close drawer on map click — but not on map drag/pan. Track the
    // pointerdown position; if pointerup happens within a small movement
    // threshold, treat it as a click and close. Otherwise it was a pan
    // and we leave the drawer open.
    const wrapRef = useRef<HTMLDivElement | null>(null)
    // Map width + title-pill height drive the overlay layout (`mapChrome`).
    const titleRef = useRef<HTMLDivElement | null>(null)
    const [wrapWidth, setWrapWidth] = useState(() => typeof window === "undefined" ? 1280 : window.innerWidth)
    const [titleHeight, setTitleHeight] = useState(26)
    useEffect(() => {
        const wrap = wrapRef.current, title = titleRef.current
        if (!wrap) return
        const ro = new ResizeObserver(() => {
            setWrapWidth(wrap.clientWidth)
            if (title) setTitleHeight(title.offsetHeight)
        })
        ro.observe(wrap)
        if (title) ro.observe(title)
        return () => ro.disconnect()
    }, [fullScreen])
    const chrome = fullScreen ? mapChrome(wrapWidth, titleHeight) : null
    const drawerRef = useRef<HTMLDivElement | null>(null)
    // Alt/Option+wheel over the map steps a selected road's scope instead of zooming: a capture
    // listener, so the map's controller never sees the event.
    const { onWheel: roadWheel } = roadSel
    useEffect(() => {
        const el = wrapRef.current
        if (!el) return
        const onWheel = (e: WheelEvent) => {
            if (!e.altKey) return
            if ((e.target as Element | null)?.closest?.("[data-road-panel]")) return
            if (roadWheel(e)) { e.preventDefault(); e.stopPropagation() }
        }
        el.addEventListener("wheel", onWheel, { capture: true, passive: false })
        return () => el.removeEventListener("wheel", onWheel, { capture: true })
    }, [roadWheel])
    // Hovered res from the debug drawer's cells table; shows an
    // outline-only hex grid at that res on the map.
    const [gridOverlayRes, setGridOverlayRes] = useState<number | null>(null)

    // Persist user-driven height changes from CSS `resize: vertical`.
    // ResizeObserver fires after the DOM commit; debounce a tick so we
    // don't thrash SS during the drag. Bail when the height matches our
    // controlled value (avoid feedback when *we* set it).
    useEffect(() => {
        // Full-screen fills the viewport — no drag-resize handle to track.
        if (fullScreen) return
        const el = wrapRef.current
        if (!el) return
        let t: number | null = null
        const ro = new ResizeObserver(entries => {
            const h = Math.round(entries[0].contentRect.height)
            if (h === mapHeight || h <= 0) return
            if (t !== null) window.clearTimeout(t)
            t = window.setTimeout(() => setMapHeight(h), 80)
        })
        ro.observe(el)
        return () => { ro.disconnect(); if (t !== null) window.clearTimeout(t) }
    }, [mapHeight, setMapHeight, fullScreen])

    const heightOverridden = !fullScreen && mapHeight !== defaultHeight
    const showResetButton = !!llz || heightOverridden
    const resetView = () => {
        if (llz) setLlz(null)
        if (heightOverridden) setMapHeight(defaultHeight)
    }
    useEffect(() => {
        if (!drawerOpen) return
        let downAt: { x: number; y: number; target: Element | null } | null = null
        const onDown = (e: PointerEvent) => {
            const target = e.target as Element | null
            const wrap = wrapRef.current
            const drawer = drawerRef.current
            if (!target || !wrap || !wrap.contains(target)) { downAt = null; return }
            // Click was inside the drawer itself — don't close.
            if (drawer && drawer.contains(target)) { downAt = null; return }
            if (target.closest("button, a, label, input, select, textarea")) { downAt = null; return }
            downAt = { x: e.clientX, y: e.clientY, target }
        }
        const onUp = (e: PointerEvent) => {
            if (!downAt) return
            const dx = e.clientX - downAt.x
            const dy = e.clientY - downAt.y
            downAt = null
            if (dx * dx + dy * dy > 25) return  // moved >5px → pan, not click
            dismissTap.current = true
            setDrawerOpen(false)
        }
        window.addEventListener("pointerdown", onDown, true)
        window.addEventListener("pointerup", onUp, true)
        return () => {
            window.removeEventListener("pointerdown", onDown, true)
            window.removeEventListener("pointerup", onUp, true)
        }
    }, [drawerOpen, setDrawerOpen])

    // Header content (severity phrase · scope · year selects). Rendered
    // above the panel in embed mode, or as a top-center overlay pill in
    // full-screen mode (where there's no "above the map").
    // Header content (severity phrase · scope · year range). In embed
    // mode the page-level top-nav owns the year-range dropdowns, so we
    // just show the range as text to avoid a duplicate control. In
    // fullscreen mode (the `/map` route, no top nav), keep the
    // interactive `YearSelect` dropdowns.
    const headerInner = (
        <>
            <span>{severityPhrase} crashes</span>
            {scopeLabel && <><span>·</span><span>{scopeLabel}</span></>}
            <span>·</span>
            {fullScreen ? (
                <>
                    <YearSelect
                        value={yr0} min={y0min} max={yr1}
                        onChange={y => setYearRange([y, yr1])}
                        theme={actualTheme}
                    />
                    <span>–</span>
                    <YearSelect
                        value={yr1} min={yr0} max={y1max}
                        onChange={y => setYearRange([yr0, y])}
                        theme={actualTheme}
                    />
                </>
            ) : (
                <span>{yr0}–{yr1}</span>
            )}
        </>
    )

    return (
        <>
            {!fullScreen && (
                <div style={{
                    textAlign: "center", color: "var(--text-secondary)",
                    marginTop: "-0.3em", marginBottom: "0.4em",
                    display: "flex", flexWrap: "wrap", alignItems: "center",
                    justifyContent: "center", gap: 6, fontSize: "0.95em",
                }}>
                    {headerInner}
                </div>
            )}
        <div
            ref={wrapRef}
            style={fullScreen ? {
                position: "relative", height: "100vh", width: "100vw",
                overflow: "hidden",
            } : {
                position: "relative", height: mapHeight, width: "100%",
                borderRadius: 4, overflow: "hidden",
                resize: "vertical", minHeight: 240, maxHeight: 1200,
            }}
        >
            {fullScreen && chrome && (
                <div ref={titleRef} style={{
                    position: "absolute", top: 8,
                    ...(chrome.title.centered
                        ? { left: "50%", transform: "translateX(-50%)", maxWidth: "calc(100% - 16px)" }
                        : { left: chrome.title.left, right: chrome.title.right }),
                    zIndex: 50, background: bg, color: fg,
                    padding: "3px 10px", borderRadius: 4,
                    border: `1px solid ${actualTheme === "dark" ? "#444" : "#ccc"}`,
                    display: "flex", flexWrap: "wrap", alignItems: "center",
                    justifyContent: "center", gap: 6, fontSize: "0.8em",
                }}>
                    {headerInner}
                </div>
            )}
            {result.status === "error" && (
                <div style={{ padding: "1em", color: "red" }}>Error: {result.error}</div>
            )}
            {roadSel.selected && (
                <RoadPanel
                    info={roadSel.info}
                    notFound={roadSel.notFound}
                    roadSummary={roadSel.summary}
                    scope={roadSel.scope}
                    onClose={() => roadSel.setRoad(null)}
                    onZoomTo={zoomToRoad}
                    pageHref={roadSel.pageHref}
                    theme={actualTheme}
                />
            )}
            <HoverDrawer
                road={roadSel.hovered}
                roadSelected={!!roadSel.hovered && (
                    roadSel.hovered.entity === roadSel.road
                    || (roadSel.scope.state.corridor && roadSel.scope.corridorMembers.some(m => m.entity === roadSel.hovered!.entity))
                )}
                area={hoveredOutlineLabel}
                dodgePanel={roadSel.selected}
                scope={roadSel.selected && roadSel.scope.v5
                    ? { label: roadSel.scope.label, span: !!roadSel.scope.span, corridor: roadSel.scope.state.corridor }
                    : null}
                theme={actualTheme}
            />
            {result.status === "loading" && <LoadingOverlay theme={actualTheme} />}
            {result.status === "ready" && (() => {
                return (
                <Suspense fallback={<LoadingOverlay theme={actualTheme} />}>
                    <CrashMap
                        prebinnedCells={renderCells?.cells ?? (result.data as StackedCell[])}
                        outline={outline ?? undefined}
                        muniOutline={muniOutline ?? undefined}
                        initialBounds={initialBounds}
                        initialView={initialView}
                        viewState={llz ?? undefined}
                        onViewStateChange={setLlz}
                        pickOutline={pickOutline}
                        hoverOutline={hoveredOutline}
                        hoverOutlineFill={hoverFill}
                        onMapClick={onMapClick}
                        onMapHover={onMapHover}
                        extraLayers={roadSel.layers}
                        underLayers={roadSel.networkLayers}
                        freezePan={roadSel.freezePan}
                        mode={mode}
                        heatRender={heatRender}
                        heatTileFilter={heatTileFilter}
                        heatSigmaPx={heatSigUrl ?? undefined}
                        heatCellPx={heatCpxUrl ?? undefined}
                        heatFloor={heatFloorUrl ?? undefined}
                        heatOpacity={heatOpUrl ?? undefined}
                        theme={actualTheme}
                        height={fullScreen ? "100%" : mapHeight}
                        showInternalControls={false}
                        cellPxTarget={cellPxTarget}
                        onCellPxTargetChange={setCellPxTarget}
                        heightScale={heightScale}
                        onHeightScaleChange={setHeightScale}
                        gridOverlayRes={drawerOpen ? gridOverlayRes : null}
                        coverCells={drawerOpen && debugOpen ? apiResult.plan?.cover ?? null : null}
                        circleRadiusPx={circleRadiusPxValue}
                        cellOpacity={resChanging ? 0.35 : 1}
                        cellDesaturate={resChanging ? 0.55 : 0}
                        dataRes={apiResult.plan?.res}
                    />
                </Suspense>
                )
            })()}
            {result.status === "ready" && result.refetching && !drawerOpen && <RefetchSpinner theme={actualTheme} />}
            {!drawerOpen && (
                <>
                    <button
                        onClick={() => setDrawerOpen(true)}
                        title="Show controls"
                        aria-label="Show map controls"
                        style={{
                            position: "absolute", top: 8, right: 8, background: bg, color: fg,
                            padding: "0.25em 0.5em", borderRadius: 4, zIndex: 50,
                            border: `1px solid ${actualTheme === "dark" ? "#444" : "#ccc"}`,
                            cursor: "pointer", fontSize: "1em", lineHeight: 1,
                        }}
                    >⚙</button>
                    {showResetButton && (
                        <button
                            onClick={resetView}
                            title={llz && heightOverridden ? "Reset view + height" : llz ? "Reset view" : "Reset height"}
                            aria-label="Reset map view"
                            style={{
                                position: "absolute", top: 8, right: 40, background: bg, color: fg,
                                width: 24, height: 24, padding: 0, borderRadius: 4, zIndex: 50,
                                border: `1px solid ${actualTheme === "dark" ? "#444" : "#ccc"}`,
                                cursor: "pointer", fontSize: "0.95em", lineHeight: 1,
                                display: "inline-flex", alignItems: "center", justifyContent: "center",
                            }}
                        >↺</button>
                    )}
                </>
            )}
            {drawerOpen && (
            <div ref={drawerRef} style={{
                position: "absolute", top: chrome?.drawerTop ?? 8, right: 8, background: bg, color: fg,
                padding: "0.4em 0.6em", borderRadius: 4, zIndex: 50, fontSize: "0.82em",
                display: "flex", flexDirection: "column", gap: 6, minWidth: 210, maxWidth: 260,
                maxHeight: `calc(100% - ${(chrome?.drawerTop ?? 8) + 8}px)`, overflowY: "auto",
            }}>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 4, alignItems: "center", marginBottom: -4 }}>
                    {result.status === "ready" && result.refetching && (
                        <div style={{ marginRight: "auto", display: "flex", alignItems: "center" }}
                             title="Refreshing map data…">
                            <SpinnerCircle theme={actualTheme} size={13} />
                        </div>
                    )}
                    {showResetButton && (
                        <button
                            onClick={resetView}
                            title={llz && heightOverridden ? "Reset view + height" : llz ? "Reset view" : "Reset height"}
                            aria-label="Reset map view"
                            style={{
                                background: "transparent", color: fg, border: "none",
                                cursor: "pointer", fontSize: "0.95em", padding: "0 0.2em", lineHeight: 1,
                            }}
                        >↺</button>
                    )}
                    <button
                        onClick={() => setDrawerOpen(false)}
                        title="Hide controls"
                        aria-label="Hide map controls"
                        style={{
                            background: "transparent", color: fg, border: "none",
                            cursor: "pointer", fontSize: "1em", padding: "0 0.2em", lineHeight: 1,
                        }}
                    >×</button>
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                    {(["scatter", "heatmap", "bins"] as MapMode[]).map(m => (
                        <button
                            key={m}
                            onClick={() => setMode(m)}
                            style={{
                                padding: "0.2em 0.5em",
                                cursor: "pointer",
                                background: mode === m ? activeBg : "transparent",
                                color: mode === m ? "#fff" : fg,
                                border: `1px solid ${mode === m ? activeBg : fg}`,
                                borderRadius: 3,
                                fontSize: "0.85em",
                                flex: 1,
                            }}
                        >{m === "scatter" ? "Points" : m === "heatmap" ? "Heatmap" : "Bins"}</button>
                    ))}
                </div>
                {mode === "heatmap" && (
                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <span style={{ fontSize: "0.72em", opacity: 0.75, whiteSpace: "nowrap" }}>render</span>
                        {(["c", "legacy", "b"] as HeatRender[]).map(hr => (
                            <button
                                key={hr}
                                onClick={() => setHeatRender(hr)}
                                style={{
                                    padding: "0.2em 0.5em",
                                    cursor: "pointer",
                                    background: heatRender === hr ? activeBg : "transparent",
                                    color: heatRender === hr ? "#fff" : fg,
                                    border: `1px solid ${heatRender === hr ? activeBg : fg}`,
                                    borderRadius: 3,
                                    fontSize: "0.85em",
                                    flex: 1,
                                }}
                            >{hr === "legacy" ? "Legacy" : hr.toUpperCase()}</button>
                        ))}
                    </div>
                )}
                {mode === "heatmap" && heatRender === "c" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 6 }}>
                        <NumberSlider
                            label="blur px" min={0.25} max={4} step={0.25}
                            value={heatSigUrl ?? HEAT_C_SIGMA_PX} defaultValue={HEAT_C_SIGMA_PX}
                            onChange={setHeatSigUrl} reset={() => setHeatSigUrl(null)}
                        />
                        <NumberSlider
                            label="cell px (↓finer)" min={0.5} max={4} step={0.25}
                            value={heatCpxUrl ?? HEAT_C_PX_TARGET} defaultValue={HEAT_C_PX_TARGET}
                            onChange={setHeatCpxUrl} reset={() => setHeatCpxUrl(null)}
                        />
                        <NumberSlider
                            label="opacity" min={0.2} max={1} step={0.05}
                            value={heatOpUrl ?? HEAT_C_OPACITY} defaultValue={HEAT_C_OPACITY}
                            onChange={setHeatOpUrl} reset={() => setHeatOpUrl(null)}
                        />
                        <NumberSlider
                            label="floor" min={0} max={0.6} step={0.05}
                            value={heatFloorUrl ?? HEAT_C_FLOOR} defaultValue={HEAT_C_FLOOR}
                            onChange={setHeatFloorUrl} reset={() => setHeatFloorUrl(null)}
                        />
                        {heatLevelInfo && (
                            <div style={{ fontSize: "0.72em", opacity: 0.7 }}>
                                S2 l{heatLevelInfo.level} · {heatLevelInfo.cellPx.toFixed(1)} px/cell
                                {heatLevelInfo.nextZoom !== null && ` · l${heatLevelInfo.nextLevel} at z${heatLevelInfo.nextZoom.toFixed(1)}`}
                            </div>
                        )}
                    </div>
                )}
                {mode === "bins" && (
                    <>
                        <CellPxTargetSlider
                            value={cellPxTarget}
                            onChange={setCellPxTarget}
                            auto={cellAuto}
                            onAutoChange={setHexAuto}
                            pickerInfo={pickerInfo}
                            zoom={effectiveView?.zoom}
                        />
                        <label style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" }}>
                            <span style={{ fontSize: "0.78em" }}>Height scale: <b>{heightScale.toFixed(2)}</b></span>
                            <input
                                type="range" min={0} max={1} step={0.05}
                                value={heightScale}
                                onChange={e => setHeightScale(Number(e.target.value))}
                                style={{ width: 100 }}
                            />
                        </label>
                        <NumberSlider
                            label="Pitch" unit="°" min={0} max={85} step={1}
                            value={pitch} onChange={setPitch}
                            defaultValue={45} reset={() => setPitch(45)}
                        />
                        <NumberSlider
                            label="Bearing" unit="°" min={0} max={360} step={1}
                            value={bearing} onChange={setBearing}
                            defaultValue={0} reset={() => setBearing(0)}
                        />
                        <ZoomResChart
                            currentZoom={effectiveView?.zoom ?? 7}
                            currentLat={effectiveView?.latitude ?? 40.7}
                            currentRes={pickerInfo?.levels.find(l => l.isCurrent)?.res ?? s2Level ?? S2_FALLBACK_LEVEL}
                            s2Level={s2Level}
                            viewportAreaPx={(() => { const [w, h] = viewportDims(fullScreen); return w * h })()}
                            budget={viewportBudget}
                            fetched={result.status === "ready" && result.plan?.kind === "cell" ? result.plan.cellCount : undefined}
                            fetchedBytes={result.status === "ready" && result.plan?.kind === "cell" ? result.plan.fetchedBytes : undefined}
                            inViewport={renderCells?.cells.length}
                            actualVp={typeof window !== "undefined" ? [window.innerWidth, window.innerHeight] : undefined}
                            clampedVp={viewportDims(fullScreen)}
                            targetPx={cellPxTarget}
                        />
                    </>
                )}
                <label
                    title="Faintly draw the roads you can hover / tap to select (from zoom 9: major roads, more as you zoom in)"
                    style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.85em", margin: "4px 0", cursor: "pointer" }}
                >
                    <input
                        type="checkbox"
                        checked={roadNet === "on"}
                        onChange={e => setRoadNet(e.target.checked ? "on" : "off")}
                        style={{ margin: 0 }}
                    />
                    Show selectable roads
                </label>
                <DebugSection
                    open={debugOpen}
                    onToggle={() => setDebugOpen(!debugOpen)}
                    theme={actualTheme}
                    fg={fg}
                >
                    <div style={{
                        padding: "4px 8px",
                        marginBottom: 6,
                        border: `1px solid ${actualTheme === "dark" ? "#6db3f2" : "#0066cc"}`,
                        borderRadius: 3,
                        fontSize: "0.78em",
                        color: actualTheme === "dark" ? "#6db3f2" : "#0066cc",
                    }}>
                        cells-api — {apiResult.plan
                            ? `${apiResult.plan.source} l${apiResult.plan.res}, ${apiResult.plan.cellCount ?? "—"} cells`
                            : apiResult.status}
                    </div>
                    {effectiveView && (() => {
                        const renderRes = pickS2LevelForPixels(cellPxTarget, effectiveView.zoom, effectiveView.latitude)
                        const planRes = result.plan?.res ?? null
                        // `coarsenHexes` no-ops when target ≥ source (can't
                        // refine), so what we actually display is `min` of
                        // the two — never finer than what the data provides.
                        const effectiveRes = planRes !== null ? Math.min(renderRes, planRes) : renderRes
                        return (
                            <DebugOverlay
                                viewState={effectiveView}
                                plan={(() => {
                                    if (!result.plan) return null
                                    if (result.plan.kind !== "cell" || !renderCells?.coarsenedFrom) return result.plan
                                    return {
                                        ...result.plan,
                                        reason: `${result.plan.reason ?? `r${result.plan.res}`} · coarsened r${renderCells.coarsenedFrom}→r${renderCells.res} (cap ${CELLS_MAX / 1000}k)`,
                                    }
                                })()}
                                renderRes={renderRes}
                                effectiveRes={renderCells?.res ?? effectiveRes}
                                cellPxTarget={cellPxTarget}
                                rowCount={
                                    renderCells?.cells.length
                                    ?? (result.status === "ready" ? result.data.length : undefined)
                                }
                                fetchState={
                                    result.status === "loading" ? "loading"
                                    : result.status === "ready" && result.refetching ? "refetching"
                                    : "idle"
                                }
                                onHoverRes={setGridOverlayRes}
                                theme={actualTheme}
                            />
                        )
                    })()}
                </DebugSection>
            </div>
            )}
            {/* "Back to charts" (fullscreen) / "Open full-screen" (embed) lives
             *  bottom-left so it doesn't collide with the Legend (top-left),
             *  scope pill (top-center), drawer (top-right), or use-kbd's
             *  SpeedDial (viewport's bottom-right). */}
            {(fullScreen ? detailsHref : fullScreenHref) && (
                <a
                    href={(fullScreen ? detailsHref : fullScreenHref) as string}
                    title={fullScreen ? "Back to charts" : "Open full-screen"}
                    aria-label={fullScreen ? "Back to charts view" : "Open map in full-screen view"}
                    style={{
                        position: "absolute", bottom: 8, left: 8, zIndex: 50,
                        background: bg, color: fg,
                        padding: "0.3em", borderRadius: 4,
                        border: `1px solid ${actualTheme === "dark" ? "#444" : "#ccc"}`,
                        display: "inline-flex", alignItems: "center", justifyContent: "center",
                        textDecoration: "none", lineHeight: 1,
                    }}
                >
                    {fullScreen ? <FiMinimize2 size={14} /> : <FiMaximize2 size={14} />}
                </a>
            )}
            {/* Full-screen route has no page-level top nav, so surface a
             *  brand/home link (top-left, above the Legend) as the universal
             *  "click the wordmark to get back to the site" affordance. The
             *  bottom-left minimize button is contextual (up one level to the
             *  region's charts); this always goes to the homepage. */}
            {fullScreen && (
                <a
                    href="/"
                    title="Back to NJ Crashes home"
                    aria-label="Back to NJ Crashes home"
                    style={{
                        position: "absolute", top: 8, left: 8, zIndex: 51,
                        background: bg, color: fg,
                        padding: "4px 8px", borderRadius: 4,
                        border: `1px solid ${actualTheme === "dark" ? "#444" : "#ccc"}`,
                        display: "inline-flex", alignItems: "center", gap: 5,
                        textDecoration: "none", lineHeight: 1,
                        fontSize: "0.8em", fontWeight: 600, whiteSpace: "nowrap",
                    }}
                >
                    <FiHome size={13} />
                    {!chrome?.homeIconOnly && <span>NJ Crashes</span>}
                </a>
            )}
            <Legend
                theme={actualTheme}
                severities={severities}
                onToggle={toggleSeverity}
                fullScreen={fullScreen}
                top={chrome?.legendTop}
            />
            {emptySeverities && result.status === "ready" && (
                <div style={{
                    position: "absolute", inset: 0, zIndex: 45,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    background: actualTheme === "dark" ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.5)",
                    color: fg, fontSize: "0.9em", pointerEvents: "none",
                }}>
                    <div style={{
                        background: bg, padding: "0.5em 0.8em", borderRadius: 4,
                        border: `1px solid ${actualTheme === "dark" ? "#444" : "#ccc"}`,
                    }}>
                        Select at least one severity
                    </div>
                </div>
            )}
        </div>
        </>
    )
}

function formatSeverityPhrase(severities: Set<"f" | "i" | "p">): string {
    if (severities.size === 0) return "No"
    if (severities.size === 3) return "All reported"
    const parts: string[] = []
    if (severities.has("f")) parts.push("Fatal")
    if (severities.has("i")) parts.push("Injury")
    if (severities.has("p")) parts.push("Other")
    if (parts.length === 1) return parts[0]
    if (parts.length === 2) return `${parts[0]} & ${parts[1].toLowerCase()}`
    return parts.join(", ")
}

function LoadingOverlay({ theme }: { theme: "light" | "dark" }) {
    const fg = theme === "dark" ? "#e0e0e0" : "#333"
    const border = theme === "dark" ? "#666" : "#888"
    const keyframes = `@keyframes hccs-spin { to { transform: rotate(360deg) } }`
    return (
        <div style={{
            position: "absolute", inset: 0, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", gap: 8, color: fg,
            fontSize: "0.9em",
        }}>
            <style>{keyframes}</style>
            <div style={{
                width: 24, height: 24, borderRadius: "50%",
                border: `2px solid ${border}`, borderTopColor: "transparent",
                animation: "hccs-spin 0.8s linear infinite",
            }} />
            <div>Loading map…</div>
        </div>
    )
}

/** Bare spinning ring. Caller positions it (corner overlay or inline in
 *  the drawer header). */
function SpinnerCircle({ theme, size = 16 }: { theme: "light" | "dark"; size?: number }) {
    const border = theme === "dark" ? "#aaa" : "#555"
    return (
        <>
            <style>{`@keyframes hccs-spin { to { transform: rotate(360deg) } }`}</style>
            <div style={{
                width: size, height: size, borderRadius: "50%", flexShrink: 0,
                border: `2px solid ${border}`, borderTopColor: "transparent",
                animation: "hccs-spin 0.8s linear infinite",
            }} />
        </>
    )
}

/** Subtle top-right spinner shown while a background refetch is in flight
 *  (e.g. zoom crossed a hex-resolution threshold). Used only when the
 *  controls drawer is closed — when open, the spinner moves into the
 *  drawer header (the open drawer would otherwise occlude `right: 72`). */
function RefetchSpinner({ theme }: { theme: "light" | "dark" }) {
    const bg = theme === "dark" ? "rgba(30,30,30,0.6)" : "rgba(255,255,255,0.7)"
    return (
        <div style={{
            // `right: 72` clears the ⚙ gear (right: 8) and ↺ reset
            // (right: 40) buttons shown when the drawer is closed.
            position: "absolute", top: 8, right: 72, zIndex: 50,
            width: 24, height: 24, borderRadius: "50%", padding: 4,
            background: bg, pointerEvents: "none",
            display: "flex", alignItems: "center", justifyContent: "center",
        }}>
            <SpinnerCircle theme={theme} size={16} />
        </div>
    )
}

function Legend({
    theme, severities, onToggle, fullScreen = false, top,
}: {
    theme: "light" | "dark"
    severities: Set<"f" | "i" | "p">
    onToggle: (s: "f" | "i" | "p") => void
    /** In full-screen mode the brand/home link occupies top-left; drop the
     *  Legend below it so they don't overlap. */
    fullScreen?: boolean
    /** Explicit top offset (narrow full-screen maps: below the title pill,
     *  see `mapChrome`); overrides the `fullScreen` default. */
    top?: number
}) {
    const bg = theme === "dark" ? "rgba(30,30,30,0.85)" : "rgba(255,255,255,0.9)"
    const fg = theme === "dark" ? "#e0e0e0" : "#333"
    const items: { key: "f" | "i" | "p"; label: string; color: string }[] = [
        { key: "f", label: "Fatal",  color: "rgb(239,68,68)" },
        { key: "i", label: "Injury", color: "rgb(245,158,11)" },
        { key: "p", label: "Other",  color: "rgb(220,200,90)" },
    ]
    return (
        <div style={{
            position: "absolute", top: top ?? (fullScreen ? 42 : 8), left: 8, zIndex: 50,
            background: bg, color: fg, padding: "4px 8px", borderRadius: 4,
            fontSize: "0.72em", display: "flex", flexDirection: "column", gap: 2,
            border: `1px solid ${theme === "dark" ? "#444" : "#ccc"}`,
        }}>
            {items.map(it => {
                const on = severities.has(it.key)
                return (
                    <button
                        key={it.key}
                        title={on ? `Hide ${it.label}` : `Show ${it.label}`}
                        aria-pressed={on}
                        onClick={() => onToggle(it.key)}
                        style={{
                            display: "flex", alignItems: "center", gap: 6,
                            opacity: on ? 1 : 0.4,
                            background: "transparent", color: fg, border: "none", padding: 0,
                            cursor: "pointer",
                            font: "inherit", textAlign: "left",
                        }}
                    >
                        <span style={{
                            display: "inline-block", width: 10, height: 10,
                            background: it.color, borderRadius: 2,
                        }} />
                        <span>{it.label}</span>
                    </button>
                )
            })}
        </div>
    )
}

/** Drawer widget: 2D chart mapping map-zoom (left axis) to hex-px
 *  size in each of three H3 resolution columns (prev / current / next).
 *
 *  Y-axis (linear in zoom): integer zoom labels on the left. Range =
 *  current zoom ±3.5 — cursor stays centered, ticks slide smoothly.
 *
 *  For each res column: ticks at round pixel sizes (1, 2, 4, 8, 16,
 *  32 px), positioned at the *fractional* zoom that produces exactly
 *  that px for that resolution+latitude:
 *      px = 2 × H3_RADIUS_METERS[r] / mppx
 *      z_at(px, r) = log2( px × 156543 × cos(lat) / (2 × H3_R[r]) )
 *  Since res r+1's cell is ~1/2.65 × of res r, the same round px sits
 *  at a lower zoom in the finer col. Rows are intentionally *not*
 *  v-aligned across cols — that mismatch IS the point of the chart.
 *
 *  Horizontal orange line: the camera's current zoom, so users see
 *  where they are in the mapping at a glance. */
function ZoomResChart({
    currentZoom, currentLat, currentRes, s2Level, viewportAreaPx, budget,
    fetched, fetchedBytes, inViewport, actualVp, clampedVp, targetPx,
}: {
    currentZoom: number
    currentLat: number
    currentRes: number
    /** S2 level the picker would select at this zoom/vp/budget. */
    s2Level?: number | null
    viewportAreaPx: number
    budget: number
    /** Total cells returned across all `/v1/cells` shards for this view
     *  (pre viewport-clip). Undefined while fetch is in flight. */
    fetched?: number
    /** Sum of unique batch-response body sizes (bytes) for this view. */
    fetchedBytes?: number
    /** Cells kept after client-side viewport clip → what actually
     *  renders. Diverges from `fetched` when the fetched cover extends
     *  past the visible bbox. */
    inViewport?: number
    /** Actual browser viewport `[innerWidth, innerHeight]` — for the
     *  embed clamp display. */
    actualVp?: [number, number]
    /** Post-clamp viewport `[w, h]` used by the picker. Shown alongside
     *  actualVp when they differ (embed mode clamps to `[1280, 480]`). */
    clampedVp?: [number, number]
    /** The picker's target cell-diameter (px), post-clamp. Surfaced so a
     *  wrong render is diagnosable from one screenshot. */
    targetPx?: number
}) {
    const H = 180  // chart height in px
    // Center the current zoom in the window; ticks slide smoothly as
    // zoom changes, rather than jumping when the camera crosses an
    // integer-zoom boundary. Window half-width = 3.5 zoom units, so
    // ~7 integer zooms visible at any time.
    const halfWin = 3.5
    const zMin = currentZoom - halfWin
    const zMax = currentZoom + halfWin
    const yFor = (z: number) => ((zMax - z) / (zMax - zMin)) * H
    const cosLat = Math.cos(currentLat * Math.PI / 180)
    // Effective (pickMult-scaled) edge at a level, so the chart's px ticks
    // line up with the transition lines it draws from the picker itself.
    const edgeMeters = (r: number): number => s2PickEdgeMeters(r, S2_PICK_MULT)
    const zForPxRes = (px: number, r: number): number =>
        Math.log2((px * 156543 * cosLat) / (edgeMeters(r) || 1))

    const roundPx = [0.5, 1, 2, 4, 8, 16, 32]
    const resTable = S2_EDGE_METERS
    const resCols = [currentRes - 1, currentRes, currentRes + 1].filter(r => r in resTable)
    const resLabel = (r: number) => `l${r}`
    const intZooms: number[] = []
    for (let z = Math.ceil(zMin); z <= Math.floor(zMax); z++) intZooms.push(z)

    // Res-transition zooms in the visible window: scan for boundaries where
    // the auto picker flips from r{N} → r{N±1}, so the user can see where
    // pan/zoom will trigger a fetch at a different res (and 20s of new
    // wide-viewport /cells work). Binary-search each 0.1-zoom step where a
    // transition is detected to nail the boundary to ~0.005-zoom precision.
    const transitions: { z: number; from: number; to: number }[] = []
    const coarseStep = 0.1
    const pickAt = (z: number): number => pickerPick(
        z, currentLat, viewportAreaPx, budget,
    )
    let prevRes = pickAt(zMin)
    for (let z = zMin + coarseStep; z <= zMax + 1e-9; z += coarseStep) {
        const r = pickAt(z)
        if (r !== prevRes) {
            let lo = z - coarseStep, hi = z
            for (let i = 0; i < 8; i++) {
                const mid = (lo + hi) / 2
                if (pickAt(mid) === prevRes) lo = mid
                else hi = mid
            }
            transitions.push({ z: (lo + hi) / 2, from: prevRes, to: r })
            prevRes = r
        }
    }

    const zoomColW = 32
    const resColW = 46
    const W = zoomColW + resColW * resCols.length + 8

    // Metrics block: fetched cells + bytes for this view, cells that
    // actually render (viewport-clipped), and the viewport clamp that
    // fed the picker. `fetched` is the pre-clip cover total, so a big
    // `fetched → inViewport` drop means the cover extends past the
    // visible bbox.
    const fmtN = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n)
    const fmtKB = (b: number) => b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`
    const vpClamped = actualVp && clampedVp && (actualVp[0] !== clampedVp[0] || actualVp[1] !== clampedVp[1])

    return (
        <div style={{
            marginTop: 4, paddingTop: 4, borderTop: "1px solid rgba(128,128,128,0.25)",
            fontSize: "0.85em", opacity: 0.9,
        }}>
            <div style={{
                opacity: 0.85, marginBottom: 4, lineHeight: 1.35,
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            }}>
                <div>
                    fetched:{" "}
                    <span style={{ fontWeight: 600 }}>{fetched != null ? fmtN(fetched) : "…"}</span>
                    {" · "}
                    <span style={{ fontWeight: 600 }}>{fetchedBytes != null ? fmtKB(fetchedBytes) : "…"}</span>
                    {" · in-vp: "}
                    <span style={{ fontWeight: 600 }}>{inViewport != null ? fmtN(inViewport) : "…"}</span>
                </div>
                <div style={{ opacity: 0.7 }}>
                    vp:{" "}
                    {actualVp ? `${actualVp[0]}×${actualVp[1]}` : "?"}
                    {vpClamped && clampedVp && (
                        <span style={{ color: "#e0803a" }}>{` → ${clampedVp[0]}×${clampedVp[1]} (clamp)`}</span>
                    )}
                    {targetPx != null && (
                        <>
                            {" · target: "}
                            <span style={{ fontWeight: 600 }}>{targetPx.toFixed(1)}px</span>
                        </>
                    )}
                </div>
                {s2Level != null && (
                    <div style={{ opacity: 0.7 }}>
                        s2 l<span style={{ fontWeight: 600 }}>{s2Level}</span>
                    </div>
                )}
            </div>
            <div style={{ opacity: 0.55, marginBottom: 2, fontSize: "0.9em" }}>
                Zoom × S2 px
            </div>
            <svg width={W} height={H + 18} style={{ overflow: "visible", display: "block" }}>
                {/* Column headers */}
                {resCols.map((r, i) => (
                    <text
                        key={r}
                        x={zoomColW + i * resColW + resColW / 2}
                        y={10}
                        fontSize={9}
                        textAnchor="middle"
                        fill="currentColor"
                        fontWeight={r === currentRes ? 700 : 400}
                        opacity={r === currentRes ? 1 : 0.7}
                    >{resLabel(r)}</text>
                ))}
                {/* Integer zoom labels + horizontal guide lines */}
                {intZooms.map(z => (
                    <g key={z} transform={`translate(0, ${16 + yFor(z)})`}>
                        <text x={zoomColW - 2} y={3} fontSize={9} textAnchor="end" fill="currentColor" opacity={0.75}>
                            z={z}
                        </text>
                        <line
                            x1={zoomColW} x2={W}
                            y1={0} y2={0}
                            stroke="currentColor" strokeWidth={0.5} opacity={0.12}
                        />
                    </g>
                ))}
                {/* Per-res round-px ticks */}
                {resCols.map((r, i) => (
                    <g key={r} transform={`translate(${zoomColW + i * resColW}, 16)`}>
                        {roundPx.map(px => {
                            const z = zForPxRes(px, r)
                            if (z < zMin || z > zMax) return null
                            return (
                                <g key={px} transform={`translate(0, ${yFor(z)})`}>
                                    <line x1={0} x2={4} y1={0} y2={0} stroke="currentColor" opacity={0.6} strokeWidth={1} />
                                    <text x={7} y={3} fontSize={9} fill="currentColor" opacity={r === currentRes ? 0.95 : 0.55}>
                                        {px < 1 ? px.toFixed(1) : px}px
                                    </text>
                                </g>
                            )
                        })}
                    </g>
                ))}
                {/* Res-transition boundaries — where zooming will flip the
                 *  picker to a new res (and trigger a fresh /cells fetch at
                 *  a different data volume). Dashed cyan line + a small label
                 *  showing the direction (which res you land in going up
                 *  in zoom, i.e. into the region above the line). */}
                {transitions.map(t => (
                    <g key={t.z.toFixed(3)} transform={`translate(0, ${16 + yFor(t.z)})`}>
                        <line
                            x1={zoomColW} x2={W}
                            y1={0} y2={0}
                            stroke="#4dd0e1"
                            strokeWidth={1}
                            strokeDasharray="3 2"
                            opacity={0.75}
                        />
                        <text
                            x={W - 2} y={-2}
                            fontSize={8.5} textAnchor="end"
                            fill="#4dd0e1" opacity={0.9}
                        >↑ {resLabel(t.to)}</text>
                    </g>
                ))}
                {/* Current-zoom marker */}
                <line
                    x1={zoomColW - 4} x2={W}
                    y1={16 + yFor(currentZoom)} y2={16 + yFor(currentZoom)}
                    stroke="orange" strokeWidth={1.25} opacity={0.85}
                />
                <text
                    x={zoomColW - 6}
                    y={16 + yFor(currentZoom) + 3}
                    fontSize={9} textAnchor="end" fill="orange" fontWeight={700}
                >{currentZoom.toFixed(1)}</text>
            </svg>
        </div>
    )
}

/** Direct-px slider for `cellPxTarget`. Log-spaced on a 0-100 abstract
 *  scale (so each tick is a constant log-px ratio), but always shows the
 *  actual px value alongside. Defaults to 1.2 px on first session use. */
function CellPxTargetSlider({
    value, onChange, auto, onAutoChange, pickerInfo, zoom,
}: {
    value: number
    onChange: (n: number) => void
    auto: boolean
    onAutoChange: (v: boolean) => void
    pickerInfo: {
        levels: { res: number, px: number, isCurrent: boolean }[],
    } | null
    zoom: number | undefined
    /** When `"s2"`, snap-buttons render as `l{level}` (matching the S2
     *  pyramid's naming). Otherwise `r{res}` for H3. */
}) {
    const resLabel = (res: number) => `l${res}`
    const MIN = 0.5, MAX = 30
    const toScale = (v: number) => 100 * (Math.log2(v / MIN) / Math.log2(MAX / MIN))
    const fromScale = (s: number) => MIN * Math.pow(MAX / MIN, s / 100)
    const sliderValue = Math.round(toScale(value))
    const fmtPx = (px: number | null) => px === null ? "–" : (px < 5 ? px.toFixed(1) : String(Math.round(px)))
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" }}>
                <span style={{ fontSize: "0.88em", display: "flex", alignItems: "center", gap: 4 }}>
                    <input
                        type="checkbox"
                        checked={auto}
                        onChange={e => onAutoChange(e.target.checked)}
                        title={"Auto: grow S2 cell px target with zoom (bigger cells when zoomed in). Uncheck for manual control."}
                        style={{ margin: 0 }}
                    />
                    S2 px: <b>{value < 5 ? value.toFixed(1) : Math.round(value)}</b>
                    {auto && <span style={{ opacity: 0.55, marginLeft: 2 }}>(auto)</span>}
                    {zoom !== undefined && (
                        <span style={{ opacity: 0.55, marginLeft: 4 }}>· z={zoom.toFixed(1)}</span>
                    )}
                </span>
                <input
                    type="range" min={0} max={100} step={1}
                    value={sliderValue}
                    disabled={auto}
                    onChange={e => {
                        const px = fromScale(Number(e.target.value))
                        const rounded = px < 5 ? Math.round(px * 10) / 10 : Math.round(px)
                        onChange(Math.max(MIN, Math.min(MAX, rounded)))
                    }}
                    style={{ width: 100, opacity: auto ? 0.4 : 1 }}
                />
            </label>
            {pickerInfo && (
                <div style={{
                    fontSize: "0.88em", opacity: 0.85, paddingLeft: 22, lineHeight: 1.3,
                    display: "flex", gap: 8, alignItems: "center",
                }}>
                    {pickerInfo.levels.map(({ res, px, isCurrent }) => {
                        // Snap value must be `≤` the level's actual px in the
                        // picker's meter-space, so the "finest whose diameter
                        // ≥ target" rule locks onto *this* level rather than
                        // the next coarser one. `Math.round` can nudge above
                        // the actual px (e.g. 1.46 → 1.5) and skip the level;
                        // `Math.floor` (to 0.1 for values <5, to 1 for values
                        // ≥5) is safe on both sides.
                        const snap = px < 5
                            ? Math.floor(px * 10) / 10
                            : Math.floor(px)
                        return isCurrent ? (
                        <span key={res}><b>{resLabel(res)} · {fmtPx(snap)}px</b></span>
                    ) : (
                        <button
                            key={res}
                            type="button"
                            onClick={() => {
                                // Under bins-budget the auto picker is
                                // deterministic from viewport area + budget,
                                // so per-zoom pinning doesn't compose. Set
                                // the target to this level's floored px so the
                                // floor picker locks onto it, and drop out
                                // of auto — otherwise the manual value gets
                                // ignored on the next render. Order matters:
                                // flip auto OFF first (immediate URL write),
                                // then set the target (debounced 100ms).
                                // Swapping this order lets the debounced
                                // `hpx` write race the `ha` write and lose.
                                if (auto) onAutoChange(false)
                                onChange(Math.max(MIN, Math.min(MAX, snap)))
                            }}
                            style={{
                                background: "none", border: "none", padding: 0, color: "inherit",
                                cursor: "pointer", textDecoration: "underline dotted",
                                font: "inherit", opacity: 0.75,
                            }}
                            title={`Snap to ${resLabel(res)} (turns auto off)`}
                        >
                            {resLabel(res)} · {fmtPx(snap)}px
                        </button>
                    )
                    })}
                </div>
            )}
        </div>
    )
}

/** Drawer-friendly numeric slider with inline value, min/max, and a
 *  reset-to-default chip when the user has overridden the default. */
function NumberSlider({
    label, value, onChange, min, max, step, defaultValue, reset, unit,
}: {
    label: string
    value: number
    onChange: (n: number) => void
    min: number
    max: number
    step: number
    defaultValue: number
    reset: () => void
    unit?: string
}) {
    const overridden = value !== defaultValue
    return (
        <label style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" }}>
            <span style={{ fontSize: "0.78em" }}>
                {label}: <b>{Number.isInteger(step) ? Math.round(value) : value}{unit ?? ""}</b>
                {overridden && (
                    <button
                        type="button" onClick={reset} title={`Reset to ${defaultValue}`}
                        style={{
                            marginLeft: 4, padding: "0 4px", fontSize: "0.85em",
                            background: "transparent", color: "inherit", opacity: 0.6,
                            border: "1px solid currentColor", borderRadius: 3, cursor: "pointer",
                        }}
                    >↺</button>
                )}
            </span>
            <input
                type="range" min={min} max={max} step={step}
                value={value}
                onChange={e => onChange(Number(e.target.value))}
                style={{ width: 100 }}
            />
        </label>
    )
}

/** Collapsible "Debug" section in the controls drawer. Click the header to
 *  expand. Open/closed state persists per session via `useSsBool` in the
 *  caller. */
function DebugSection({
    open, onToggle, theme, fg, children,
}: {
    open: boolean
    onToggle: () => void
    theme: "light" | "dark"
    fg: string
    children: ReactNode
}) {
    const dim = theme === "dark" ? "#888" : "#666"
    return (
        <div style={{ marginTop: 6, paddingTop: 4, borderTop: `1px solid ${theme === "dark" ? "#333" : "#ddd"}` }}>
            <button
                type="button" onClick={onToggle}
                title={open ? "Collapse debug" : "Expand debug"}
                aria-expanded={open}
                style={{
                    width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
                    background: "transparent", color: fg, border: "none", padding: "2px 0",
                    cursor: "pointer", font: "inherit", fontSize: "0.82em",
                }}
            >
                <span style={{ color: dim }}>debug</span>
                <span style={{ color: dim }}>{open ? "▾" : "▸"}</span>
            </button>
            {open && <div style={{ marginTop: 4 }}>{children}</div>}
        </div>
    )
}

