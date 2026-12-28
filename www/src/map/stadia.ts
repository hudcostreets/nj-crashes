import type { StyleSpecification } from "maplibre-gl"

declare const __STADIA_VIA_DEV_SERVER__: boolean | undefined

export const STADIA_ATTRIBUTION = '&copy; <a href="https://stadiamaps.com/">Stadia Maps</a>, &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a>, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

/** Stadia serves tiles without a key only to registered domains and localhost. In dev, when the server has a key
 *  (`__STADIA_VIA_DEV_SERVER__`), tiles go through it (absolute, for MapLibre). */
export const STADIA_TILES = import.meta.env.DEV && typeof __STADIA_VIA_DEV_SERVER__ !== 'undefined' && __STADIA_VIA_DEV_SERVER__
    ? `${window.location.origin}/stadia/tiles`
    : "https://tiles.stadiamaps.com/tiles"

export const stadiaSlug = (theme: "light" | "dark") => theme === "dark" ? "alidade_smooth_dark" : "alidade_smooth"

/** A MapLibre style of Stadia's raster tiles, light or dark */
export function stadiaRasterStyle(theme: "light" | "dark"): StyleSpecification {
    return {
        version: 8,
        sources: {
            stadia: {
                type: "raster",
                tiles: [`${STADIA_TILES}/${stadiaSlug(theme)}/{z}/{x}/{y}@2x.png`],
                tileSize: 256,
                attribution: STADIA_ATTRIBUTION,
            },
        },
        layers: [{ id: "stadia", type: "raster", source: "stadia" }],
    }
}
