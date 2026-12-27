import {
    Condition, ConditionLabels, Conditions, Counties, CountyGroups, Damage, DamageLabels, Damages, Departure,
    DepartureLabels, Departures, MeasureKind, Severities, Severity, VictimType, VictimTypeLabels, VictimTypes,
} from "./data"

/** What the Reported Crashes chart shows, in words: a title, and the filters the title doesn't say. */
export type ChartDescription = { title: string, filters: string[] }

export type ChartFilters = {
    measure: MeasureKind
    severities: Severity[]
    conditions: Condition[]
    victimTypes: VictimType[]
    damages: Damage[]
    departures: Departure[]
    /** `null`: every make */
    makes: string[] | null
    /** County codes; `null`: the page picks the county, so the chart doesn't say it */
    counties: number[] | null
    /** Town names picked, out of `muniCount`; `null`: no town picker */
    munis: string[] | null
    muniCount?: number
}

const SeverityAdjs: Record<Severity, string> = { f: 'Fatal', i: 'Injury', p: 'Property-Damage' }
const VictimTypePlurals: Record<VictimType, string> = {
    d: 'Drivers', o: 'Passengers', p: 'Pedestrians', b: 'Cyclists', u: 'Unknown-Type People',
}

/** "A", "A and B", "A, B and C" */
export function joinAnd(xs: string[]): string {
    return xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}

function subset<T>(picked: T[], all: readonly T[]): T[] | null {
    const ordered = all.filter(x => picked.includes(x))
    return ordered.length === all.length ? null : ordered
}

/** What happened to the people counted, for the conditions picked; `null` when no short phrase fits. */
function conditionPhrase(conditions: Condition[]): string | null {
    const picked = subset(conditions, Conditions)
    if (!picked) return ''
    const key = picked.join('')
    return ({
        f: 'Killed',
        fsmp: 'Killed or Injured',
        fs: 'Killed or Seriously Injured',
        smp: 'Injured',
        s: 'Seriously Injured',
    } as Record<string, string>)[key] ?? null
}

/** "N things", or the names when there are at most `max` */
function names(xs: string[], noun: string, max = 3): string {
    return xs.length <= max ? joinAnd(xs) : `${xs.length} ${noun}`
}

export function describeChart(f: ChartFilters): ChartDescription {
    const filters: string[] = []
    const sevs = subset(f.severities, Severities)
    const sevAdj = sevs ? joinAnd(sevs.map(s => SeverityAdjs[s])) : 'Reported'
    const vts = subset(f.victimTypes, VictimTypes)
    // Up to two types fit in the title
    const vtsInTitle = vts && vts.length <= 2 ? vts : null
    if (vts && !vtsInTitle) filters.push(`${f.measure === 'people' ? 'Victim types' : 'Involving'}: ${vts.map(v => VictimTypeLabels[v]).join(', ')}`)
    const makes = f.makes
    let title: string
    if (f.measure === 'crashes') {
        title = vtsInTitle
            ? `${sevAdj} Crashes Involving ${joinAnd(vtsInTitle.map(v => VictimTypePlurals[v]))}`
            : sevs ? `${sevAdj} Crashes` : 'All Reported Crashes'
    } else if (f.measure === 'people') {
        const noun = vtsInTitle ? joinAnd(vtsInTitle.map(v => VictimTypePlurals[v])) : 'People'
        const cond = conditionPhrase(f.conditions)
        if (cond === null) filters.push(`Condition: ${Conditions.filter(c => f.conditions.includes(c)).map(c => ConditionLabels[c]).join(', ')}`)
        title = `${noun}${cond ? ` ${cond}` : ''} in ${sevAdj} Crashes`
    } else {
        const makesInTitle = makes && makes.length >= 1 && makes.length <= 2 ? makes : null
        title = `${makesInTitle ? `${joinAnd(makesInTitle)} ` : ''}Vehicles in ${sevAdj} Crashes`
        if (vtsInTitle) filters.push(`Involving: ${vtsInTitle.map(v => VictimTypeLabels[v]).join(', ')}`)
        const dmg = subset(f.damages, Damages)
        if (dmg) filters.push(`Damage: ${dmg.map(d => DamageLabels[d]).join(', ')}`)
        const dep = subset(f.departures, Departures)
        if (dep) filters.push(`Departure: ${dep.map(d => DepartureLabels[d]).join(', ')}`)
    }
    if (makes && !(f.measure === 'vehicles' && makes.length >= 1 && makes.length <= 2)) {
        filters.push(makes.length === 0 ? 'No makes' : `Make: ${names(makes, 'makes')}`)
    }
    if (f.counties) {
        const all = Object.keys(Counties).length
        if (f.counties.length === 0) filters.push('No counties')
        else if (f.counties.length < all) {
            const group = CountyGroups.find(g => g.codes.length === f.counties!.length && g.codes.every(c => f.counties!.includes(c)))
            const countyNames = f.counties.map(c => Counties[c]).sort()
            filters.push(group ? `${group.name} (${group.org} region)` : `${names(countyNames, 'counties')} ${countyNames.length === 1 ? 'County' : countyNames.length <= 3 ? 'Counties' : ''}`.trim())
        }
    }
    if (f.munis && f.muniCount && f.munis.length < f.muniCount) {
        filters.push(f.munis.length === 0 ? 'No towns' : names([...f.munis].sort(), 'towns'))
    }
    // "All" only when nothing narrows it
    if (filters.length && title === 'All Reported Crashes') title = 'Reported Crashes'
    return { title, filters }
}
