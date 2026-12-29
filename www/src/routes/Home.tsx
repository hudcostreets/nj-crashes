import { Head } from "@/src/lib/head"
import { url } from "@/src/site"
import { getBasePath } from "@/src/lib/basePath"
import { AashtoDashboard, NjdotRawData, NjspFatalAcc } from "@/src/urls"
import { GitHub } from "@/src/socials"
import Footer from "@/src/footer"
import A from "@/src/lib/a"
import { EndYear } from "@/src/constants"
import css from "@/src/home.module.scss"
import CrashPlot from "@/src/njdot/CrashPlot"
import { CrashMapSection } from "@/src/map/CrashMapSection"
import { FatalitiesPerYearPlot } from "@/src/njsp/FatalitiesPerYearPlot"
import { YtdDeathsPlot } from "@/src/njsp/YtdDeathsPlot"
import { HomicidesComparisonPlot } from "@/src/njsp/HomicidesComparisonPlot"
import { FatalitiesByMonthBarsPlot } from "@/src/njsp/FatalitiesByMonthBarsPlot"
import { PlotContainer } from "@/src/components/PlotContainer"
import { GeoNavBar } from "@/src/components/GeoNavBar"
import { useGeoFilter } from "@/src/GeoFilterContext"
import { normalize } from "@/src/county"
import { RegionNotFound } from "@/src/components/RegionNotFound"
import { Counties } from "@/src/njdot/data"
import { YearStatsSection } from "@/src/tables/YearStatsSection"
import { NjspCrashesSection } from "@/src/tables/NjspCrashesSection"
import { NjdotCrashesSection } from "@/src/tables/NjdotCrashesSection"
import { NjspSection } from "@/src/njsp/NjspSection"
import { PageFiltersProvider, usePageFilters } from "@/src/PageFiltersContext"
import { VICTIM_LABEL_SINGULAR, VICTIM_TYPES } from "@/src/njsp/victim-types"
import { LazySection } from "@/src/components/LazySection"
import { PlotInfo } from "@/src/icons"
import { useEffect } from "react"
import { KEEP_PIN_SELECTOR } from "pltly/interaction"
import { ResetSoloProvider, useResetAllSolo } from "@/src/lib/ResetSoloContext"
import { SectionLink } from "use-prms/sections"

export default function Home() {
    const basePath = getBasePath()
    const { cc, mc, countyName, municipalityName, cc2mc2mn, countySlugUnresolved, muniSlugUnresolved } = useGeoFilter()

    // If the URL contains a county/muni segment that didn't resolve, replace
    // the whole homepage payload with a `<RegionNotFound>` panel. Silent
    // fallthrough to the state / county view was misleading — the URL and
    // page title stayed out of sync.
    if (countySlugUnresolved) {
        return (
            <div className={css.container}>
                <Head title="Not found — NJ Car Crash Data" description="Unknown county" url={url} />
                <main className={css.index}>
                    <RegionNotFound kind="county" slug={countySlugUnresolved} cc2mc2mn={cc2mc2mn} />
                </main>
            </div>
        )
    }
    if (muniSlugUnresolved && cc !== null && countyName) {
        const countySlug = normalize(countyName)
        const mc2mn = cc2mc2mn?.[cc]?.mc2mn
        return (
            <div className={css.container}>
                <Head title={`Not found — ${countyName} County — NJ Car Crash Data`} description="Unknown municipality" url={url} />
                <main className={css.index}>
                    <RegionNotFound
                        kind="muni"
                        slug={muniSlugUnresolved}
                        countyName={countyName}
                        countySlug={countySlug}
                        mc2mn={mc2mn}
                    />
                </main>
            </div>
        )
    }

    // Build title and description based on geo filter
    const regionLabel = municipalityName
        ? `${municipalityName}, ${countyName} County`
        : countyName
            ? `${countyName} County`
            : null
    const title = regionLabel ? `${regionLabel} — NJ Car Crash Data` : "NJ Car Crash Data"
    const description = regionLabel
        ? `Car crash data for ${regionLabel}, NJ`
        : "Analysis & Visualization of car crash data published by NJ State Police and NJ DOT"
    const pageUrl = countyName
        ? municipalityName
            ? `${url}/c/${normalize(countyName)}/${normalize(municipalityName)}`
            : `${url}/c/${normalize(countyName)}`
        : url

    const geo = regionLabel ? ` · ${regionLabel}` : ''

    // Map county code to counties array for CrashPlot
    const countyFilter = cc !== null ? [Number(cc)] : Object.keys(Counties).map(Number)

    return (
        <ResetSoloProvider>
        <HomeInner
            title={title}
            description={description}
            pageUrl={pageUrl}
            regionLabel={regionLabel}
            geo={geo}
            countyName={countyName}
            municipalityName={municipalityName}
            cc={cc}
            mc={mc}
            countyFilter={countyFilter}
            basePath={basePath}
        />
        </ResetSoloProvider>
    )
}

function HomeInner({ title, description, pageUrl, regionLabel, geo, countyName, municipalityName, cc, mc, countyFilter, basePath }: {
    title: string, description: string, pageUrl: string, regionLabel: string | null, geo: string,
    countyName: string | null, municipalityName: string | null,
    cc: number | null, mc: number | null, countyFilter: number[], basePath: string,
}) {
    const resetAll = useResetAllSolo()

    // Page heading drops the county for muni pages — the breadcrumb
    // (`NJ / Hudson / Jersey City`) directly above already carries it.
    const headingLabel = municipalityName
        ? `${municipalityName} Crash Data`
        : countyName
            ? `${countyName} County Crash Data`
            : "NJ Car Crash Data"

    // Document-level click listener so empty page margins (outside the
    // centered `.container`) also reset. Exclude interactive areas.
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            const target = e.target as Element | null
            if (!target) return
            // Legend items and annotations (clicking ⚠ pins its note)
            if (target.closest(KEEP_PIN_SELECTOR)) return
            if (target.closest('button, a, select, input, label, summary')) return
            if (target.closest('[class*="iconLegend"], .pltly-legend-row')) return
            if (target.closest('[class*="controlsContent"]')) return
            if (target.closest('[class*="bodyPanel"]')) return
            resetAll()
        }
        document.addEventListener('click', handler)
        return () => document.removeEventListener('click', handler)
    }, [resetAll])

    return (
        <div className={css.container}>
            <Head
                title={title}
                description={description}
                url={pageUrl}
                thumbnail="https://crashes-data.hccs.dev/og.jpg"
            />

            <main className={css.index}>
                <PageFiltersProvider>
                <GeoNavBar />
                <h1 className={css.title}>{headingLabel}</h1>
                {!regionLabel && (
                    <p>
                        Data analysis and visualization from three NJ sources:{" "}
                        <A title="NJ State Police fatal crash data" href={NjspFatalAcc}>NJ State Police</A> (fatal crashes, 2001-present, updated daily),{" "}
                        <A title="NJ DOT raw crash data" href={NjdotRawData}>NJ DOT raw</A> (all crashes including property-damage and injury, 2001-{EndYear}), and the{" "}
                        <A title="NJDOT AASHTOWare crash dashboard" href={AashtoDashboard}>AASHTOWare dashboard</A> (fatal + injury crashes, 2023-{EndYear}).
                    </p>
                )}
                {!regionLabel && (
                    <p>
                        Code and cleaned data are <A href={GitHub.href}>on GitHub</A>.
                    </p>
                )}

                {/* Crash map — visual hook, lifted above the plot+table sections per
                    the home-rework plan (specs/ROADMAP.md item (c)). Titled after what it shows. */}
                <PlotContainer showHr={false}>
                    <CrashMapSection
                        renderTitle={title => <h2 id="map"><SectionLink id="map">{title}</SectionLink></h2>}
                        key={`map-${cc}-${mc}`}
                        cc={cc}
                        mc={mc}
                        fullScreenHref={`/map${cc !== null ? `/c/${countyName?.toLowerCase().replace(/\s+/g, "-")}${mc !== null && municipalityName ? `/${municipalityName.toLowerCase().replace(/\s+/g, "-")}` : ""}` : ""}`}
                        scopeLabel={
                            mc !== null && municipalityName ? `${municipalityName}, ${countyName} County`
                            : cc !== null && countyName ? `${countyName} County`
                            : undefined
                        }
                    />
                </PlotContainer>

                <NjspSection>
                    <PlotContainer><FatalitiesPerYearPlot key={`p1-${cc}-${mc}`} initialCounty={countyName} cc={cc} mc={mc} regionLabel={regionLabel} /></PlotContainer>

                    {/* NJSP Fatal Crashes Table */}
                    <h2 id="njsp-crashes"><SectionLink id="njsp-crashes">Recent Fatal Crashes</SectionLink></h2>
                    <NjspFatalsSubtitle geo={geo} />
                    <LazySection placeholder={<p>Loading crash data...</p>}>
                        <NjspCrashesSection key={`njsp-${cc}-${mc}`} />
                    </LazySection>

                    <PlotContainer><YtdDeathsPlot key={`ytd-${cc}-${mc}`} county={countyName} cc={cc} mc={mc} regionLabel={regionLabel} /></PlotContainer>
                    <PlotContainer><HomicidesComparisonPlot key={`hom-${cc}-${mc}`} county={countyName} cc={cc} mc={mc} regionLabel={regionLabel} /></PlotContainer>
                    <PlotContainer><FatalitiesByMonthBarsPlot key={`fbm-${cc}-${mc}`} county={countyName} cc={cc} mc={mc} regionLabel={regionLabel} /></PlotContainer>
                </NjspSection>

                {/* All reported crashes (NJDOT-sourced); the chart titles the section after what it shows */}
                <PlotContainer showHr={false}>
                    <CrashPlot
                        key={`dot-${cc}-${mc}`}
                        counties={countyFilter}
                        mc={mc}
                        renderTitle={title => <h2 id="njdot"><SectionLink id="njdot">{title}</SectionLink></h2>}
                        subtitle={regionLabel
                            ? <NjdotSubtitle prefix="Reported to police" geo={geo} />
                            : <p>
                                Every crash reported to police in NJ — <b>fatal</b>, <b>injury</b>, or <b>other</b> (property damage).
                                {" "}~7 million records back to 2001 (through {EndYear}).
                                {" "}Filter by year and victim type from the top nav, or narrow the view below.
                                {" "}Source: <A title="NJ DOT raw crash data" href={NjdotRawData}>NJ DOT</A>.
                            </p>
                        }
                    />
                </PlotContainer>

                {/* Annual Statistics */}
                <h2 id="stats"><SectionLink id="stats">Annual Statistics</SectionLink></h2>
                <NjdotSubtitle prefix="All crashes reported to police" geo={geo} />
                <LazySection placeholder={<p>Loading annual statistics...</p>}>
                    <YearStatsSection key={`stats-${cc}-${mc}`} />
                </LazySection>

                {/* Crash Details */}
                <h2 id="njdot-crashes"><SectionLink id="njdot-crashes">Crash Details</SectionLink></h2>
                <NjdotSubtitle prefix="Injury and fatal crashes reported to police" geo={geo} />
                <LazySection placeholder={<p>Loading crash data...</p>}>
                    <NjdotCrashesSection key={`njdot-${cc}-${mc}`} />
                </LazySection>

                <Footer />
                </PageFiltersProvider>
            </main>
        </div>
    )
}

function NjdotSubtitle({ prefix, geo }: { prefix: string, geo: string }) {
    const section = usePageFilters()
    // NJDOT tables/plots clamp the upper bound to `EndYear` since the DOT
    // data set ends there. Mirror that here so the subtitle range shown to
    // the user matches what's actually rendered below it.
    const yearText = section?.yearRangeActive
        ? `${section.yearRange[0]}–${Math.min(section.yearRange[1], EndYear)}`
        : `2001–${EndYear}`
    return <div className={css.subtitle}>{prefix}, {yearText}{geo}</div>
}

function NjspFatalsSubtitle({ geo }: { geo: string }) {
    const section = usePageFilters()
    const yearText = section?.yearRangeActive
        ? `${section.yearRange[0]}–${section.yearRange[1]}`
        : "2001–present"
    // Filter labels: include only when fewer than all 4 types are selected.
    // Preserve canonical order (driver, passenger, pedestrian, cyclist) so
    // "driver/pedestrian" never reads as "pedestrian/driver".
    let typeText = ""
    if (section?.typesActive) {
        const labels = VICTIM_TYPES
            .filter(t => section.selectedTypes.includes(t))
            .map(t => VICTIM_LABEL_SINGULAR[t])
        typeText = ` ${labels.join("/")}`
    }
    return (
        <div className={css.subtitle}>
            Fatal{typeText} crashes, {yearText}{geo} <PlotInfo source="njsp" showLegendHint={false} />
        </div>
    )
}
