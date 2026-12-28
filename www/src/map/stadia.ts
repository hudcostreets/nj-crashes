import type { StyleSpecification } from "maplibre-gl"

export const STADIA_ATTRIBUTION = '&copy; <a href="https://stadiamaps.com/">Stadia Maps</a>, &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a>, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

/** Stadia serves tiles without a key only to registered domains and localhost. A dev server reached by another name
 *  (e.g. `m3:4017`) adds a key, `VITE_STADIA_API_KEY` from the untracked `.env.development.local` (a key on a dev-only
 *  Stadia property), which Vite loads for the dev server only, never for `vite build`. */
const devKey = import.meta.env.DEV ? import.meta.env.VITE_STADIA_API_KEY : undefined
const keyParam = devKey ? `?api_key=${devKey}` : ""

export const stadiaSlug = (theme: "light" | "dark") => theme === "dark" ? "alidade_smooth_dark" : "alidade_smooth"

/** A MapLibre style of Stadia's raster tiles, light or dark */
export function stadiaRasterStyle(theme: "light" | "dark"): StyleSpecification {
    return {
        version: 8,
        sources: {
            stadia: {
                type: "raster",
                tiles: [`https://tiles.stadiamaps.com/tiles/${stadiaSlug(theme)}/{z}/{x}/{y}@2x.png${keyParam}`],
                tileSize: 256,
                attribution: STADIA_ATTRIBUTION,
            },
        },
        layers: [{ id: "stadia", type: "raster", source: "stadia" }],
    }
}
