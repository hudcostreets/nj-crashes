/**
 * Legends with an item per year (26 and counting): narrow symbols, set close to their labels. At the bottom, rows
 * that balance and fill the figure's width, e.g. 26 at up to 7 a row as 7, 7, 6, 6.
 */
export function yearLegend(position: 'bottom' | 'right', textColor: string) {
    return {
        font: { color: textColor },
        traceorder: 'normal' as const,
        itemwidth: 12,
        itemtextgap: 4,
        ...(position === 'right' ? {
            orientation: 'v' as const,
            // As tall as the plot: tighter rows, then a smaller font, to list every year; past that it scrolls,
            // starting at the current year.
            maxheight: 1,
            overflow: 'shrink' as const,
            scrollstart: 'end' as const,
            x: 1.02,
            xanchor: 'left' as const,
            y: 1,
            yanchor: 'top' as const,
        } : {
            orientation: 'h' as const,
            rows: 'fill' as const,
            // At the figure's bottom edge, its rows as wide as the figure (the plot area is narrower by the y-axis
            // labels); it reserves its height there. Both refs: with only `xref`, the margin it reserves is the right one.
            xref: 'container' as const,
            yref: 'container' as const,
            x: 0.5,
            xanchor: 'center' as const,
            y: 0,
            yanchor: 'bottom' as const,
        }),
    }
}
