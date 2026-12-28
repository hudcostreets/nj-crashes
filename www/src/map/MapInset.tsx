import { useTheme } from "@/src/contexts/ThemeContext"
import { STADIA_TILES, stadiaSlug } from "./stadia"
import css from "./MapInset.module.scss"

const { cos, floor, log, PI, tan } = Math
const TILE = 256

/** A small static map centered on a point: the main map's raster tiles, laid out by hand (no map library), with a pin.
 *  For tooltips; the tiles load when it mounts. */
export function MapInset({ lat, lon, zoom = 16, width = 240, height = 160 }: {
    lat: number
    lon: number
    zoom?: number
    width?: number
    height?: number
}) {
    const { actualTheme } = useTheme()
    const slug = stadiaSlug(actualTheme)
    // Web-Mercator pixel coordinates of the point at `zoom`
    const scale = TILE * 2 ** zoom
    const phi = lat * PI / 180
    const x = (lon + 180) / 360 * scale
    const y = (1 - log(tan(phi) + 1 / cos(phi)) / PI) / 2 * scale
    const left = x - width / 2
    const top = y - height / 2
    const tiles = []
    for (let tx = floor(left / TILE); tx * TILE < left + width; tx++) {
        for (let ty = floor(top / TILE); ty * TILE < top + height; ty++) {
            tiles.push(
                <img
                    key={`${tx}/${ty}`}
                    src={`${STADIA_TILES}/${slug}/${zoom}/${tx}/${ty}@2x.png`}
                    width={TILE}
                    height={TILE}
                    alt=""
                    style={{ left: tx * TILE - left, top: ty * TILE - top }}
                />
            )
        }
    }
    return (
        <div className={css.inset} style={{ width, height }} data-testid="map-inset">
            {tiles}
            <span className={css.pin} />
            <span className={css.attribution}>© Stadia Maps © OpenMapTiles © OpenStreetMap</span>
        </div>
    )
}
