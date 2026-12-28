import { ReactNode, useMemo } from "react";
import { Result } from "@/src/api";
import { useApi, apiUrl } from "@/src/api";
import { Crash, crashDetailHref } from "@/src/crash";
import { Row, ROW_HREF } from "@/src/result-table";
import { isLeft, isRight, left, map, right } from "fp-ts/Either";
import { useParquet } from "@/src/lib/useParquet";
import { crashesBeforeMonth, MonthlyCount, monthlyFile, totalPlan } from "@/src/njdot/crashTotal";
import { CC2MC2MN } from "@/src/county";
import strftime from "strftime";
import { fromEntries } from "@rdub/base/objs";
import { Car, Cyclist, Driver, Passenger, Pedestrian as Ped } from "@/src/icons";
import css from "./use-crashes.module.scss"
import { CrashesOccupants, Occupant, useCrashOccupants } from "@/src/crash-occupants";
import { CrashesPedestrians, Pedestrian, useCrashPedestrians } from "@/src/crash-pedestrians";
import { CrashesVehicles, useCrashVehicles, Vehicle } from "@/src/crash-vehicles";
import A from "@/src/lib/a"
import { Link } from "react-router-dom"
import { Tooltip } from "@/src/tooltip"
import { clockTime } from "@/src/lib/time"
import { MapInset } from "@/src/map/MapInset"
import moment from "moment-timezone";
import CityLink from "@/src/city-link";
import CountyLink from "@/src/county-link";

export type Props = {
    cc: number | null
    cn?: string
    mc: number | null
    before: string
    perPage: number
    /** `false` until the page's county and town are known (they read as statewide while the town list loads), so
     *  the statewide crashes aren't fetched first, then thrown away. */
    enabled?: boolean
}

export function useNjdotCrashes({ cc, mc, before, perPage, enabled = true }: Props): Result<Crash> | null {
    const m = moment.tz(before, "America/New_York").add(1, 'day')
    const beforeStr = m.format('YYYY-MM-DD')
    const url = useMemo(
        () => enabled ? apiUrl("/njdot/crashes", { cc, mc, before: beforeStr, limit: perPage }) : null,
        [cc, mc, beforeStr, perPage, enabled],
    )
    return useApi<Crash>(url)
}

export type Total = { total: number }

/** Injury and fatal crashes in scope through `before`: the table's "N total". Whole months come from the monthly count
 *  files the charts use (static, cached at the edge); the API counts only a month `before` cuts short. Counting the
 *  whole scope in D1 read up to every crash (7M rows) per page view (`specs/d1-rows-read.md`). */
export function useNjdotCrashesTotal({ cc, mc, before, enabled = true }: Omit<Props, 'perPage'>): Result<Total> {
    const beforeStr = moment.tz(before, "America/New_York").add(1, 'day').format('YYYY-MM-DD')
    const { year, month, partial } = useMemo(() => totalPlan(beforeStr), [beforeStr])
    const { url: fileUrl, columns } = useMemo(() => monthlyFile({ cc, mc }), [cc, mc])
    const { data, error } = useParquet<MonthlyCount>(enabled ? fileUrl : null, columns)
    const partialUrl = useMemo(
        () => enabled && partial ? apiUrl("/njdot/crashes/count", { cc, mc, after: partial.after, before: partial.before }) : null,
        [cc, mc, partial, enabled],
    )
    const partialResult = useApi<Total>(partialUrl)
    return useMemo(() => {
        if (error) return left(new Error(error))
        if (!data || (partial && !partialResult)) return right([{ total: 0 }])
        if (partialResult && isLeft(partialResult)) return partialResult
        const partialTotal = partialResult && isRight(partialResult) ? partialResult.right[0]?.total ?? 0 : 0
        return right([{ total: crashesBeforeMonth(data, year, month, { cc, mc }) + partialTotal }])
    }, [data, error, partial, partialResult, year, month, cc, mc])
}

export const ColLabels = {
    id: "ID",
    date: "Date",
    time: "Time",
    cc: "County",
    mc: "Municipality",
    casualties: "Casualties",
    road: "Road",
    cross_street: "Cross Street",
    mp: "MP",
    ll: "Lat, Lon",
}
export type Col = keyof typeof ColLabels

const unknown = "#777"
const red = "#d00"

const CarDamageMap = [
    { title: 'Vehicle damage unknown', fill: unknown },
    { title: 'Vehicle undamaged', fill: 'green' },
    { title: 'Vehicle sustained minor damage', fill: 'orange' },
    { title: 'Vehicle sustained moderate damage', fill: red },
    { title: 'Vehicle disabled', fill: 'currentColor' },
]

export const ConditionMap = [
    { txt: "condition unknown", fill: unknown, },
    { txt: "deceased", fill: 'currentColor', },
    { txt: "serious injury", fill: red, },
    { txt: "moderate injury", fill: "orange", },
    { txt: "possible injury", fill: "#8B8000", },
]

export function CrashIcons(
    {
        occupants,
        pedestrians,
        vehicles,
    }: {
        occupants?: Occupant[]
        pedestrians?: Pedestrian[]
        vehicles?: Vehicle[]
    }
) {
    const deaths = [] as ReactNode[]
    const seriousInjuries = [] as ReactNode[]
    const moderateInjuries = [] as ReactNode[]
    const possibleInjuries = [] as ReactNode[]
    const arrs = [ [], deaths, seriousInjuries, moderateInjuries, possibleInjuries, ]
    occupants?.forEach(({ pos, condition, eject, age, sex, inj_loc, inj_type, }, idx) => {
        condition = condition ?? 0
        if (condition < 0 || condition >= ConditionMap.length) return
        let ejectedStr: string = ""
        switch (eject) {
            case 2: ejectedStr = "partially ejected"; break
            case 3: ejectedStr = "ejected"; break
            case 4: ejectedStr = "trapped"; break
        }
        const [ type, Component, ] =
            pos === 1
                ? [ 'Driver', Driver, ]
                : pos
                    ? [ 'Passenger', Passenger, ]
                    : [ 'Occupant', Passenger, ]  // seat unknown (0 / null)
        const { txt, fill } = ConditionMap[condition]
        const ageSexStr = `${age ?? ''}${sex === 'M' || sex === 'F' ? sex : ''}`
        let title = `${type}${ageSexStr ? `, ${ageSexStr},` : ''} ${txt}${ejectedStr ? `, ${ejectedStr}` : ''}`
        const icon = <Component key={idx} title={title} style={{fill}}/>
        arrs[condition].push(icon)
    })
    pedestrians?.forEach(({ condition, age, sex, inj_loc, inj_type, cyclist, }, idx) => {
        condition = condition ?? 0
        if (condition < 0 || condition >= ConditionMap.length) return
        const [ type, Component, ] =
            cyclist
                ? [ 'Cyclist', Cyclist, ]
                : [ 'Pedestrian', Ped, ]
        const { txt, fill } = ConditionMap[condition]
        const ageSexStr = `${age ?? ''}${sex === 'M' || sex === 'F' ? sex : ''}`
        let title = `${type}${ageSexStr ? `, ${ageSexStr},` : ''} ${txt}`
        const icon = <Component key={idx} title={title} style={{ fill }} />
        arrs[condition].push(icon)
    })
    return <div className={css.icons}>
        {deaths.length ? <span className={css.typeIcons}>{deaths}</span> : null}
        {seriousInjuries.length ? <span className={css.typeIcons}>{seriousInjuries}</span> : null}
        {moderateInjuries.length ? <span className={css.typeIcons}>{moderateInjuries}</span> : null}
        {possibleInjuries.length ? <span className={css.typeIcons}>{possibleInjuries}</span> : null}
        {
            vehicles?.length
                ? <span className={css.typeIcons}>
                    {/*<span className={css.typeIcon}>🚗</span>*/}
                    {
                        vehicles.map(
                            ({ damage, damage_loc, impact_loc, departure }, i) => {
                                damage = damage ?? 0
                                const disabled = damage === 4 || departure === 3 || departure === 5
                                if (disabled) damage = 4
                                const towed = departure >= 3
                                const impounded = departure === 4 || departure === 5
                                const drivenAway = departure === 1
                                const leftAtScene = departure === 2
                                // 98 / 99 ("not applicable" / "other") have no entry
                                const damageInfo = (d: number) => CarDamageMap[d] ?? CarDamageMap[0]
                                let { title } = damageInfo(damage)
                                let { fill } = damageInfo(disabled || towed || impounded ? 4 : damage)
                                if (drivenAway) title += ', driven away'
                                if (leftAtScene) title += ', left at scene'
                                if (towed) title += ', towed'
                                if (impounded) title += ', impounded'
                                return <Car key={i} style={{ fill }} title={title} />
                            }
                        )
                    }
                </span>
                : null
        }
    </div>
}

export function gmapsUrl({ lat, lon, }: { lat: number, lon: number }) {
    return `https://www.google.com/maps/?q=${lat},${lon}`
}

export function getNjdotCrashRows({ rows, cols, cc2mc2mn, crashOccupants, crashPedestrians, crashVehicles, }: {
    rows: Crash[]
    cols: Col[]
    cc2mc2mn: CC2MC2MN
    crashOccupants: CrashesOccupants | null
    crashPedestrians: CrashesPedestrians | null
    crashVehicles: CrashesVehicles | null
}): Row[] {
    let prevDate: string | null = null
    return rows.map(row => {
        const { id } = row
        const date = strftime('%a %-m/%-d/%y', new Date(row.dt))
        // A run of crashes on one day shows the date once, on its first row (the page is sorted by time)
        const repeatsDate = date === prevDate
        prevDate = date
        const occupants = crashOccupants?.[id]
        const pedestrians = crashPedestrians?.[id]
        const vehicles = crashVehicles?.[id]
        return fromEntries([
            [ 'key', id ],
            [ ROW_HREF, crashDetailHref(row) ],
            ...cols.map(col => {
                let txt: ReactNode = ''
                if (col == 'date') {
                    txt = repeatsDate ? <span title={date} /> : date
                } else if (col == 'time') {
                    txt = clockTime(new Date(row.dt))
                } else if (col == 'll') {
                    const { ilat, ilon, olat, olon } = row
                    const [ lat, lon ] = ilat && ilon ? [ ilat, ilon ] : [ olat, olon ]
                    txt = (lat && lon)
                        ? `${lat?.toFixed(6)}, ${lon?.toFixed(6)}`
                        : ''
                } else if (col == 'road') {
                    const { road, sri } = row
                    txt = <Tooltip title={sri ? `SRI ${sri}` : undefined}><span>{road}</span></Tooltip>
                } else if (col == 'casualties') {
                    txt = <CrashIcons
                        occupants={occupants}
                        pedestrians={pedestrians}
                        vehicles={vehicles}
                    />
                } else if (col == 'cc') {
                    txt = <CountyLink cc={row.cc} cc2mc2mn={cc2mc2mn} />
                } else if (col == 'mc') {
                    txt = <CityLink {...row} cc2mc2mn={cc2mc2mn} />
                } else if (col == 'mp') {
                    const { mp, ilat, ilon } = row
                    if (mp) {
                        txt = mp.toFixed(2)
                        if (ilat && ilon) {
                            const href = gmapsUrl({ lat: ilat, lon: ilon })
                            const county = cc2mc2mn[row.cc]
                            const region = county && { county: county.cn, muni: county.mc2mn[row.mc] }
                            // `interactive`: the pointer can move into the map, to zoom and pan it, and to its links
                            txt = <Tooltip title={<MapInset lat={ilat} lon={ilon} region={region} />} placement="left" interactive>
                                <span><A href={href}>{txt}</A></span>
                            </Tooltip>
                        }
                    }
                } else {
                    txt = row[col] ?? ''
                }
                return [ ColLabels[col], txt ] as [ string, string | number ]
            })
        ]) as Row
    })
}

export function useNjdotCrashRows({ cc2mc2mn, ...props }: Props & { cc2mc2mn: CC2MC2MN }) {
    const crashesResult = useNjdotCrashes(props)
    const crashOccupants = useCrashOccupants({ crashesResult })
    const crashPedestrians = useCrashPedestrians({ crashesResult })
    const crashVehicles = useCrashVehicles({ crashesResult })
    const cols = useMemo<Col[]>(() => {
        const ccCol: Col[] = props.cc ? [] : ['cc']
        const mcCol: Col[] = props.mc ? [] : ['mc']
        return [ 'date', 'time', ...ccCol, ...mcCol, 'casualties', 'road', 'cross_street', 'mp', ]
    }, [props.cc, props.mc])
    const crashRows = useMemo(
        () => {
            if (!crashesResult) return
            return map(
                (crashes: Crash[]) => getNjdotCrashRows({ rows: crashes, cols, cc2mc2mn, crashOccupants, crashPedestrians, crashVehicles, })
            )(crashesResult)
        },
        [ crashesResult, cols, cc2mc2mn, crashOccupants, crashPedestrians, crashVehicles, ]
    )
    return crashRows
}
