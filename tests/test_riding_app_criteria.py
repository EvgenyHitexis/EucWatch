# Criterion 10 of feature #84 on the laptop: how long a Preset message stays.
import unittest

from eucwatch import Application, ManualClock


class RidingAppCriteria(unittest.TestCase):
    def test_a_confirmed_message_goes_at_five_seconds_and_a_failed_one_waits_for_a_touch(self):
        app = Application(clock=ManualClock())

        def ride(tenths):
            for _ in range(tenths):
                view = app.action('advance', seconds=0.1)
            return view['preset_message']

        app.action('simulator_start')
        app.action('preset_apply', slot=3)
        self.assertEqual(ride(4), {'text': 'Road, Confirmed', 'reason': None})
        self.assertEqual(ride(49), {'text': 'Road, Confirmed', 'reason': None})
        self.assertIsNone(ride(1))

        app.action('simulator_configure', control_submission='hang')
        app.action('preset_apply', slot=3)
        self.assertEqual(ride(100)['reason'], 'Sending timed out')
        self.assertEqual(ride(100)['reason'], 'Sending timed out')
        self.assertIsNone(app.action('interact')['preset_message'])
