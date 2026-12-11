import { useEffect } from "react"
import { SECTION_KEY } from "@/src/sections"

/**
 * `index.html` hides the page while a deep link (`?s=<id>` or `#<id>`) is
 * pending, so the page top doesn't flash before the scroll spy lands on the
 * section. Reveal a frame after the section mounts (the spy scrolls to it as
 * it does), or after 5s if it never does.
 */
export function useRevealAtSection() {
    useEffect(() => {
        const root = document.documentElement
        if (root.style.visibility !== 'hidden') return
        const id = new URLSearchParams(window.location.search).get(SECTION_KEY) ?? window.location.hash.slice(1)
        let done = false
        const reveal = () => {
            if (done) return
            done = true
            observer.disconnect()
            window.clearTimeout(timer)
            requestAnimationFrame(() => { root.style.visibility = '' })
        }
        const observer = new MutationObserver(() => { if (document.getElementById(id)) reveal() })
        const timer = window.setTimeout(reveal, 5000)
        if (!id || document.getElementById(id)) reveal()
        else observer.observe(document.body, { childList: true, subtree: true })
        return () => {
            observer.disconnect()
            window.clearTimeout(timer)
        }
    }, [])
}
