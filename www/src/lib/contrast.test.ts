import { describe, expect, it } from 'vitest'
import { contrastRatio, contrastText, DARK_TEXT, LIGHT_TEXT, luminance } from './contrast'

describe('contrastText', () => {
    it('picks the label color with more contrast on each chart fill', () => {
        const fills = {
            // NJ DOT severities (dark theme), then Car Crash Deaths' victim types
            fatal: '#EF553B', injury: '#FFA500', other: '#D4C870',
            cyclists: '#7c5295', drivers: '#a94c9a', pedestrians: '#d85a6a', passengers: '#f08030',
        }
        expect(Object.fromEntries(Object.entries(fills).map(([k, v]) => [k, contrastText(v, 'x')]))).toEqual({
            fatal: DARK_TEXT, injury: DARK_TEXT, other: DARK_TEXT,
            cyclists: LIGHT_TEXT, drivers: LIGHT_TEXT, pedestrians: DARK_TEXT, passengers: DARK_TEXT,
        })
    })
    it('falls back for fills it can\'t read', () => {
        expect([contrastText(undefined, 'fb'), contrastText('rgba(0,0,0,0.5)', 'fb'), contrastText('red', 'fb')]).toEqual(['fb', 'fb', 'fb'])
    })
    it('computes WCAG luminance and ratios', () => {
        expect([luminance('#000000'), luminance('#ffffff'), luminance('ffffff')]).toEqual([0, 1, 1])
        expect(contrastRatio(0, 1)).toBe(21)
        // Orange with white text: about 2:1, which is why labels on it were unreadable
        expect(Number(contrastRatio(luminance('#FFA500')!, 1).toFixed(2))).toBe(1.97)
    })
})
