"""`reassign_ghost_driver_deaths`: AASHTO's placeholder "driver" rows (Person Type Driver, blank Position in Vehicle)
carry the deaths of pedestrians and cyclists, whose own rows say No Apparent Injury. Where a crash has one such death
and one pedestrian or cyclist, and is a pedestrian or cyclist crash (or a pedestrian died, per the crash row), the death
moves to that person; otherwise it stays put."""
import pandas as pd

from njdot.aashto.to_njdot_persons import K, reassign_ghost_driver_deaths

O = 'No Apparent Injury (O)'
B = 'Suspected Minor Injury (B)'


def person(crash_id, person_type, severity, position=None):
    return {'crash_id': crash_id, 'Person Type': person_type, 'Position in Vehicle': position, 'Severity Rating (Person)': severity}


def severities(df):
    return list(zip(df['crash_id'], df['Person Type'], df['Severity Rating (Person)']))


def test_reassign_ghost_driver_deaths():
    joined = pd.DataFrame([
        # 1: ghost K + one pedestrian (O) → the pedestrian is the victim
        person(1, 'Driver', K),
        person(1, 'Driver', O, 'Driver'),
        person(1, 'Pedestrian', O),
        # 2: ghost K + one cyclist (B) → the cyclist
        person(2, 'Driver', K),
        person(2, 'Pedalcyclist', B),
        # 3: ghost K + two pedestrians → ambiguous, unchanged
        person(3, 'Driver', K),
        person(3, 'Pedestrian', O),
        person(3, 'Pedestrian', O),
        # 4: ghost K, no pedestrian or cyclist → unchanged
        person(4, 'Driver', K),
        person(4, 'Passenger', O, 'Front Seat - Right Side'),
        # 5: ghost K + a pedestrian already K → unchanged (two deaths, or a duplicate; either way not a move)
        person(5, 'Driver', K),
        person(5, 'Pedestrian', K),
        # 6: a real driver (Position set) killed + one pedestrian → not a ghost row, unchanged
        person(6, 'Driver', K, 'Driver'),
        person(6, 'Pedestrian', O),
        # 7: two ghost K rows + one pedestrian → ambiguous, unchanged
        person(7, 'Driver', K),
        person(7, 'Driver', K),
        person(7, 'Pedestrian', O),
        # 8: ghost K + one injured pedestrian, in a right-angle crash with no pedestrian killed → likely a motorist's
        #    death, unchanged
        person(8, 'Driver', K),
        person(8, 'Driver', O, 'Driver'),
        person(8, 'Pedestrian', B),
        # 9: ghost K + one pedestrian, crash type not a pedestrian crash but a pedestrian killed per the crash row → moved
        person(9, 'Driver', K),
        person(9, 'Pedestrian', O),
    ])
    crashes = pd.DataFrame([
        # crash_id, Crash Type, Total Pedestrians Killed (strings, as in the AASHTO files)
        {'crash_id': 1, 'Crash Type': 'Pedestrian', 'Total Pedestrians Killed': '0'},
        {'crash_id': 2, 'Crash Type': 'Pedalcyclist', 'Total Pedestrians Killed': '0'},
        {'crash_id': 3, 'Crash Type': 'Pedestrian', 'Total Pedestrians Killed': '1'},
        {'crash_id': 4, 'Crash Type': 'Fixed Object', 'Total Pedestrians Killed': '0'},
        {'crash_id': 5, 'Crash Type': 'Pedestrian', 'Total Pedestrians Killed': '2'},
        {'crash_id': 6, 'Crash Type': 'Pedestrian', 'Total Pedestrians Killed': '0'},
        {'crash_id': 7, 'Crash Type': 'Pedestrian', 'Total Pedestrians Killed': '1'},
        {'crash_id': 8, 'Crash Type': 'Right Angle', 'Total Pedestrians Killed': '0'},
        {'crash_id': 9, 'Crash Type': 'Same Direction (Rear End)', 'Total Pedestrians Killed': '1'},
    ])
    out = reassign_ghost_driver_deaths(joined, crashes)
    assert severities(out) == [
        (1, 'Driver', None),
        (1, 'Driver', O),
        (1, 'Pedestrian', K),
        (2, 'Driver', None),
        (2, 'Pedalcyclist', K),
        (3, 'Driver', K),
        (3, 'Pedestrian', O),
        (3, 'Pedestrian', O),
        (4, 'Driver', K),
        (4, 'Passenger', O),
        (5, 'Driver', K),
        (5, 'Pedestrian', K),
        (6, 'Driver', K),
        (6, 'Pedestrian', O),
        (7, 'Driver', K),
        (7, 'Driver', K),
        (7, 'Pedestrian', O),
        (8, 'Driver', K),
        (8, 'Driver', O),
        (8, 'Pedestrian', B),
        (9, 'Driver', None),
        (9, 'Pedestrian', K),
    ]
    # The input is left as it was
    assert severities(joined)[0] == (1, 'Driver', K)
