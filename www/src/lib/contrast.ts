/** WCAG relative luminance of a `#rrggbb` color (0 black … 1 white), or `null` for anything else. */
export function luminance(hex: string): number | null {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex)
    if (!m) return null
    const [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255)
    const lin = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio between two luminances (1 … 21). */
export const contrastRatio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

export const DARK_TEXT = '#111111'
export const LIGHT_TEXT = '#ffffff'

/** Text color for a label drawn on `fill`: near-black or white, whichever contrasts more. They tie at luminance ~0.18,
 *  so mid-tones (orange, salmon) take black. `fallback` for a fill that isn't `#rrggbb`. */
export function contrastText(fill: string | undefined, fallback: string): string {
    const L = fill ? luminance(fill) : null
    if (L === null) return fallback
    return contrastRatio(L, luminance(DARK_TEXT)!) >= contrastRatio(L, 1) ? DARK_TEXT : LIGHT_TEXT
}
