import { useEffect, useMemo, useState } from "react"
import "maplibre-gl/dist/maplibre-gl.css"
import { Layer, Map as MapGl, Marker, Source } from "react-map-gl/maplibre"
import { Link } from "react-router-dom"
import { S2CellId, S2LatLng } from "nodes2ts"
import type { FeatureCollection, Point } from "geojson"
import { useTheme } from "@/src/contexts/ThemeContext"
import { normalize } from "@/src/county"
import { usePageFilters, YEAR_RANGE_DEFAULT } from "@/src/PageFiltersContext"
import { CELLS_API_BASE } from "./config"
import { atParam, llzParam } from "./llz"
import { stadiaRasterStyle } from "./stadia"
import css from "./MapInset.module.scss"

const { cos, min, PI, sqrt } = Math

/** S2 level of the nearby crashes: cells ~10 m across, about 10 px at the inset's zoom */
const NEARBY_RES = 20

/** Crash counts in one S2 cell, from the cells API (`crashes-cells-api`) */
type CellCounts = { cellid: string, n_fatal: number, n_inj_ped: number, n_inj_other: number, n_pdo: number }

const nearbyCache = new Map<string, Promise<CellCounts[]>>()

/** The cells API's cells in a box, each fetched once per page load */
function fetchNearby(url: string): Promise<CellCounts[]> {
    let p = nearbyCache.get(url)
    if (!p) {
        p = fetch(url)
            .then(r => r.ok ? r.json() : Promise.reject(new Error(`cells API ${r.status}`)))
            .then(d => d.cells as CellCounts[])
        p.catch(() => nearbyCache.delete(url))
        nearbyCache.set(url, p)
    }
    return p
}

/** Worst severity's color, as on the crash map */
const SEVERITY_COLOR = { f: "#ef4444", i: "#f59e0b", p: "#dcc85a" }

/** The crashes in a box around a point (the inset's view, with room to pan), as faded dots: one per S2 cell, sized by
 *  its crashes and colored by the worst. Same years as the page's filter. */
function useNearby(lat: number, lon: number, zoom: number, width: number, height: number): FeatureCollection<Point> | null {
    const filters = usePageFilters()
    const [y0, y1] = filters?.yearRange ?? YEAR_RANGE_DEFAULT
    const url = useMemo(() => {
        // MapLibre's 512px tiles: metres per pixel at this zoom and latitude
        const mpp = 40075016 * cos(lat * PI / 180) / (512 * 2 ** zoom)
        const dLat = height * mpp / 111320, dLon = width * mpp / (111320 * cos(lat * PI / 180))
        const [w, e, s, n] = [lon - dLon, lon + dLon, lat - dLat, lat + dLat]
        const shard = S2CellId.fromPoint(S2LatLng.fromDegrees(lat, lon).toPoint()).parentL(4).toToken()
        const polygon = [[w, n], [e, n], [e, s], [w, s], [w, n]].flatMap(([x, y]) => [x.toFixed(4), y.toFixed(4)]).join(",")
        const params = new URLSearchParams({
            cells: shard, res: String(NEARBY_RES), shard_res: "4", years: `${y0}-${y1}`, severities: "fip", polygon,
        })
        return `${CELLS_API_BASE}/v1/cells?${params}`
    }, [lat, lon, zoom, width, height, y0, y1])
    const [cells, setCells] = useState<CellCounts[] | null>(null)
    useEffect(() => {
        let live = true
        // No dots is fine where the API is unreachable (the crash's own pin still shows)
        fetchNearby(url).then(c => { if (live) setCells(c) }, () => { if (live) setCells([]) })
        return () => { live = false }
    }, [url])
    return useMemo(() => cells && {
        type: "FeatureCollection",
        features: cells.map(c => {
            const ll = S2LatLng.fromPoint(S2CellId.fromToken(c.cellid).toPoint())
            const n = c.n_fatal + c.n_inj_ped + c.n_inj_other + c.n_pdo
            const sev = c.n_fatal ? "f" : c.n_inj_ped + c.n_inj_other ? "i" : "p"
            return {
                type: "Feature",
                geometry: { type: "Point", coordinates: [ll.lngDegrees, ll.latDegrees] },
                properties: { color: SEVERITY_COLOR[sev], r: min(2.5 + 1.2 * sqrt(n), 9), n },
            }
        }),
    }, [cells])
}

/** A small map centered on a crash, with a pin; the other crashes around it are faded dots. Wheel or pinch to zoom,
 *  drag to pan. Under it, links to the crash map: centered here, and of the crash's town and county (`region`, names
 *  as in `cc2mc2mn`). For tooltips: it starts MapLibre (already loaded for the page's main map) when it mounts, and the
 *  tiles load then. */
export function MapInset({ lat, lon, zoom = 16, width = 260, height = 180, region }: {
    lat: number
    lon: number
    zoom?: number
    width?: number
    height?: number
    region?: { county: string, muni?: string }
}) {
    const { actualTheme } = useTheme()
    const mapStyle = useMemo(() => stadiaRasterStyle(actualTheme), [actualTheme])
    const nearby = useNearby(lat, lon, zoom, width, height)
    const countyPath = region && `/map/${normalize(region.county)}`
    const muniPath = region?.muni && `${countyPath}/${normalize(region.muni)}`
    const llz = llzParam.encode({ latitude: lat, longitude: lon, zoom, pitch: 0, bearing: 0 })
    // `at`: the crash map marks this spot
    const at = atParam.encode({ lat, lon })!
    const here = `${muniPath ?? countyPath ?? "/map"}?${new URLSearchParams(llz ? { llz, at } : { at })}`
    return (
        <div className={css.wrap} style={{ width }} data-testid="map-inset">
            <div className={css.inset} style={{ width, height }}>
                <MapGl
                    initialViewState={{ latitude: lat, longitude: lon, zoom }}
                    mapStyle={mapStyle}
                    style={{ width, height }}
                    attributionControl={false}
                    dragRotate={false}
                    touchPitch={false}
                >
                    {nearby && (
                        <Source id="nearby" type="geojson" data={nearby}>
                            <Layer
                                id="nearby"
                                type="circle"
                                paint={{
                                    "circle-color": ["get", "color"],
                                    "circle-radius": ["get", "r"],
                                    "circle-opacity": 0.45,
                                    "circle-stroke-width": 0.5,
                                    "circle-stroke-color": "rgba(0, 0, 0, 0.35)",
                                }}
                            />
                        </Source>
                    )}
                    <Marker latitude={lat} longitude={lon} anchor="center">
                        <span className={css.pin} />
                    </Marker>
                </MapGl>
                <span className={css.attribution}>© Stadia Maps © OpenMapTiles © OpenStreetMap</span>
            </div>
            <div className={css.links}>
                <Link to={here}>Open in crash map ↗</Link>
                {muniPath && <Link to={muniPath}>{region!.muni}</Link>}
                {countyPath && <Link to={countyPath}>{region!.county} County</Link>}
            </div>
        </div>
    )
}
