/** Short human-readable durations, for status lines. */

const { floor, round } = Math

/** "3 hours ago", "2 days ago". */
export function ago(ms: number): string {
    const min = floor(ms / 60_000)
    if (min < 1) return "just now"
    if (min < 60) return `${min} minute${min === 1 ? "" : "s"} ago`
    const hr = floor(min / 60)
    if (hr < 48) return `${hr} hour${hr === 1 ? "" : "s"} ago`
    const days = floor(hr / 24)
    return `${days} days ago`
}

/** "4m 12s", "1h 3m". */
export function duration(ms: number): string {
    const s = round(ms / 1000)
    if (s < 60) return `${s}s`
    const m = floor(s / 60)
    if (m < 60) return `${m}m ${s % 60}s`
    return `${floor(m / 60)}h ${m % 60}m`
}
