"""The alert editor through public actions and views; no browser is involved."""
import json
import unittest
from pathlib import Path

from eucwatch import Application, ManualClock
from eucwatch.alert_editor import AlertEditor
from eucwatch.configuration import default_configuration
from eucwatch.lease import ControllerLease
from eucwatch.recording import Replay
from eucwatch.scenarios import ScenarioLibrary

FIXTURE = Path("experiments/laptop-feasibility/evidence/fixture-recording.jsonl")
# One key sequence for both alert editors; watch/tests/alert-editor.cjs replays it on the watch module.
TRACE = Path("docs/acceptance/scenarios/alert-editor-keys.json")
EDITING = (("alerts_page", {"page": 1}), ("alerts_adjust", {"alert": "speed", "delta": 1}),
           ("threshold_begin", {"alert": "speed"}), ("threshold_key", {"key": "5"}),
           ("threshold_done", {}), ("threshold_begin", {"alert": "speed"}),
           ("threshold_cancel", {}))


def settings(app=None):
    app = app or Application(clock=ManualClock())
    app.action("swipe", direction="down")
    return app


class AlertEditorTests(unittest.TestCase):
    def test_pages_cycle_through_the_four_alerts(self):
        app = settings()
        state = app.action("alerts_begin")
        self.assertEqual(state["alert_page"], 0)
        self.assertEqual([(name, row["label"], row["unit"]) for name, row in state["alert_definitions"].items()], [
            ("pwm", "High PWM", "%"),
            ("speed", "High speed", "km/h"),
            ("battery", "Low wheel battery", "%"),
            ("lost", "Lost telemetry", ""),
        ])
        seen = [app.action("alerts_page", page=page)["alert_page"] for page in (1, 2, 3, 0, 3)]
        self.assertEqual(seen, [1, 2, 3, 0, 3])
        for page in (-1, 4, 1.0, True, None):
            with self.subTest(page=page), self.assertRaisesRegex(ValueError, "alert page"):
                app.action("alerts_page", page=page)
        self.assertEqual(app.view()["alert_page"], 3)

    def test_keypad_entry_sets_the_draft_threshold_only_on_set_value(self):
        app = settings()
        saved = app.action("alerts_begin")["config"]
        entry = app.action("threshold_begin", alert="pwm")["threshold_entry"]
        self.assertEqual(entry, {"alert": "pwm", "text": ""})
        for key in ("7", "0"):
            state = app.action("threshold_key", key=key)
        self.assertEqual(state["threshold_entry"]["text"], "70")
        self.assertEqual(state["alerts_draft"]["pwm"]["threshold"], None)
        state = app.action("threshold_done")
        self.assertIsNone(state["threshold_entry"])
        self.assertEqual(state["alerts_draft"]["pwm"], {"enabled": False, "threshold": 70})
        self.assertEqual(state["config"], saved)
        entry = app.action("threshold_begin", alert="pwm")["threshold_entry"]
        self.assertEqual(entry["text"], "70")

    def test_keypad_accepts_eight_characters_and_one_decimal_point(self):
        app = settings()
        app.action("alerts_begin")
        app.action("alerts_page", page=1)
        app.action("threshold_begin", alert="speed")
        for key in "12.3.45678.9":
            state = app.action("threshold_key", key=key)
        self.assertEqual(state["threshold_entry"]["text"], "12.34567")
        app.action("threshold_key", key="backspace")
        state = app.action("threshold_key", key="backspace")
        self.assertEqual(state["threshold_entry"]["text"], "12.345")
        for key in ("Clear", "<", "-", "e", 1, None, "00"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "threshold key"):
                app.action("threshold_key", key=key)
        self.assertEqual(app.view()["threshold_entry"]["text"], "12.345")
        state = app.action("threshold_done")
        self.assertEqual(state["alerts_draft"]["speed"]["threshold"], 12.345)
        app.action("threshold_begin", alert="speed")
        for _ in range(6):
            app.action("threshold_key", key="backspace")
        state = app.action("threshold_key", key="backspace")
        self.assertEqual(state["threshold_entry"]["text"], "")

    def test_set_value_reads_the_entry_as_a_number_or_no_threshold(self):
        app = settings()
        app.action("alerts_begin")
        for keys, threshold in (
            ("", None), ("007", 7), ("5.", 5), (".5", 0.5), ("0.00005", 0.00005), ("100", 100), ("0", 0),
        ):
            with self.subTest(keys=keys):
                app.action("threshold_begin", alert="pwm")
                for _ in range(8):
                    app.action("threshold_key", key="backspace")
                for key in keys:
                    app.action("threshold_key", key=key)
                state = app.action("threshold_done")
                self.assertEqual(state["alerts_draft"]["pwm"]["threshold"], threshold)
                self.assertIs(type(state["alerts_draft"]["pwm"]["threshold"]), type(threshold))
        app.action("alerts_update", alert="pwm", threshold=1e-07)
        entry = app.action("threshold_begin", alert="pwm")["threshold_entry"]
        self.assertEqual(entry["text"], "1e-7")

    def test_keypad_cancel_and_swipe_up_discard_only_the_entry(self):
        app = settings()
        app.action("alerts_begin")
        app.action("alerts_update", alert="pwm", threshold=70)
        app.action("alerts_page", page=2)
        for leave in (("threshold_cancel", {}), ("swipe", {"direction": "up"})):
            with self.subTest(leave=leave[0]):
                app.action("threshold_begin", alert="pwm")
                app.action("threshold_key", key="7")
                state = app.action(leave[0], **leave[1])
                self.assertEqual(state["screen"], "alerts")
                self.assertIsNone(state["threshold_entry"])
                self.assertEqual(state["alert_page"], 2)
                self.assertEqual(state["alerts_draft"]["pwm"]["threshold"], 70)
        # Keypad Cancel needs no open entry and changes nothing; Set value does need one.
        before = app.view()
        state = app.action("threshold_cancel")
        for field in ("alerts_draft", "alert_page", "threshold_entry"):
            self.assertEqual(state[field], before[field])
        with self.assertRaisesRegex(ValueError, "No threshold entry is open"):
            app.action("threshold_done")
        for alert in ("lost", "rain", None):
            with self.subTest(alert=alert), self.assertRaisesRegex(ValueError, "measurement alert"):
                app.action("threshold_begin", alert=alert)

    def test_plus_and_minus_step_by_one_within_the_saved_limits(self):
        app = settings()
        app.action("alerts_begin")
        state = app.action("alerts_adjust", alert="pwm", delta=1)
        self.assertEqual(state["alerts_draft"]["pwm"]["threshold"], 0)  # Not set starts at 0.
        app.action("alerts_adjust", alert="pwm", delta=-1)
        self.assertEqual(app.view()["alerts_draft"]["pwm"]["threshold"], 0)
        for alert, start, delta, expected in (
            ("pwm", 99.5, 1, 100), ("battery", 100, 1, 100), ("battery", 0.5, -1, 0),
            ("speed", 3276, 1, 3276.7), ("speed", 3276.7, 1, 3276.7), ("speed", 70.5, 1, 71.5),
            ("pwm", 707, -1, 100), ("pwm", 70, -1, 69),
        ):
            with self.subTest(alert=alert, start=start, delta=delta):
                app.action("alerts_update", alert=alert, threshold=start)
                state = app.action("alerts_adjust", alert=alert, delta=delta)
                self.assertEqual(state["alerts_draft"][alert]["threshold"], expected)
        saved = app.action("alerts_save")["config"]["alerts"]
        self.assertEqual([saved[name]["threshold"] for name in ("pwm", "speed", "battery")],
                         [69, 71.5, 0])
        app.action("alerts_begin")
        for payload in ({"alert": "lost", "delta": 1}, {"alert": "pwm", "delta": 2},
                        {"alert": "pwm", "delta": True}, {"alert": "pwm"}):
            with self.subTest(payload=payload), self.assertRaisesRegex(ValueError, "adjustment"):
                app.action("alerts_adjust", **payload)
        for threshold in (float("nan"), float("inf"), "70", True):
            with self.subTest(threshold=threshold), self.assertRaisesRegex(ValueError, "adjustment"):
                app.action("alerts_update", alert="pwm", threshold=threshold)
                app.action("alerts_adjust", alert="pwm", delta=1)

    def test_failed_save_explains_itself_until_the_next_accepted_editor_action(self):
        app = settings()
        saved = app.action("alerts_begin")["config"]
        app.action("alerts_update", alert="pwm", enabled=True)

        def fail():
            with self.assertRaisesRegex(ValueError, "threshold is required to enable High PWM"):
                app.action("alerts_save")
            state = app.view()
            self.assertEqual(state["config"], saved)
            self.assertEqual(state["validation_error"], "A threshold is required to enable High PWM")
            return state

        fail()
        # A Test vibration and refused editor actions leave the explanation shown, as on the watch.
        app.action("alert_test", alert="pwm")
        for refused, payload in (("alerts_page", {"page": 4}), ("alerts_adjust", {"alert": "lost", "delta": 1}),
                                 ("alerts_update", {"alert": "rain", "enabled": True}),
                                 ("threshold_key", {"key": "1"}), ("threshold_begin", {"alert": "lost"})):
            with self.subTest(refused=refused), self.assertRaises(ValueError):
                app.action(refused, **payload)
            self.assertIn("threshold is required", app.view()["validation_error"])
        for change, payload in (("alerts_page", {"page": 1}), ("alerts_update", {"alert": "lost", "enabled": False}),
                                ("alerts_adjust", {"alert": "speed", "delta": 1}),
                                ("threshold_begin", {"alert": "pwm"}), ("threshold_cancel", {})):
            with self.subTest(change=change):
                fail()
                self.assertIsNone(app.action(change, **payload)["validation_error"])
        fail()
        app.action("threshold_begin", alert="pwm")
        app.action("threshold_key", key="7")
        app.action("threshold_key", key="0")
        state = app.action("threshold_done")
        self.assertIsNone(state["validation_error"])
        state = app.action("alerts_save")
        self.assertIsNone(state["alerts_draft"])
        self.assertEqual(state["config"]["revision"], saved["revision"] + 1)
        self.assertEqual(state["config"]["alerts"]["pwm"], {"enabled": True, "threshold": 70})
        self.assertEqual(state["config"]["alerts"]["speed"], {"enabled": False, "threshold": 0})
        self.assertEqual(state["screen"], "settings")
        self.assertEqual(state["command_events"], [])

    def test_a_missing_threshold_names_the_alert_the_editor_shows(self):
        # The same messages are pinned on the watch in watch/tests/alert-editor.cjs.
        for page, alert, message in (
            (0, "pwm", "A threshold is required to enable High PWM"),
            (1, "speed", "A threshold is required to enable High speed"),
            (2, "battery", "A threshold is required to enable Low wheel battery"),
        ):
            with self.subTest(alert=alert):
                app = settings()
                app.action("alerts_begin")
                app.action("alerts_page", page=page)
                app.action("alerts_update", alert=alert, enabled=True)
                with self.assertRaises(ValueError) as refused:
                    app.action("alerts_save")
                self.assertEqual(str(refused.exception), message)
                state = app.view()
                self.assertEqual((state["alert_page"], state["validation_error"]), (page, message))

    def test_set_value_refuses_an_entry_outside_the_limits_or_without_a_number(self):
        # The watch refuses the same entries (shared trace and watch/tests/alert-editor.cjs).
        for page, alert, keys in ((0, "pwm", "101"), (0, "pwm", "707"), (1, "speed", "3276.8"),
                                  (2, "battery", "."), (2, "battery", "0."), (2, "battery", "100.01")):
            with self.subTest(alert=alert, keys=keys):
                app = settings()
                app.action("alerts_begin")
                app.action("alerts_page", page=page)
                app.action("threshold_begin", alert=alert)
                for key in ("backspace", *keys):  # edit the entry: a first "." would give "0."
                    app.action("threshold_key", key=key)
                with self.assertRaises(ValueError) as refused:
                    app.action("threshold_done")
                message = "Enter a number" if keys in (".", "0.") else "Threshold outside supported range"
                self.assertEqual(str(refused.exception), message)
                state = app.view()
                self.assertEqual(state["validation_error"], message)
                self.assertEqual(state["threshold_entry"]["text"], keys)
                self.assertIsNone(state["alerts_draft"][alert]["threshold"])
                # The next key is accepted and clears the explanation.
                state = app.action("threshold_key", key="backspace")
                self.assertIsNone(state["validation_error"])
        app = settings()
        app.action("alerts_begin")
        app.action("alerts_page", page=1)
        app.action("threshold_begin", alert="speed")
        for key in "3276.7":
            app.action("threshold_key", key=key)
        self.assertEqual(app.action("threshold_done")["alerts_draft"]["speed"]["threshold"], 3276.7)

    def test_save_names_the_alert_and_its_range_for_an_out_of_range_draft(self):
        app = settings()
        app.action("alerts_begin")
        for alert, threshold, message in (
            ("battery", 101, "Invalid Low wheel battery threshold (0-100 %)"),
            ("pwm", -1, "Invalid High PWM threshold (0-100 %)"),
            ("speed", 3300, "Invalid High speed threshold (0-3276.7 km/h)"),
        ):
            with self.subTest(alert=alert):
                app.action("alerts_begin")
                app.action("alerts_update", alert=alert, threshold=threshold)
                with self.assertRaises(ValueError) as refused:
                    app.action("alerts_save")
                self.assertEqual(str(refused.exception), message)
                self.assertEqual(app.view()["validation_error"], message)
                self.assertEqual(app.view()["config"]["revision"], 0)

    def test_cancel_discards_the_draft_and_keeps_the_saved_alerts(self):
        app = settings()
        saved = app.action("alerts_begin")["config"]
        app.action("alerts_update", alert="pwm", enabled=True, threshold=70)
        app.action("alerts_page", page=2)
        state = app.action("alerts_cancel")
        self.assertIsNone(state["alerts_draft"])
        self.assertEqual(state["config"], saved)
        self.assertEqual(state["screen"], "settings")

    def test_page_and_entry_are_discarded_with_the_draft(self):
        discards = {
            "Cancel": (("alerts_cancel", {}),),
            "swipe up": (("swipe", {"direction": "up"}), ("swipe", {"direction": "up"})),
            "Presets": (("preset_slots", {}), ("swipe", {"direction": "up"})),
            "Save": (("threshold_done", {}), ("alerts_save", {})),
        }
        for label, actions in discards.items():
            with self.subTest(discard=label):
                app = settings()
                app.action("alerts_begin")
                app.action("alerts_page", page=1)
                app.action("threshold_begin", alert="speed")
                app.action("threshold_key", key="4")
                for action, payload in actions:
                    state = app.action(action, **payload)
                self.assertEqual(state["screen"], "settings")
                self.assertIsNone(state["threshold_entry"])
                self.assertIsNone(state["alerts_draft"])
                state = app.action("alerts_begin")
                self.assertEqual((state["alert_page"], state["threshold_entry"], state["validation_error"]), (0, None, None))
        app = settings()
        app.action("alerts_begin")
        app.action("alerts_page", page=2)
        app.action("threshold_begin", alert="battery")
        state = app.action("alerts_begin")  # Reopening starts afresh.
        self.assertEqual((state["alert_page"], state["threshold_entry"]), (0, None))

    def test_an_open_editor_keeps_the_screen_awake(self):
        clock = ManualClock()
        app = settings(Application(clock=clock))
        app.action("alerts_begin")
        for action, payload in EDITING:
            clock.advance(40)
            self.assertTrue(app.action(action, **payload)["awake"])
        clock.advance(40)
        self.assertTrue(app.view()["awake"])
        app.action("alerts_cancel")
        clock.advance(30)
        self.assertFalse(app.view()["awake"])

    def test_editor_actions_follow_alerts_update_when_asleep_or_in_recovery(self):
        # Application accepts alert draft edits in any screen state; the Canvas
        # refuses touches while asleep or in recovery.
        for state in ("asleep", "recovery"):
            with self.subTest(state=state):
                clock = ManualClock()
                app = settings(Application(clock=clock))
                if state == "asleep":
                    app.action("sleep")
                else:
                    app.action("button_down")
                    clock.advance(30)
                app.action("alerts_begin")
                view = app.view()
                self.assertEqual((view["awake"], view["recovery"]), (state == "recovery", state == "recovery"))
                app.action("alerts_update", alert="lost", enabled=False)
                for action, payload in EDITING:
                    app.action(action, **payload)
                state_view = app.action("alerts_save")
                self.assertEqual(state_view["config"]["alerts"]["speed"]["threshold"], 5)
                self.assertFalse(state_view["config"]["alerts"]["lost"]["enabled"])

    def test_read_only_replay_allows_local_alert_editing_without_wheel_commands(self):
        app = Application(clock=ManualClock())
        app.action("replay_start", recording=Replay.load(FIXTURE))
        app.action("swipe", direction="down")
        app.action("alerts_begin")
        for action, payload in EDITING:
            app.action(action, **payload)
        state = app.action("alerts_save")
        self.assertEqual(state["mode"], "replay")
        self.assertEqual(state["config"]["alerts"]["speed"], {"enabled": False, "threshold": 5})
        self.assertEqual(state["command_events"], [])

    def test_any_draft_threshold_is_shown_as_the_watch_spells_it(self):
        app = settings()
        app.action("alerts_begin")
        app.action("alerts_page", page=1)
        for threshold, text in ((float("inf"), "Infinity"), (1e21, "1e+21"), (123456789012.5, "123456789012.5"),
                                (-3, "-3"), (float("nan"), "NaN")):
            with self.subTest(threshold=threshold):
                app.action("alerts_update", alert="speed", threshold=threshold)
                self.assertEqual(app.action("threshold_begin", alert="speed")["threshold_entry"]["text"], text)
        app.action("threshold_cancel")
        with self.assertRaisesRegex(ValueError, "Invalid High speed threshold"):
            app.action("alerts_save")
        self.assertEqual(app.view()["validation_error"], "Invalid High speed threshold (0-3276.7 km/h)")

    def test_cancel_leaves_and_discards_the_draft_at_the_editor(self):
        editor = AlertEditor()
        self.assertFalse(editor.is_open())
        editor.open(default_configuration()["alerts"])
        self.assertTrue(editor.is_open())
        editor.action("threshold_begin", {"alert": "pwm"}, default_configuration())
        self.assertTrue(editor.entry_open())
        self.assertEqual(editor.action("alerts_cancel", {}, default_configuration()), {"leave": True})
        self.assertEqual((editor.is_open(), editor.entry_open()), (False, False))
        self.assertEqual((editor.view()["alerts_draft"], editor.view()["threshold_entry"]), (None, None))

    def test_no_editor_view_without_an_alert_draft(self):
        app = settings()
        self.assertIsNone(app.view()["alerts_draft"])
        with self.assertRaises(ValueError):
            app.action("alerts_page", page=1)

    def test_the_shared_key_sequence_trace(self):
        trace = json.loads(TRACE.read_text(encoding="utf-8"))
        config = default_configuration()
        config["alerts"] = trace["alerts"]
        editor = AlertEditor()
        editor.open(config["alerts"])
        for index, step in enumerate(trace["steps"]):
            refused, result = None, None
            try:
                result = editor.action(step["action"], dict(step["payload"]), config)
            except ValueError as exc:
                refused = str(exc)
            view = editor.view()
            observed = {"page": view["alert_page"], "entry": view["threshold_entry"], "draft": view["alerts_draft"],
                        "refused": refused, "reason": view["validation_error"] or ""}
            if result is not None:
                observed["saved"] = {"revision": result["save"]["revision"], "alerts": result["save"]["alerts"]}
            with self.subTest(step=index, action=step["action"], payload=step["payload"]):
                self.assertEqual(observed, step["expect"])
        self.assertEqual(config["revision"], 0)


class NoLive:
    async def disconnect(self):
        pass

    def status(self):
        return None


class AlertEditorControllerTests(unittest.IsolatedAsyncioTestCase):
    async def test_only_the_controlling_browser_edits_alerts(self):
        app = settings()
        lease = ControllerLease(app, NoLive(), ScenarioLibrary(), ManualClock(), timeout=10.0)
        owner = lease.acquire(None)
        self.assertIsNone(lease.acquire(None))  # A second browser only views.

        def request(controller, identity, action, **payload):
            return {"controller": controller, "id": identity, "action": action,
                    "epoch": app.session, **payload}

        await lease.act(request(owner, "open", "alerts_begin"))
        for index, (action, payload) in enumerate(EDITING):
            with self.subTest(action=action), self.assertRaisesRegex(ValueError, "Valid controller"):
                await lease.act(request("viewer", f"viewer-{index}", action, **payload))
            state = await lease.act(request(owner, f"owner-{index}", action, **payload))
        self.assertEqual(state["alerts_draft"]["speed"]["threshold"], 5)


if __name__ == "__main__":
    unittest.main()
