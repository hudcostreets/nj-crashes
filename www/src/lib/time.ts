import strftime from "strftime"

/** "11:58p", "12:05a": the clock time, with the meridiem as one lowercase letter (table cells are narrow). */
export function clockTime(date: Date): string {
    return `${strftime('%-I:%M', date)}${date.getHours() < 12 ? 'a' : 'p'}`
}
