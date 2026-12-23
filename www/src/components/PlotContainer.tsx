import React, { ReactNode } from "react"
import css from "@/src/home.module.scss"
import { ChartErrorBoundary } from "./ChartErrorBoundary"

export type PlotContainerProps = {
    children: ReactNode
    showHr?: boolean
}

export function PlotContainer({ children, showHr = true }: PlotContainerProps) {
    return (
        <div className={css["plot-container"]}>
            <ChartErrorBoundary>{children}</ChartErrorBoundary>
            {showHr && <hr />}
        </div>
    )
}
