import { useMemo } from "react"
import "maplibre-gl/dist/maplibre-gl.css"
import { Map as MapGl, Marker } from "react-map-gl/maplibre"
import { useTheme } from "@/src/contexts/ThemeContext"
import { stadiaRasterStyle } from "./stadia"
import css from "./MapInset.module.scss"

/** A small map centered on a point, with a pin; wheel or pinch to zoom, drag to pan. For tooltips: it starts MapLibre
 *  (already loaded for the page's main map) when it mounts, and the tiles load then. */
export function MapInset({ lat, lon, zoom = 16, width = 260, height = 180 }: {
    lat: number
    lon: number
    zoom?: number
    width?: number
    height?: number
}) {
    const { actualTheme } = useTheme()
    const mapStyle = useMemo(() => stadiaRasterStyle(actualTheme), [actualTheme])
    return (
        <div className={css.inset} style={{ width, height }} data-testid="map-inset">
            <MapGl
                initialViewState={{ latitude: lat, longitude: lon, zoom }}
                mapStyle={mapStyle}
                style={{ width, height }}
                attributionControl={false}
                dragRotate={false}
                touchPitch={false}
            >
                <Marker latitude={lat} longitude={lon} anchor="center">
                    <span className={css.pin} />
                </Marker>
            </MapGl>
            <span className={css.attribution}>© Stadia Maps © OpenMapTiles © OpenStreetMap</span>
        </div>
    )
}
