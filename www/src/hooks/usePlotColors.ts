import { useMemo } from 'react'
import { useTheme } from 'pltly/react/svg'

export type PlotColors = {
  plotBg: string
  paperBg: string
  gridColor: string
  textColor: string
  legendBg: string
}

/** The plots' colors, from the theme: one object per theme, so memos keyed on it recompute only when it changes */
export function usePlotColors(): PlotColors {
  const { theme } = useTheme()
  return useMemo(() => ({
    plotBg: 'transparent',
    paperBg: 'transparent',
    gridColor: theme.grid,
    textColor: theme.font,
    legendBg: theme.annBg,
  }), [theme.grid, theme.font, theme.annBg])
}
