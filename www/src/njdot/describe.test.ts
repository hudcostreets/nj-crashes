import { describe, expect, it } from "vitest"
import { Conditions, Damages, Departures, Severities, VictimTypes } from "./data"
import { ChartFilters, describeChart, joinAnd } from "./describe"

const ALL_COUNTIES = Array.from({ length: 21 }, (_, i) => i + 1)
const base: ChartFilters = {
    measure: 'crashes',
    severities: [...Severities],
    conditions: Conditions.filter(c => c !== 'n'),
    victimTypes: [...VictimTypes],
    damages: [...Damages],
    departures: [...Departures],
    makes: null,
    counties: ALL_COUNTIES,
    munis: null,
}
const d = (f: Partial<ChartFilters>) => describeChart({ ...base, ...f })

describe("joinAnd", () => {
    it("joins with commas and a final 'and'", () => {
        expect([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(joinAnd)).toEqual(['', 'a', 'a and b', 'a, b and c'])
    })
})

describe("describeChart", () => {
    it("defaults", () => {
        expect(d({})).toEqual({ title: 'All Reported Crashes', filters: [] })
        expect(d({ measure: 'people' })).toEqual({ title: 'People Killed or Injured in Reported Crashes', filters: [] })
        expect(d({ measure: 'vehicles' })).toEqual({ title: 'Vehicles in Reported Crashes', filters: [] })
    })
    it("puts severities and up to two victim types in the title", () => {
        expect(d({ severities: ['f'] }).title).toEqual('Fatal Crashes')
        expect(d({ severities: ['f', 'i'], victimTypes: ['p', 'b'] })).toEqual({
            title: 'Fatal and Injury Crashes Involving Pedestrians and Cyclists',
            filters: [],
        })
        expect(d({ victimTypes: ['p'] }).title).toEqual('Reported Crashes Involving Pedestrians')
        expect(d({ victimTypes: ['d', 'o', 'p'] })).toEqual({
            title: 'Reported Crashes',
            filters: ['Involving: Driver, Passenger, Pedestrian'],
        })
    })
    it("names people by condition and victim type", () => {
        expect(d({ measure: 'people', conditions: ['f'], victimTypes: ['p'] }).title).toEqual('Pedestrians Killed in Reported Crashes')
        expect(d({ measure: 'people', conditions: ['f', 's'] }).title).toEqual('People Killed or Seriously Injured in Reported Crashes')
        expect(d({ measure: 'people', conditions: [...Conditions], severities: ['f'] }).title).toEqual('People in Fatal Crashes')
        expect(d({ measure: 'people', conditions: ['f', 'm'] })).toEqual({
            title: 'People in Reported Crashes',
            filters: ['Condition: Fatal, Minor Injury'],
        })
    })
    it("names vehicles by make, and lists damage and departure", () => {
        expect(d({ measure: 'vehicles', makes: ['Ford'], damages: ['vdx'] })).toEqual({
            title: 'Ford Vehicles in Reported Crashes',
            filters: ['Damage: Disabling'],
        })
        expect(d({ measure: 'vehicles', makes: ['Ford', 'Honda', 'Toyota', 'BMW'], departures: ['vept', 'vepl'] })).toEqual({
            title: 'Vehicles in Reported Crashes',
            filters: ['Departure: Towed, Left at Scene', 'Make: 4 makes'],
        })
        expect(d({ makes: ['Ford', 'Honda'] }).filters).toEqual(['Make: Ford and Honda'])
    })
    it("names counties, regions and towns", () => {
        expect(d({ counties: [4] })).toEqual({ title: 'Reported Crashes', filters: ['Camden County'] })
        expect(d({ counties: [4, 1] }).filters).toEqual(['Atlantic and Camden Counties'])
        expect(d({ counties: [3, 4, 8, 11] }).filters).toEqual(['Delaware Valley (DVRPC region)'])
        expect(d({ counties: [1, 2, 3, 5] }).filters).toEqual(['4 counties'])
        expect(d({ counties: null }).filters).toEqual([])
        expect(d({ counties: [4], munis: ['Pennsauken', 'Camden'], muniCount: 37 }).filters).toEqual(['Camden County', 'Camden and Pennsauken'])
        expect(d({ counties: [4], munis: Array(37).fill('x'), muniCount: 37 }).filters).toEqual(['Camden County'])
    })
})
