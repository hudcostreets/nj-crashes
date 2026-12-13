# Plate histories: an NJ "How's My Driving"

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
- **Legacy NJDOT files (2001–2023) are stronger**: `drivers.parquet` and `pedestrians.parquet` keep `dob`, `sex`, `city`, `zip` and `license_state`, and are already on the public bucket. Date of birth + sex + ZIP5 is far more specific than the portal key, though not unique in dense ZIPs. Next: measure its collision rate the same way (age and plate consistency), and bridge 2019–2023 portal people to legacy people via matched crashes.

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
