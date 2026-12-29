import { formatSignedParts, parseSignedParts, viewStateParam, type Param } from "use-prms"

/** `llz` URL param: "lat lng zoom pitch bearing" (signed-delim — `+` or
 *  `-` separates instead of `_`, so URLs read like `40.71-74.09+10.84+45+0`).
 *  Pitch/bearing optional; missing pitch falls back to 45 (the deck.gl 3D
 *  tilt default we use for crash-map embeds). Overrides the auto-fit. */
export const llzParam = viewStateParam({
    default: null,
    pitchFallback: 45,
})

export type LatLon = { lat: number, lon: number }

/** `at` URL param: a spot the crash map marks, e.g. the crash a link came from ("lat lon", signed-delim like `llz`:
 *  `39.39211-74.61660`; a space, `+` in a URL, between two positive numbers) */
export const atParam: Param<LatLon | null> = {
    encode: v => v ? formatSignedParts([v.lat.toFixed(5), v.lon.toFixed(5)], " ", true) : undefined,
    decode: s => {
        if (!s) return null
        const [lat, lon] = parseSignedParts(s, " ", true).map(Number)
        return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
    },
}
