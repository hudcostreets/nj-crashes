import { type RefObject, useEffect, useState } from "react"

/** Touch screens: their maps take two-finger gestures only. */
const COARSE_POINTER = "(pointer: coarse)"
/** How long the hint stays once the finger lifts, */
const HINT_MS = 1500
/** or, without a `touchend`, after the drag starts. The page gets only the drag's first `touchmove`: the browser scrolls
 *  the rest. */
const HINT_MAX_MS = 4000

/**
 * "Cooperative" touch gestures for a deck.gl map in a scrolling page, like MapLibre's `cooperativeGestures` and Google
 * Maps' `gestureHandling: 'cooperative'` (deck.gl has no such option). On touch screens:
 * - A one-finger drag scrolls the page (`touch-action: pan-x pan-y`, for deck's `touchAction`), and shows a hint.
 * - Two fingers move the map: deck's pinch zooms about, and follows, the point between them (and rotates; a two-finger
 *   drag up or down tilts). Their `touchmove`s are cancelled, so the page doesn't scroll as well.
 * Taps still reach the map, and mouse input is unchanged.
 */
export function useCooperativeGestures(ref: RefObject<HTMLElement | null>) {
    const [coarse] = useState(() => typeof window !== "undefined" && window.matchMedia(COARSE_POINTER).matches)
    const [hint, setHint] = useState(false)
    useEffect(() => {
        const el = ref.current
        if (!coarse || !el) return
        let timer: ReturnType<typeof setTimeout> | undefined
        const hideIn = (ms: number) => {
            clearTimeout(timer)
            timer = setTimeout(() => setHint(false), ms)
        }
        const onMove = (e: TouchEvent) => {
            if (e.touches.length >= 2) {
                if (e.cancelable) e.preventDefault()
                clearTimeout(timer)
                setHint(false)
            } else {
                setHint(true)
                hideIn(HINT_MAX_MS)
            }
        }
        const onEnd = () => hideIn(HINT_MS)
        // Not passive: `preventDefault` is what keeps the page still under two fingers
        el.addEventListener("touchmove", onMove, { passive: false })
        el.addEventListener("touchend", onEnd)
        el.addEventListener("touchcancel", onEnd)
        return () => {
            el.removeEventListener("touchmove", onMove)
            el.removeEventListener("touchend", onEnd)
            el.removeEventListener("touchcancel", onEnd)
            clearTimeout(timer)
        }
    }, [ref, coarse])
    return { touchAction: coarse ? "pan-x pan-y" as const : "none" as const, hint }
}

/** The hint over the map, while one finger scrolls the page past it. */
export function GestureHint({ show }: { show: boolean }) {
    return (
        <div
            data-testid="map-gesture-hint"
            aria-hidden={!show}
            style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(0, 0, 0, 0.45)",
                color: "#fff",
                fontSize: "1.1em",
                pointerEvents: "none",
                opacity: show ? 1 : 0,
                transition: "opacity 0.3s",
                zIndex: 2,
            }}
        >
            Use two fingers to move the map
        </div>
    )
}
