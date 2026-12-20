import { useEffect, useState } from "react"

/** `el`'s width, kept current by a `ResizeObserver`; `initial` until `el` is set. Pass an element held in state
 *  (`const [el, setEl] = useState<HTMLDivElement | null>(null)`, `ref={setEl}`), so one that mounts after the first
 *  render (behind a loading state) is measured too: a `useRef` read in a mount-only effect never sees it. */
export function useElementWidth(el: HTMLElement | null, initial: number): number {
    const [width, setWidth] = useState(initial)
    useEffect(() => {
        if (!el) return
        const update = () => setWidth(el.clientWidth)
        update()
        const observer = new ResizeObserver(update)
        observer.observe(el)
        return () => observer.disconnect()
    }, [el])
    return width
}
