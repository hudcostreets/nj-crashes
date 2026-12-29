/** The officials for a spot today, by area (town, county, legislative and congressional district, state), linking to
 *  electeds' pages for each person and area. */
import { Fragment } from "react"
import { areaUrl, ELECTEDS_SITE, personUrl, repGroups, usePoint } from "@/src/electeds"

const A = ({ href, children }: { href: string, children: React.ReactNode }) =>
    <a href={href} target="_blank" rel="noreferrer">{children}</a>

/** "New Jersey Legislative District 32" → "Legislative District 32" */
const areaName = (name: string) => name.replace(/^New Jersey (?=Legislative|Congressional)/, "")

export default function RepresentedBy({ lat, lon, crashYear }: { lat: number | null, lon: number | null, crashYear?: number }) {
    const { data, error } = usePoint(lat, lon)
    if (lat == null || lon == null) return null
    if (error) return <p style={{ fontSize: "0.85em", opacity: 0.75 }}>Couldn't load officials from <A href={ELECTEDS_SITE}>electeds</A>.</p>
    if (!data) return <p style={{ fontSize: "0.85em", opacity: 0.75 }}>Loading officials…</p>
    const groups = repGroups(data)
    if (!groups.length) return null
    const thisYear = new Date().getFullYear()
    // The current maps' first terms: legislators seated in January 2024, House members in January 2023
    const moved = crashYear == null ? [] : [
        ...crashYear < 2024 ? ["legislative (the current map since 2024)"] : [],
        ...crashYear < 2023 ? ["congressional (since 2023)"] : [],
    ]
    return <>
        <ul>
            {groups.map(({ area, roles }) => (
                <li key={area.id}>
                    <b><A href={areaUrl(area.path)}>{areaName(area.name)}</A>:</b>{" "}
                    {roles.map(({ role, terms }, i) => (
                        <Fragment key={role}>
                            {i > 0 && " · "}
                            {role}{" "}
                            {terms.map((t, j) => (
                                <Fragment key={t.id}>
                                    {j > 0 && ", "}
                                    <A href={personUrl(t.person.id)}>{t.person.name}</A>
                                    {t.party && ` (${t.party})`}
                                </Fragment>
                            ))}
                        </Fragment>
                    ))}
                </li>
            ))}
        </ul>
        <p style={{ fontSize: "0.85em", opacity: 0.75 }}>
            Today's officials for this spot, from <A href={ELECTEDS_SITE}>electeds</A>
            {crashYear != null && crashYear < thisYear && <>; who held each seat in {crashYear} isn't recorded there yet</>}
            {moved.length > 0 && <>, and district lines have changed since: {moved.join(", ")}</>}.
            {!groups.some(g => g.area.kind === "muni") && <> Town officials are only in electeds for Hudson County so far.</>}
        </p>
    </>
}
