import { useTheme } from 'pltly/react/svg'

export type PlotColors = {
  plotBg: string
  paperBg: string
  gridColor: string
  textColor: string
  legendBg: string
}

export function usePlotColors(): PlotColors {
  const { theme } = useTheme()
  return {
    plotBg: 'transparent',
    paperBg: 'transparent',
    gridColor: theme.grid,
    textColor: theme.font,
    legendBg: theme.annBg,
  }
}

/** A hover box on the page's colors (`CrashPlot`'s), for unified hover: plotly's default box is the trace's color, often
 *  too close to the text's. */
export const themedHoverLabel = (colors: PlotColors, isDark: boolean) => ({
  bgcolor: isDark ? 'rgba(20, 22, 34, 0.98)' : 'rgba(252, 252, 255, 0.98)',
  bordercolor: colors.gridColor,
  font: { color: colors.textColor, size: 13, family: 'system-ui, sans-serif' },
  align: 'left' as const,
})
