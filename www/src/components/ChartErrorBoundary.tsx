import React, { Component, ReactNode } from "react"

type State = { error?: Error }

/** Catches a chart's render error, so one chart that can't be drawn leaves a note instead of unmounting the page. */
export class ChartErrorBoundary extends Component<{ children: ReactNode }, State> {
    state: State = {}

    static getDerivedStateFromError(error: Error): State {
        return { error }
    }

    componentDidCatch(error: Error) {
        console.error("Chart failed to draw:", error)
    }

    render() {
        const { error } = this.state
        if (!error) return this.props.children
        return (
            <p role="alert" data-testid="chart-error" style={{ opacity: 0.8, fontStyle: "italic" }}>
                This chart couldn't be drawn ({error.message}). Reloading may help.
            </p>
        )
    }
}
