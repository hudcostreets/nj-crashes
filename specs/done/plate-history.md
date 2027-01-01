# Plate histories: an NJ "How's My Driving"

**Status (2026-12-31):** background and measurements; the build is `specs/plate-pages.md`, which settles this spec's open questions.

[How's My Driving NY][hmdny] (Brian Howald, 2018; [bot][hmd-gh], [web][hmd-web], [API][hmd-api]) answers "what's this plate's record?" from NYC's [Open Parking and Camera Violations][nyc-ocv] data: parking, speed-camera and red-light-camera tickets, issued to the plate. Clones exist for DC, Chicago, Seattle and Baltimore, each built on a city publishing plate-level tickets. Goal here: the same for NJ, and especially the prior records of vehicles (and, if possible, drivers) in fatal crashes.

## Decided (2026-12-13)

- Plates may appear on the site per crash, but there's no bulk plate download. Raw portal exports stay private (`njdot-portal-snapshots.md`).
- This is public information: NJDOT's portal publishes plates, linked to each crash, the people in the vehicle and the charges. The DPPA's "personal information" ([18 U.S.C. § 2725(3)][dppa]) lists name, address, photo, SSN, licence number, phone and medical details, and excludes "information on vehicular accidents, driving violations, and driver's status". Open question to watch: [*Lucas v. Carfax*][carfax] (D. Md., 2026) let a DPPA claim over resold crash reports proceed. That case concerns names and addresses, which we don't have. Not legal advice.

## What NJ has

- **Crash portal, 2019+ (have it)**: `Vehicle.platenumber` + `platestate`, linked to `Crash` (date, place, `fatalcrashind`), `Person` and `Citation.charge`. Statewide, so it supports a plate → crashes history. Charges are summonses written at the crash, not convictions.
- **No camera tickets**: speed cameras are banned, and the red-light camera pilot ended in 2014. School-zone speed camera bills ([S3218][s3218] / [A5856][a5856], Jan 2026) are pending.
- **Parking tickets** are municipal, and no NJ city publishes them as open data that I found. An OPRA request to a parking authority or police department (Jersey City, Hoboken, Newark) might return plate-level tickets.
- **Moving violations** are municipal-court records (ATS), governed by Court Rule 1:38, not OPRA. [Municipal Court Case Search][mccs] looks cases up by ticket number, name or licence number, but not by plate. [NJMCDirect][njmc] needs a ticket number. The Judiciary sells some ATS reports, but says it does no custom programming for private interests; a bulk Rule 1:38 request is uncertain.
- **MVC driver abstracts** are DPPA-restricted and unavailable.
- **NJTR-1 crash reports** carry names, birthdates and licence numbers, and are obtainable per crash (OPRA to the police department, or BuyCrash). For fatal crashes, ~600/yr, a per-crash workflow is feasible: report → licence number → MCCS ticket history. That is a true driver history, done one crash at a time.

## Measured (2025–26 exports only, 2026-12-13)

- **Plates**: 99.3% of 949,313 vehicles have one, and 83% are NJ. Cleaning is needed: 129 one-character and 6,606 two-character values, and 12 values recurring on more than 50 vehicles (placeholders).
- **Vehicles in fatal crashes** (635 crashes, 924 non-parked vehicles with usable plates): 50 (5.4%) were in an earlier crash in the same ~2 years, 45 of them once. 8 of those earlier crashes carried a real driver charge: careless driving, leaving the scene, suspended licence, uninsured. The other 20 charge rows are the literal string `None`. With 2019–2024 added, the lookback grows from ≤2 years to ≤8.
- **Linking drivers across vehicles** with portal fields only (no names, birthdates or licence numbers). Key: sex, eye colour, licence state, licence expiry date, ZIP5, plus age:
  - 791,701 drivers have the full key. 101,563 keys recur across crashes.
  - 73,143 of the recurring keys mix birth years two or more apart, so they're different people.
  - Of the 28,420 consistent keys, about 4,000 are expected to be coincidences: two random drivers' birth years fall within 1 of each other 5.2% of the time. So about 1 in 7 apparent links is wrong.
  - Fatal-crash drivers: 73 of 896 keyed have an earlier crash under a consistent key, 55 of them in a different vehicle.
  - Licence expiry dates look partly unreliable: the 1st of the month is 4.5× as common as other days, and days 1–12 run ~50% above days 13–31.
  - The expiry dates look birthday-aligned with some noise. Days 13–31 are roughly flat, as birthdays would be. Days 1–12 run ~9k/day high, consistent with a subset whose day and month were swapped. The 1st carries extra ~90k, likely placeholders. If so, expiry month/day plus age gives an approximate birthdate. Confirm on the 2019–2023 overlap with the legacy files, which have real birthdates.
  - **Conclusion**: good for flagging candidates for human review, not for publishing "this driver's prior crashes".
- **Legacy NJDOT files (2001–2023)**: `drivers.parquet` and `pedestrians.parquet` keep `dob`, `sex`, `city`, `zip` and `license_state`, and are already on the public bucket.

## Measured: legacy drivers, date of birth + sex + ZIP5 (2026-12-13)

- **Birthdates stop after 2020.** `dob` is filled for 82–86% of drivers in 2001–2020 and 0% in 2021–2023. So the legacy-to-portal bridge (to check expiry ≈ birthday) has only 2019–2020 to work with, and needs the portal's 2019–2020 exports (Crashes Notebook #4).
- **Usable records**: 7,915,052 drivers in 2001–2020 with a birthdate, M/F sex, an NJ ZIP (07xxx/08xxx), and age 15–99. They form 4,417,271 keys; 1,813,426 keys appear in two or more crashes, for 7,054,864 crash pairs.
- **Coincidences**, estimated by shuffling ZIPs among drivers of the same sex born in the same decade. That keeps each ZIP's age mix but scatters each person's records, so whatever links survive are chance:

  | | Linked crash pairs | By chance |
  |---|---|---|
  | Any years apart (2001–2020) | 7,054,864 | 35% |
  | ≤ 3 calendar years apart | 3,240,649 | 28% |
  | ≤ 1 calendar year apart | 1,679,632 | 25% |

  - By ZIP size (records per sex and ZIP over 20 years): 13% by chance where under 5k, 32% at 5–20k, 48% at 20–50k.
  - Per driver: 30% of records share their key with another crash within a calendar year, against 10% by chance; 47% vs 19% within 3 years. The excess is concentrated in heavy repeaters: the top keys have 30–40 crashes each over 2001–2020, presumably professional drivers.
  - Placeholder birthdates are a minor factor: the 1st of the month is 1.2× as common as other days, Jan 1 1.4×. Same-day pairs (duplicate reports of one crash) are 27k of the 1.68M one-year pairs.
  - Missed links (a person who moved ZIP) aren't counted, so this measures precision, not recall.
- **Conclusion**: a birthdate doesn't make a clean key on its own. 25–35% of links are chance, worse than the portal key after its age check (about 1 in 7 wrong, over ~2 years). Too noisy for person-level histories, especially in dense ZIPs. Usable for aggregate rates (e.g. how often fatal-crash drivers had prior crashes, with the chance rate subtracted) and for flagging candidates for review. Next lever: consistency checks across the linked crashes (licence state, vehicle make/model/year).
- **Prior crashes, fatal vs. other crashes** (2004–2020 crashes, earlier crash under the same key within 3 years; legacy severity, so "fatal" is the broad definition and includes drivers who weren't at fault):

  | Crash severity | Drivers | With an earlier crash | By chance | Excess |
  |---|---|---|---|---|
  | Fatal | 12,015 | 29.0% | 9.7% | 19.3 pts |
  | Injury | 1,694,312 | 28.3% | 9.8% | 18.5 pts |
  | Property only | 4,964,545 | 28.1% | 9.7% | 18.4 pts |

  So drivers in fatal crashes are barely more likely than other crash-involved drivers to have crashed in the previous 3 years.
  - Charged drivers only (a charge on the crash report, a rough proxy for fault): fatal 30.5% vs. 10.0% by chance (20.5 pts, 2,012 drivers), property-only 28.9% vs. 10.2% (18.7 pts). Still a small gap. Only 17% of fatal-crash drivers carry a charge on the report; charges in fatal crashes often come later, from prosecutors, so this proxy is weak there.
  - The comparison that might show more: against licensed drivers rather than crash-involved ones (needs MVC counts by age/sex/ZIP), or using contributing circumstances for fault.
- Scratch scripts: `tmp/drivers/{link,link2,prior}.py`, output in `tmp/drivers/*.txt` (not committed).

## Measured: vehicles, drivers, and the driver–plate link (2025–26 exports, 2026-12-13)

Script: `tmp/drivers/plates.py` (output `tmp/drivers/plates.txt`, not committed); reads the private raw snapshots and prints only aggregates. Crash pairs on the same date are left out: 6,673 same-key pairs are mostly one crash reported twice.

- **Plates**: 68 placeholder values (`NONE`, `00`, `UNKNOWN`, `UNK`, `HITRUN`, …; 35,085 vehicles) dropped. That leaves 907,291 vehicles and 840,179 distinct plates; 87% NJ, 8% parked, 7% business-owned.

  | Crashes per plate | Plates | Share | Business-owned |
  |---|---|---|---|
  | 1 | 782,950 | 93.2% | 7% |
  | 2 | 51,568 | 6.1% | 10% |
  | 3 | 4,825 | 0.6% | 16% |
  | 4+ | 837 | 0.1% | 27% |

- **Fatal-crash vehicles** (non-parked): 1,586; 93 (5.9%) were in an earlier crash under the same plate, 12 in two or more.
- **Drivers**: 949,389; 790,692 have the full key (sex, eye colour, licence state, licence expiry date, ZIP5), with age checked to ±1 year (two unrelated drivers of one sex pass that check 5.2% of the time). 787,039 of them drove a vehicle with a usable plate.
- **Key matches, by whether the plate matches too** (pairs of crashes on different days; keys on more than 10 crashes, 2,106 of them, set aside):

  | | Pairs | Ages consistent | Ages inconsistent | Est. coincidences among consistent | Est. right |
  |---|---|---|---|---|---|
  | Same plate | 16,498 | 16,494 | 4 | ~0 | ~100% |
  | Other plate | 268,524 | 36,624 | 231,900 | ~12,600 | ~66% |
  | No plate on one side | 4,288 | 509 | 3,779 | ~210 | ~60% |

  So key + plate identifies one person; key alone across vehicles is wrong about 1 time in 3.
- **Plate-anchored drivers** (same key in two crashes of one plate): 14,440. Of these, 2,108 also match, ages consistent, in another vehicle, against ~220 expected by chance (from 4,091 anchored keys with an age-mismatched match elsewhere). So roughly 1,900 drivers, 13% of the anchored, show up in a second vehicle.
- **The key often breaks for one person**. Consecutive crashes of one plate on different days (55,727 pairs): same key 16,717 (30%); same sex, age and ZIP but a different key 14,122 (25%); a different driver 24,604 (44%). Where the key breaks, it's the expiry date (13,008 of 29,160 same-sex-age-ZIP pairs), and it usually doesn't keep its month and day (2,457), so it's recorded inconsistently, not renewed. Keying on expiry month-day instead lowers cross-vehicle precision to ~50%. The key finds about half of one person's repeat crashes.
- **Fatal-crash drivers** (1,520 keyed): 92 have an earlier crash under a consistent key (34 in the same vehicle, 60 in another), ~12 expected by chance; 215 more match with inconsistent ages (coincidences).
- **Conclusions**: a plate history describes a vehicle reliably, but 44% of a vehicle's repeat crashes have a different driver. Tying one driver's crashes across vehicles needs the key, which is wrong about a third of the time and misses about half the true links. That's fine for aggregate rates and for flagging candidates to check by hand (e.g. against NJTR-1 reports), not for publishing a person's history.

## Open design questions

- **Which vehicles?** Fatal crashes include victims' vehicles. Show a prior-history flag only for units charged at the fatal crash, or with driver-attributed contributing factors?
- **Plate search endpoint vs. per-crash only.** HMDNY is search-first. Per-crash display is still enumerable by walking crash IDs; rate limits slow that down but don't prevent it. The threat model is mild, since NJDOT already offers bulk downloads.
- **Plate ≠ driver**: fleets, rentals and business-owned vehicles (`ownerisbusinessind`), and plates moved between cars. Frame histories around the vehicle, as HMDNY does.
- **Typos** split one plate's history (false negatives). Placeholders merge unrelated vehicles (false positives); blocklist them.

[hmdny]: https://nyc.streetsblog.org/2018/03/26/want-to-know-how-often-that-driver-gets-caught-speeding-ask-howsmydrivingny
[hmd-gh]: https://github.com/bdhowald/hows_my_driving
[hmd-web]: https://github.com/bdhowald/hows_my_driving_ny_web
[hmd-api]: https://github.com/bdhowald/hows_my_driving_ny_api
[nyc-ocv]: https://catalog.data.gov/dataset/open-parking-and-camera-violations
[dppa]: https://www.law.cornell.edu/uscode/text/18/2725
[carfax]: https://www.dataprivacyandsecurityinsider.com/2026/03/carfax-motion-to-dismiss-denied-in-dppa-crash-report-data-sales-case/
[s3218]: https://pub.njleg.gov/Bills/2026/S3500/3218_I1.HTM
[a5856]: https://pub.njleg.gov/Bills/2026/A6000/5856_I1.HTM
[mccs]: https://portal.njcourts.gov/webe41/MPAWeb
[njmc]: https://www.njcourts.gov/faq/how-do-i-find-out-if-i-have-other-outstanding-municipal-court-matters
