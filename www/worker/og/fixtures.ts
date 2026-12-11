/** Test fixtures: real codes and names (`public/njdot/cc2mc2mn.json`), a few per county. */
import type { CC2MC2MN as Cc2mc2mn } from '../../src/county'

export const CC2MC2MN: Cc2mc2mn = {
    2: { cn: 'Bergen', mc2mn: { 66: 'Washington Twp' } },
    3: { cn: 'Burlington', mc2mn: { 36: 'Washington Twp', 39: 'Woodland' } },
    5: { cn: 'Cape May', mc2mn: { 1: 'Avalon' } },
    9: { cn: 'Hudson', mc2mn: { 6: 'Jersey City' } },
    19: { cn: 'Sussex', mc2mn: { 11: 'Hardyston', 22: 'Vernon' } },
    99: { cn: 'Port Authority', mc2mn: { 1: 'Port Authority' } },
}
