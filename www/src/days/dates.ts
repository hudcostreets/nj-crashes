/** Dates for the day-of-year views (`specs/day-of-year-views.md`), as UTC epoch days (whole days since 1970-01-01), so
 *  no time zone or DST shifts a day. */

const DAY_MS = 864e5

export type Ymd = { y: number, m: number, d: number }

export const epochDay = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY_MS

export function fromEpochDay(e: number): Ymd {
    const dt = new Date(e * DAY_MS)
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (e: number) => new Date(e * DAY_MS).getUTCDay()

export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/** Each month's first column in a 366-day year. */
const MONTH_COL = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335]

/** A date's column when every year has 366: Feb 29 is always column 59, so a date keeps its column in every year (and
 *  Feb 29's is empty 3 years in 4). */
export const dateCol = (m: number, d: number) => MONTH_COL[m - 1] + d - 1

/** Each month's first column (`dateCol`), and one past the last (366). */
export const MONTH_STARTS = [...MONTH_COL, 366]

/** A date's column when weekdays line up: days since the Sunday on or before Jan 1, so every column is one weekday
 *  (column 0 a Sunday) and a year spans columns 0–370. */
export function weekCol(e: number): number {
    const { y } = fromEpochDay(e)
    const jan1 = epochDay(y, 1, 1)
    return e - jan1 + weekday(jan1)
}

/** The `n`th (1-based; -1: last) `wd` (0 = Sunday) of a month, as an epoch day. */
export function nthWeekday(y: number, m: number, wd: number, n: number): number {
    if (n > 0) {
        const first = epochDay(y, m, 1)
        return first + (wd - weekday(first) + 7) % 7 + 7 * (n - 1)
    }
    const last = epochDay(y, m + 1, 1) - 1  // `Date.UTC` rolls month 13 into January
    return last - (weekday(last) - wd + 7) % 7
}

/** "Fall back": the first Sunday of November since 2007; the last Sunday of October in 1987–2006. */
export const dstEnd = (y: number) => y >= 2007 ? nthWeekday(y, 11, 0, 1) : nthWeekday(y, 10, 0, -1)
/** "Spring forward": the second Sunday of March since 2007; the first Sunday of April in 1987–2006. */
export const dstStart = (y: number) => y >= 2007 ? nthWeekday(y, 3, 0, 2) : nthWeekday(y, 4, 0, 1)
/** The fourth Thursday of November. */
export const thanksgiving = (y: number) => nthWeekday(y, 11, 4, 4)
/** The last Monday of May. */
export const memorialDay = (y: number) => nthWeekday(y, 5, 1, -1)
/** The first Monday of September. */
export const laborDay = (y: number) => nthWeekday(y, 9, 1, 1)
/** October 31: a date, so its weekday moves. */
export const halloween = (y: number) => epochDay(y, 10, 31)
/** The Wednesday before Thanksgiving: a big night out. */
export const thanksgivingEve = (y: number) => thanksgiving(y) - 1
/** The Super Bowl: the second Sunday of February since 2022 (a 17-game season), the first in 2002 and 2004–2021, and
 *  the last Sunday of January in 2000, 2001 and 2003. */
export const superBowl = (y: number) =>
    y >= 2022 ? nthWeekday(y, 2, 0, 2) : y >= 2004 || y === 2002 ? nthWeekday(y, 2, 0, 1) : nthWeekday(y, 1, 0, -1)

/** Days marked on each year's row: holidays and DST switches, which move from year to year. `date`: a fixed date, so
 *  its weekday moves (otherwise it's always the same weekday). */
export type MovingDay = { key: string, label: string, date: (y: number) => number, fixed?: true }
/** The DST switches first (the page's subject), then the year's holidays in order. */
export const MOVING_DAYS: MovingDay[] = [
    { key: "dst-end", label: "DST ends", date: dstEnd },
    { key: "dst-start", label: "DST begins", date: dstStart },
    { key: "new-year", label: "New Year's", date: y => epochDay(y, 1, 1), fixed: true },
    { key: "super-bowl", label: "Super Bowl", date: superBowl },
    { key: "st-patrick", label: "St. Patrick's", date: y => epochDay(y, 3, 17), fixed: true },
    { key: "memorial", label: "Memorial Day", date: memorialDay },
    { key: "july-4", label: "July 4", date: y => epochDay(y, 7, 4), fixed: true },
    { key: "labor", label: "Labor Day", date: laborDay },
    { key: "halloween", label: "Halloween", date: halloween, fixed: true },
    { key: "thanksgiving-eve", label: "Thanksgiving Eve", date: thanksgivingEve },
    { key: "thanksgiving", label: "Thanksgiving", date: thanksgiving },
]

/** "Sun Nov 3, 2019". */
export function fmtDay(e: number): string {
    const { y, m, d } = fromEpochDay(e)
    return `${WEEKDAYS[weekday(e)]} ${MONTHS[m - 1]} ${d}, ${y}`
}

/** "Nov 3–9, 2019", "Dec 29, 2019 – Jan 4, 2020". */
export function fmtSpan(e0: number, e1: number): string {
    const a = fromEpochDay(e0), b = fromEpochDay(e1)
    if (a.y !== b.y) return `${MONTHS[a.m - 1]} ${a.d}, ${a.y} – ${MONTHS[b.m - 1]} ${b.d}, ${b.y}`
    if (a.m !== b.m) return `${MONTHS[a.m - 1]} ${a.d} – ${MONTHS[b.m - 1]} ${b.d}, ${a.y}`
    return `${MONTHS[a.m - 1]} ${a.d}–${b.d}, ${a.y}`
}
