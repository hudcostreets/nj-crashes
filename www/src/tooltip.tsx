import MuiTooltip, { TooltipProps } from "@mui/material/Tooltip";

/** `interactive`: the pointer can move into the tooltip (to click a link in it) without closing it. Otherwise the
 *  tooltip ignores the pointer, and closes as soon as it leaves the anchor. */
export function Tooltip(
    {
        enterTouchDelay = 0,
        leaveTouchDelay = 3000,
        enterNextDelay = 0,
        offset = 14,
        arrow = true,
        interactive = false,
        ...props
    }: TooltipProps & { offset?: number, interactive?: boolean }
) {
    return <MuiTooltip
        arrow={arrow}
        slotProps={{
            popper: {
                sx: { pointerEvents: interactive ? 'auto' : 'none' },
                modifiers: [
                    {
                        name: 'offset',
                        options: {
                            offset: [0, -offset],
                        },
                    },
                ],
            },
        }}
        enterTouchDelay={enterTouchDelay}
        leaveTouchDelay={leaveTouchDelay}
        enterNextDelay={enterNextDelay}
        disableInteractive={!interactive}
        leaveDelay={interactive ? 200 : 0}
        {...props}
    />
}
