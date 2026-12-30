import React from "react"
import type { Layout, Trace } from "pltly/svg"
import { SvgBackend, type SvgBackendProps } from "pltly/react/svg"
import { pan } from "pltly/svg/modules"
import type { StyleFn } from "pltly/interaction"

export type LegendHandlers = {
    /** Called when active trace changes (hovered or solo'd). null = none active. */
    onActiveTrace?: (name: string | null) => void
    /** Called when hover trace changes (transient). null = not hovering. */
    onHoverTrace?: (name: string | null) => void
    /** Called when solo/pin changes (click only, not hover). null = unpinned. */
    onSoloTrace?: (name: string | null) => void
    /** The pinned trace, when the caller owns it (with `onSoloTrace`); `null`: none. Omit to let pltly own it. */
    soloTrace?: string | null
    onResetSolo?: () => void
}

export type OtherHandlers = {
    onHover?: (event: any) => void
    onUnhover?: (event: any) => void
    onClickAnnotation?: (event: { index: number; annotation: any; fullAnnotation: any }) => void
    onHoverAnnotation?: (event: { index: number; annotation: any; fullAnnotation: any }) => void
    onUnhoverAnnotation?: (event: { index: number; annotation: any; fullAnnotation: any }) => void
}

export type Props = {
    id?: string
    data: Trace[]
    layout: Layout
    className?: string
    /** Disable pltly's built-in fade (for plots that apply their own custom fade).
     *  Legend hover detection and solo/pin still work when callbacks are provided. */
    disableFade?: boolean
    /** Disable pltly's solo/pin on legend click (but still allow hover detection) */
    disableSolo?: boolean
    /** Fade the non-associated Y-axis on dual-axis plots when a trace is highlighted */
    fadeInactiveAxis?: boolean
    /** Font-weight for active legend items. Pass 'normal' to disable bolding
     *  (prevents flicker at legend-item boundaries on hover). */
    boldWeight?: number | 'bold' | 'normal'
    /** Style override for the active trace (passed through to pltly). */
    activeStyle?: StyleFn
    /** Style override for non-active traces while a trace is active. */
    inactiveStyle?: StyleFn
    /** `false` warns about, and ignores, attributes pltly's SVG renderer doesn't support, instead of throwing. */
    strict?: boolean
    /** With `hovermode: 'x unified'`: keep the hover box's top here, px from the figure's top. */
    unifiedHoverY?: number
    /** What the figure needs from `pltly/svg/modules` (e.g. `heatmap`); drag-to-zoom needs `pan` (without it, `dragmode` defaults to `false`). */
    modules?: SvgBackendProps['modules']
    /** Every legend item event (a click or hover on its swatch or label); `false` skips pltly's own action. */
    onLegendItem?: SvgBackendProps['onLegendItem']
    /** A legend item's tip over its swatch or its label (null: none). */
    legendTip?: SvgBackendProps['legendTip']
    /** Legend items toggled off (controlled), and their changes. */
    hiddenTraces?: SvgBackendProps['hiddenTraces']
    onHiddenTracesChange?: SvgBackendProps['onHiddenTracesChange']
    /** A heatmap's colorbar under the pointer (or dragged, or stepped with its keys): the value, the values it picks and
     *  how many cells match; `null` when it ends. */
    onColorbarHover?: SvgBackendProps['onColorbarHover']
    /** The colorbar highlight marker's text for a value (and the bar's `aria-valuetext`). */
    colorbarLabel?: SvgBackendProps['colorbarLabel']
    /** Touch (`touch: 'scrub'`, …), the wheel, double-clicks: see pltly's `SvgConfig`. */
    config?: SvgBackendProps['config']
    /** Buttons on each legend item, in place of its swatch (an eye toggling it, an app's action): pltly's `LegendButtons`. */
    legendButtons?: SvgBackendProps['legendButtons']
    /** Where the hover readout goes: a box over the chart, a dock under it, or each where it suits (`'auto'`: the dock
     *  without a mouse); and the dock's options. */
    hover?: SvgBackendProps['hover']
    dock?: SvgBackendProps['dock']
    /** The x range shown (`null`: all of it), and the range a pan, zoom or double-click asks for. */
    xRange?: SvgBackendProps['xRange']
    onXRangeChange?: SvgBackendProps['onXRangeChange']
    /** A heatmap's hovered and pinned cells (as the dock shows them, docked), when either changes. */
    onCellsChange?: SvgBackendProps['onCellsChange']
    /** A heatmap's pinned cell, controlled (`null`: none; left out, the chart keeps its own), and the pin a tap,
     *  click, key or the dock's × asks for. */
    pinnedCell?: SvgBackendProps['pinnedCell']
    onPinnedCellChange?: SvgBackendProps['onPinnedCellChange']
    /** A heatmap's picked rows and columns, controlled (`null`: none; left out, the chart keeps its own), and the picks a
     *  click, tap or drag on its y axis's labels or the line under it asks for. */
    picks?: SvgBackendProps['picks']
    onPicksChange?: SvgBackendProps['onPicksChange']
    /** A heatmap's row (its y label) or column (on the line under it) under the mouse, on its own. */
    onBandHover?: SvgBackendProps['onBandHover']
} & LegendHandlers & OtherHandlers

export const DEFAULT_MARGIN: Layout['margin'] = { t: 0, r: 15, b: 0, l: 0 }
export const DEFAULT_HEIGHT = 450

export default function PlotWrapper({
    id,
    data,
    layout,
    className,
    onActiveTrace,
    onHoverTrace,
    onSoloTrace,
    soloTrace,
    onResetSolo,
    onHover,
    onUnhover,
    onClickAnnotation,
    onHoverAnnotation,
    onUnhoverAnnotation,
    disableFade,
    disableSolo,
    fadeInactiveAxis,
    boldWeight,
    activeStyle,
    inactiveStyle,
    strict,
    unifiedHoverY,
    modules,
    onLegendItem,
    legendTip,
    hiddenTraces,
    onHiddenTracesChange,
    onColorbarHover,
    colorbarLabel,
    config,
    legendButtons,
    hover,
    dock,
    xRange,
    onXRangeChange,
    onCellsChange,
    pinnedCell,
    onPinnedCellChange,
    picks,
    onPicksChange,
    onBandHover,
}: Props) {
    const height = layout.height ?? DEFAULT_HEIGHT
    // Dragging zooms only on a chart given pltly's `pan` module; on the rest it does nothing, so say so.
    const fullLayout = layout.dragmode === undefined && !modules?.includes(pan) ? { ...layout, dragmode: false as const } : layout

    return (
        <SvgBackend
            strict={strict}
            unifiedHoverY={unifiedHoverY}
            modules={modules}
            onLegendItem={onLegendItem}
            legendTip={legendTip}
            hiddenTraces={hiddenTraces}
            onHiddenTracesChange={onHiddenTracesChange}
            onColorbarHover={onColorbarHover}
            colorbarLabel={colorbarLabel}
            config={config}
            legendButtons={legendButtons}
            hover={hover}
            dock={dock}
            xRange={xRange}
            onXRangeChange={onXRangeChange}
            onCellsChange={onCellsChange}
            pinnedCell={pinnedCell}
            onPinnedCellChange={onPinnedCellChange}
            picks={picks}
            onPicksChange={onPicksChange}
            onBandHover={onBandHover}
            data={data as any}
            layout={fullLayout as any}
            style={{
                width: "100%",
                height: `${height}px`,
                minHeight: `${height}px`,
            }}
            onActiveTraceChange={onActiveTrace}
            onHoverTraceChange={onHoverTrace}
            onSoloTraceChange={onSoloTrace}
            soloTrace={soloTrace}
            onHover={onHover}
            onUnhover={onUnhover}
            onResetSolo={onResetSolo}
            onClickAnnotation={onClickAnnotation}
            onHoverAnnotation={onHoverAnnotation}
            onUnhoverAnnotation={onUnhoverAnnotation}
            disableLegendHover={disableFade}
            disableSoloTrace={disableSolo}
            fadeInactiveAxis={fadeInactiveAxis}
            boldWeight={boldWeight}
            activeStyle={activeStyle}
            inactiveStyle={inactiveStyle}
        />
    )
}
