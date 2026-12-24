import React, { CSSProperties, ReactNode, SVGProps } from "react"
import css from "./icons.module.scss"
import { Tooltip } from "@/src/tooltip"
import MuiInfo from "@mui/icons-material/InfoOutlined";
import A from "@/src/lib/a"
import { NjdotRawData, NjspFatalAcc } from "@/src/urls";
import { EndYear } from "@/src/constants"

export type Props = {
    className?: string
    style?: CSSProperties
    title?: string
}

export function Icon({ className, style, title, children, ...props }: Props & SVGProps<SVGSVGElement>) {
    const svg = (
        <svg
            className={`${css.icon} ${className ?? ''}`}
            style={style}
            {...props}
        >
            {title && <title>{title}</title>}
            {children}
        </svg>
    )
    return title ? <Tooltip title={title}>{svg}</Tooltip> : svg
}

// [Driver](https://thenounproject.com/icon/driver-1847797/) by Musmellow from https://thenounproject.com/browse/icons/term/driver/ Noun Project (CC BY 3.0)
// Other options:
// - https://thenounproject.com/icon/driver-4058513/ (U)
// - https://thenounproject.com/icon/driver-3968497/ (F)
// - https://thenounproject.com/icon/driver-3968501/ (M)
export function Driver({ className, style, title }: Props) {
    return (
        <Icon
            xmlns="http://www.w3.org/2000/svg"
            viewBox="14 5 70 88"
            className={`${css.icon} ${css.driver} ${className ?? ''}`}
            style={style}
            title={title}
        >
            <g transform={`translate(0,12)`}>
                <path d="M62.3,47.8c-11.7,0-21.1,9.5-21.1,21.1S50.7,90,62.3,90s21.1-9.5,21.1-21.1S74,47.8,62.3,47.8z M49.9,56.5   c3.3-3.3,7.7-5.2,12.4-5.2s9.1,1.8,12.4,5.2c1.1,1.1,2.1,2.4,2.9,3.8L68,64.7c-1.3-1.7-3.3-2.9-5.7-2.9c-2.3,0-4.4,1.1-5.7,2.9   L47,60.2C47.8,58.9,48.7,57.6,49.9,56.5z M59.4,86.2c-3.6-0.6-6.9-2.3-9.5-4.9c-3.3-3.3-5.2-7.7-5.2-12.4c0-1.1,0.1-2.2,0.3-3.2   l10.3,2.8c0,0.1,0,0.3,0,0.4c0,3.2,2.1,5.9,5.1,6.8L59.4,86.2z M58.8,68.9c0-1.9,1.6-3.5,3.5-3.5c1.9,0,3.5,1.6,3.5,3.5   s-1.6,3.5-3.5,3.5C60.4,72.4,58.8,70.8,58.8,68.9z M74.8,81.3c-2.6,2.6-5.9,4.3-9.5,4.9l-0.9-10.6c2.9-0.9,5.1-3.6,5.1-6.8   c0-0.2,0-0.3,0-0.4l10.3-2.8c0.2,1,0.3,2.1,0.3,3.2C79.9,73.6,78.1,78,74.8,81.3z"/>
                <circle cx="41.2" cy="24.4" r="14.4"/>
                <path d="M61.9,46.4c-2.4-3.9-5.8-7.1-9.8-9.1c-2.9,2.5-6.7,4-10.8,4c-4.1,0-7.9-1.5-10.8-3.9c-7.9,4.1-13.4,12.3-13.8,22   c0,0,0,8.1,0,8.2c0,3.3,10.6,6,23.7,6.1c-0.3-1.5-0.5-3.1-0.5-4.7C39.8,56.6,49.7,46.6,61.9,46.4z"/>
            </g>
        </Icon>
    )
}


export function Person({ className, style, title }: Props) {
    return (
        <Icon
            viewBox="3 0 25 30"
            className={`${css.icon} ${css.passenger} ${className ?? ''}`}
            style={style}
            title={title}
        >
            <g transform={"translate(15.5 14)"}>
                <g transform={"translate(-18 -15)"}>
                    <circle cx="17.94653" cy="7.35815" r="5.35815"/>
                    <path
                        d="M7.8689,20.46265V28.469A1.53531,1.53531,0,0,0,9.39966,30h14.3291L10.3335,16.58936A4.26837,4.26837,0,0,0,7.8689,20.46265Z M28.01538,28.469V20.46265A4.27642,4.27642,0,0,0,23.72876,16.176H14.2373L27.60205,29.52539A1.5925,1.5925,0,0,0,28.01538,28.469Z"/>
                </g>
                <g transform={"scale(-1 1),translate(-18 -15)"}>
                    <circle cx="17.94653" cy="7.35815" r="5.35815"/>
                    <path
                        d="M7.8689,20.46265V28.469A1.53531,1.53531,0,0,0,9.39966,30h14.3291L10.3335,16.58936A4.26837,4.26837,0,0,0,7.8689,20.46265Z M28.01538,28.469V20.46265A4.27642,4.27642,0,0,0,23.72876,16.176H14.2373L27.60205,29.52539A1.5925,1.5925,0,0,0,28.01538,28.469Z"/>
                </g>
            </g>
        </Icon>
    )
}

// [Passenger](https://thenounproject.com/icon/passenger-4353992/) by Luiz Carvalho from https://thenounproject.com/browse/icons/term/passenger/ Noun Project (CC BY 3.0)
export function Passenger({className, style, title}: Props) {
    return (
        <Icon
            viewBox="5.5 0 25 30"
            className={`${css.icon} ${css.passenger} ${className ?? ''}`}
            style={style}
            title={title}
        >
            <circle cx="17.94653" cy="7.35815" r="5.35815" />
            <path d="M7.8689,20.46265V28.469A1.53531,1.53531,0,0,0,9.39966,30h14.3291L10.3335,16.58936A4.26837,4.26837,0,0,0,7.8689,20.46265Z" />
            <path d="M28.01538,28.469V20.46265A4.27642,4.27642,0,0,0,23.72876,16.176H14.2373L27.60205,29.52539A1.5925,1.5925,0,0,0,28.01538,28.469Z" />
            {/*<path d="M10.80835,16.39038a4.28253,4.28253,0,0,1,1.34692-.21435h2.082l-8.094-8.09424L3.98462,10.24048l6.34888,6.34888A4.42005,4.42005,0,0,1,10.80835,16.39038Z" />*/}
        </Icon>
    )
}

// [Pedestrian](https://thenounproject.com/icon/pedestrian-1826968/) by Adrien Coquet from https://thenounproject.com/browse/icons/term/pedestrian/ Noun Project (CC BY 3.0)
export function Pedestrian({ className, style, title }: Props) {
    return (
        <Icon
            viewBox="15 0 70 100"
            className={`${css.icon} ${css.pedestrian} ${className ?? ''}`}
            style={style}
            title={title}
        >
            <g>
                <path d="M63.3,68.2l-7,11.2l5.4,14.7c0.8,2.1,2.8,3.4,4.9,3.4c0.6,0,1.2-0.1,1.8-0.3c2.7-1,4.1-4,3.1-6.7L63.3,68.2z" />
                <path d="M78.9,42.4l-5.8-8.5c-1.6-2.3-3.9-4.1-6.5-5.1c-10.6-4.1-12-4-13-4l-7.5,0.5c-2.1,0.1-3.7,0.7-11.6,10.7     c-0.7,0.9-1.7,1.5-2.9,1.8l-7.8,1.7c-2.5,0.5-4,2.9-3.5,5.4c0.5,2.5,3,4,5.4,3.5l7.8-1.7c3.2-0.7,6-2.5,8.1-5     c0.3-0.4,0.6-0.8,0.9-1.1l7.2,21L32.3,89.5c-1.5,2.5-0.8,5.7,1.7,7.2c0.9,0.5,1.8,0.8,2.8,0.8c1.8,0,3.5-0.9,4.4-2.5l21.6-34.7     c2.2-3.5,2.8-7.9,1.7-11.9l-3.5-12c0.7,0.3,1.5,0.6,2.4,0.9c0.9,0.4,1.7,1,2.3,1.8l5.8,8.5c0.9,1.3,2.3,2,3.7,2     c0.9,0,1.8-0.3,2.6-0.8C79.8,47.3,80.4,44.5,78.9,42.4z" />
                <ellipse
                    transform="matrix(0.9941 -0.1082 0.1082 0.9941 -1.0767 5.3193)"
                    cx="48.5"
                    cy="12.6"
                    rx="10.1"
                    ry="10.1"
                />
            </g>
        </Icon>
    )
}

// [Bicycle](https://thenounproject.com/icon/bicycle-1311416/) by Adrien Coquet from https://thenounproject.com/browse/icons/term/bicycle/ Noun Project (CC BY 3.0)
export function Cyclist({ className, style, title }: Props) {
    return (
        <Icon
            xmlns="http://www.w3.org/2000/svg"
            viewBox="5 0 90 100"
            className={`${css.icon} ${css.cyclist} ${className ?? ''}`}
            style={style}
            title={title}
        >
            <g transform={`translate(0, 5)`}>
                <path d="M45,81.9c-0.6-1-0.9-2-0.9-3.2h-4.3c-0.6-4.1-2.6-7.6-5.6-10.2l3.5-5.4l6.9,13c0.5-2.4,1-4.8,1.5-7l-4.5-8.5h5.7 c-2.7-1.2-8.6-3.1-13.2-4.3l1.2,2.2l-4.8,7.6c-2.1-1-4.4-1.5-6.8-1.5c-9.1,0-16.4,7.4-16.4,16.4c0,9.1,7.4,16.4,16.4,16.4 c8.3,0,15.2-6.2,16.3-14.2h6.4C45.7,83,45.3,82.5,45,81.9z M23.5,92.9c-6.5,0-11.9-5.3-11.9-11.9c0-6.5,5.3-11.9,11.9-11.9 c1.5,0,3,0.3,4.3,0.8l-6.3,9.8c-0.4,0.7-0.5,1.6-0.1,2.3c0.4,0.7,1.2,1.2,2,1.2h11.6C34.1,88.8,29.3,92.9,23.5,92.9z M27.7,78.8 l4-6.3c1.7,1.7,3,3.8,3.4,6.3H27.7z" />
                <path d="M76.5,64.6c-1.6,0-3.1,0.2-4.6,0.7l-9.3-20.7c-0.4-0.8-1.2-1.3-2.1-1.3h-2.1c-0.4-0.6-1-1-1.7-1.2 c-4.1-1.1-8.3-2.8-9.4-3.6c-0.9-1.7-3-5.6-4.8-9.1c0.5-3.4,0-8.2-5.7-9c-5.6-0.7-6.6,1.9-8.8,8.3c-2.1,6.1-2.5,15.8-0.9,21.5 c0.5,1.7,1.4,3.3,2.5,3.4c4.3,0.4,16.9,4.3,19.8,6c0,2.9-1.5,11.4-3.2,18.4c-0.5,2.1,0.8,4.2,2.9,4.7c0.5,0.1,1,0.1,1.5,0.1 c1.5-0.2,2.8-1.4,3.2-3c4.8-20.5,3.2-23.1,2.4-24.3c-1.8-2.8-8.4-5.3-14.2-7c-0.1-1.8-0.2-4.4-0.2-7c0,0.1,0.1,0.2,0.1,0.2 c0.4,0.8,1.7,3.1,13,6.3c0.3,0.1,0.6,0.1,0.8,0.1c0.5,0,0.9-0.1,1.4-0.3H59l3.7,8.3h-4.3c0.3,0.9,0.5,2.3,0.4,4.6h2.5l-2.9,4.1 c-0.3,2.7-0.9,6.2-1.9,10.7l9.1-13l2.1,4.6c-4.6,2.9-7.7,8-7.7,13.9c0,9.1,7.4,16.4,16.4,16.4s16.4-7.4,16.4-16.4 C92.9,72,85.5,64.6,76.5,64.6z M76.5,92.9c-6.5,0-11.9-5.3-11.9-11.9c0-4,2-7.5,5-9.7L74.4,82c0.4,0.8,1.2,1.3,2.1,1.3 c0.3,0,0.6-0.1,0.9-0.2c1.2-0.5,1.7-1.9,1.1-3l-4.8-10.6c0.9-0.2,1.8-0.3,2.7-0.3c6.5,0,11.9,5.3,11.9,11.9 C88.3,87.6,83,92.9,76.5,92.9z" />
                <ellipse
                    transform="matrix(1.676928e-02 -0.9999 0.9999 1.676928e-02 27.2283 48.9794)"
                    cx="38.5"
                    cy="10.6"
                    rx="8.1"
                    ry="8.1"
                />
            </g>
        </Icon>
    )
}

export function Car({ className, style, title }: Props) {
    return (
        <Icon
            viewBox="0 0 56 68"
            className={`${css.icon} ${css.car} ${className ?? ''}`}
            style={style}
            title={title}
        >
            <g transform={`scale(1, 1.4),translate(0,-3)`}>
                <path d="M47.1708984,47.4214478c2.4556885,0,4.5087891-1.7954102,4.887207-4.1463623,.0482178-.265686,.0725098-.5313721,.0725098-.8051147s-.024292-.5394287-.0725098-.8051147c-.378418-2.3509521-2.4315186-4.1463623-4.887207-4.1463623-2.4555664,0-4.5004883,1.7954102-4.8789062,4.1463623v.0080566c-.0483398,.2576294-.0725098,.5233154-.0725098,.7970581s.0241699,.5394287,.0725098,.8051147v.0080566c.3864746,2.3428955,2.4233398,4.1383057,4.8789062,4.1383057Z" />
                <path d="M16.5200195,37.5184937c-2.4556885,0-4.5007324,1.7954102-4.8790283,4.1463623-.0482178,.265686-.0725098,.5313721-.0725098,.8051147s.024292,.5394287,.0725098,.8051147c.3782959,2.3509521,2.4233398,4.1463623,4.8790283,4.1463623,2.4555664,0,4.4925537-1.7954102,4.8790283-4.1383057v-.0080566c.0482178-.265686,.0723877-.5313721,.0723877-.8051147s-.0241699-.5394287-.0723877-.7970581v-.0080566c-.378418-2.3509521-2.4234619-4.1463623-4.8790283-4.1463623Z" />
                <path d="M59.6799316,28.4599609l-11.5998535-2.0699463c-.2000732-.0300293-.380127-.1500244-.5-.3300171l-6.3100586-9.2700195c-.6000977-.8800049-1.6101074-1.4099731-2.6799316-1.4099731H16.1400146c-1.2000732,0-2.2999268,.6499634-2.8599854,1.6999512l-5.1101074,9.460022c-.1098633,.1900024-.2799072,.3400269-.4799805,.3900146l-3.7099609,1.1400146c-1.1699219,.3599854-1.9799805,1.4599609-1.9799805,2.6799927v9.9199829c0,1.539978,1.2600098,2.7999878,2.8000488,2.7999878h5c-.0600586-.3299561-.0800781-.6599731-.0800781-1,0-.3399658,.0200195-.6699829,.0800781-1,.0100098-.039978,.0100098-.0700073,.0200195-.1099854,.5200195-3.2199707,3.3299561-5.6900024,6.6999512-5.6900024s6.1799316,2.4700317,6.6999512,5.6900024v.0200195c.0100098,.0299683,.0100098,.0599976,.0100098,.0899658l.0100098,.0100098c.0600586,.3200073,.0800781,.6500244,.0800781,.9899902,0,.3400269-.0200195,.6700439-.0800781,1l-.0100098,.0100098h17.2299805l-.0100098-.0100098c-.0599365-.3299561-.0799561-.6599731-.0799561-1,0-.3399658,.0200195-.6699829,.0799561-.9899902l.0100098-.0100098c0-.0299683,0-.0700073,.0100098-.0999756v-.0100098c.5200195-3.2299805,3.3300781-5.6900024,6.6999512-5.6900024,3.3701172,0,6.1900635,2.460022,6.710083,5.6900024,.0100098,.039978,.0100098,.0700073,.0200195,.1099854,.0599365,.3300171,.0799561,.6600342,.0799561,1,0,.3400269-.0200195,.6700439-.0799561,1h5.2999268c1.5400391,0,2.8000488-1.2600098,2.8000488-2.7999878v-9.460022c0-1.3599854-.9799805-2.5199585-2.3200684-2.75Zm-30.289917,2.1500244h1.6099854c.5500488,0,1,.4500122,1,1s-.4499512,1-1,1h-1.6099854c-.5499268,0-1-.4500122-1-1s.4500732-1,1-1Zm-16.6700439-2.4500122l4.5900879-8.5h8.8598633v8.5H12.7199707Zm16.6700439,0v-8.5h8.1700439l5.6799316,8.3599854c.0300293,.0500488,.0700684,.1000366,.0900879,.1400146h-13.9400635Z" />
            </g>
        </Icon>
    )
}

export function Info({ className, style, title }: Props) {
    const svg = (
        <MuiInfo
            className={`${css.icon} ${css.info} ${className ?? ''}`}
            style={style}
            fontSize={"medium"}
        />
        // Attribution: <a target="_blank" href="https://icons8.com/icon/77/info">Info</a> icon by <a target="_blank" href="https://icons8.com">Icons8</a>
        // <Icon
        //     viewBox="0 0 50 50"
        //     className={`${css.icon} ${css.info} ${className ?? ''}`}
        //     style={style}
        //     title={title}
        // >
        //     <path d="M 25 2 C 12.309295 2 2 12.309295 2 25 C 2 37.690705 12.309295 48 25 48 C 37.690705 48 48 37.690705 48 25 C 48 12.309295 37.690705 2 25 2 z M 25 4 C 36.609824 4 46 13.390176 46 25 C 46 36.609824 36.609824 46 25 46 C 13.390176 46 4 36.609824 4 25 C 4 13.390176 13.390176 4 25 4 z M 25 11 A 3 3 0 0 0 22 14 A 3 3 0 0 0 25 17 A 3 3 0 0 0 28 14 A 3 3 0 0 0 25 11 z M 21 21 L 21 23 L 22 23 L 23 23 L 23 36 L 22 36 L 21 36 L 21 38 L 22 38 L 23 38 L 27 38 L 28 38 L 29 38 L 29 36 L 28 36 L 27 36 L 27 21 L 26 21 L 22 21 L 21 21 z"/>
        // </Icon>
    )
    return title ? <Tooltip title={title}>{svg}</Tooltip> : svg
}

export function NjspSource({ className, children }: { className?: string, children?: ReactNode }) {
    return (
        <div className={className}>
            Source: <A href={NjspFatalAcc}>NJ State Police</A>
            <Info title={`Fatal crashes only; typically published between a day and a few months after the fact`}/>
            {children}
        </div>
    )
}

export function NjdotSource() {
    return (
        <div>
            Source: <A href={NjdotRawData}>NJ DOT</A>
            <Info title={`Includes non-fatal crashes; most recent data: 2021`}/>
        </div>
    )
}

export function LegendHint() {
    return (
        <Info title="Hover legend labels to preview; click to lock." />
    )
}

// Data source definitions for PlotInfo
export type DataSource = {
    label: string
    href: string
    note?: string
}

const NJSP_SOURCE: DataSource = {
    label: "NJ State Police",
    href: NjspFatalAcc,
    note: "Fatal crashes only; typically published 1 day to a few months after the fact.",
}

const NJDOT_SOURCE: DataSource = {
    label: "NJ DOT",
    href: NjdotRawData,
    note: `Includes all reported crashes; most recent data: ${EndYear}.`,
}

export type PlotInfoProps = {
    /** Data source: 'njsp', 'njdot', or custom sources array */
    source?: 'njsp' | 'njdot' | DataSource[]
    /** Whether to show legend interaction hints (default: true) */
    showLegendHint?: boolean
    /** Additional notes to display */
    children?: ReactNode
    /** Optional className for positioning */
    className?: string
}

/**
 * Unified plot info icon with rich tooltip containing:
 * - Legend interaction hints
 * - Data source attribution with links
 * - Additional plot-specific notes
 */
export function PlotInfo({ source, showLegendHint = true, children, className }: PlotInfoProps) {
    // Resolve sources to array
    const sources: DataSource[] = source === 'njsp' ? [NJSP_SOURCE]
        : source === 'njdot' ? [NJDOT_SOURCE]
        : Array.isArray(source) ? source
        : []

    const tooltipContent = (
        <div className={css.plotInfoTooltip}>
            {showLegendHint && (
                <div className={css.plotInfoSection}>
                    <strong>Legend:</strong> Hover to preview, click to lock.
                </div>
            )}
            {sources.length > 0 && (
                <div className={css.plotInfoSection}>
                    <strong>{sources.length > 1 ? 'Sources' : 'Source'}:</strong>
                    {sources.map((s, i) => (
                        <div key={i} className={css.plotInfoSourceItem}>
                            <A href={s.href}>{s.label}</A>
                            {s.note && <span className={css.plotInfoNote}> — {s.note}</span>}
                        </div>
                    ))}
                </div>
            )}
            {children && (
                <div className={css.plotInfoSection}>
                    {children}
                </div>
            )}
        </div>
    )

    return (
        <Tooltip title={tooltipContent} interactive>
            <MuiInfo
                className={`${css.icon} ${css.info} ${css.plotInfoIcon} ${className ?? ''}`}
                fontSize="medium"
            />
        </Tooltip>
    )
}
