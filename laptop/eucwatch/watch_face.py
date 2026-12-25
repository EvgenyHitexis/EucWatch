"""The watch face: the screen and the way between screens, whether it is awake, the side button and recovery."""

import math
from typing import Any

from .alert_editor import AlertEditor
from .presets import PresetEditor

IDLE_SLEEP_S = 30  # without an interaction, an awake screen sleeps
RECOVERY_HOLD_S = 30  # a hold of the side button leads into recovery
RESTART_HOLD_S = 5  # on the recovery screen, a hold leads back out
COUNTDOWN_FROM_S = 5  # the second of a hold from which the time left to recovery is told
EPSILON = 1e-9


class WatchFace:
    """What the rider sees and presses.

    Times are the caller's elapsed seconds: the face owns no clock. It is given the two editors because
    an open one keeps the screen awake, and going back closes them a step at a time.
    """

    def __init__(self, editor: PresetEditor, alert_editor: AlertEditor, now: float) -> None:
        self.editor = editor
        self.alert_editor = alert_editor
        self.screen = "dashboard"
        self.awake = True
        self.button_down = False
        self.wake_cycle = False
        self.button_started: float | None = None
        self.recovery = False
        self.released_in_recovery = False
        self.last_interaction = now

    def interacted(self, now: float) -> None:
        self.last_interaction = now

    def sleep(self) -> None:
        if not self.awake or self.screen != "settings":
            raise ValueError("Sleep screen is available inside Settings")
        # To the watch the open alert editor is not Settings: it ignores Sleep there.
        if not self.alert_editor.is_open():
            self.awake = False

    def wake(self) -> None:
        self.awake = True

    def sleep_if_idle(self, now: float, keep_awake: bool) -> None:
        if (
            self.awake
            and not keep_awake
            and not self.button_down
            and not self.recovery
            and not self.alert_editor.is_open()
            and not self.editor.is_open()
            and now - self.last_interaction >= IDLE_SLEEP_S - EPSILON
        ):
            self.awake = False

    def press(self, now: float) -> None:
        """The side button goes down; on a sleeping screen the press only wakes (wake_cycle)."""
        self.button_down = True
        self.button_started = now
        self.wake_cycle = not self.awake
        self.awake = True

    def release(self) -> None:
        """No button is held any more, so no hold goes on being timed."""
        self.released_in_recovery = self.recovery
        self.button_down = False
        self.wake_cycle = False
        self.button_started = None

    def restart_hold(self, now: float) -> None:
        """Time a held button from now: a change of time source cannot create a hold interval."""
        if self.button_down:
            self.button_started = now

    def recover_if_held(self, now: float) -> bool:
        """Enter recovery once the button has been held long enough; true while it stays held."""
        if (
            self.button_down
            and self.button_started is not None
            and now - self.button_started >= RECOVERY_HOLD_S - EPSILON
        ):
            self.recovery = True
            self.awake = True
            return True
        return False

    def recovery_held(self, now: float) -> int | None:
        """Whole seconds of a hold on the recovery screen; the hold that led there counts only once let go."""
        if not (self.recovery and self.released_in_recovery) or self.button_started is None:
            return None
        return math.floor(now - self.button_started + EPSILON)

    def restart_if_held(self, now: float) -> bool:
        """Leave recovery for the Riding dashboard once the button has been held long enough."""
        held = self.recovery_held(now)
        if held is None or held < RESTART_HOLD_S:
            return False
        self.recovery = False
        self.release()
        self.editor.close()
        self.alert_editor.close()
        self.screen = "dashboard"
        self.interacted(now)
        return True

    def recovery_in(self, now: float) -> int | None:
        """Whole seconds left of a hold that leads into recovery, told from COUNTDOWN_FROM_S on; else None."""
        if not self.button_down or self.button_started is None or self.recovery:
            return None
        held = now - self.button_started + EPSILON
        return math.ceil(RECOVERY_HOLD_S - held) if COUNTDOWN_FROM_S <= held < RECOVERY_HOLD_S else None

    def shown_screen(self) -> str:
        """The screen by the watch's name for it: an open alert editor is 'alerts' or 'threshold', not 'settings'."""
        if self.screen == "settings" and self.alert_editor.is_open():
            return "threshold" if self.alert_editor.entry_open() else "alerts"
        return self.screen

    def show_dashboard(self) -> None:
        self.screen = "dashboard"

    def show_preset_editor(self) -> None:
        self.screen = "preset_editor"

    def show_preset_slots(self) -> None:
        self.editor.close()
        self.screen = "preset_slots"

    def close_preset_editor(self) -> None:
        """Discard the preset draft; its screen, if shown, gives way to the preset slots."""
        self.editor.close()
        if self.screen == "preset_editor":
            self.screen = "preset_slots"

    def swipe(self, payload: dict[str, Any]) -> None:
        direction = payload.get("direction")
        if direction not in ("left", "right", "down", "up"):
            raise ValueError("Invalid swipe direction")
        if self.awake and not self.recovery:
            if self.screen == "preset_editor":
                if self.editor.swipe(payload):
                    self.show_preset_slots()
            elif direction == "left" and self.screen == "dashboard":
                self.screen = "presets"
            elif direction == "down" and self.screen == "dashboard" and payload.get("from_top", True):
                self.screen = "settings"
            elif direction == "up" and self.screen == "preset_slots":
                self.screen = "settings"
            elif direction == "up" and self.screen == "settings":
                if self.alert_editor.is_open():
                    self.alert_editor.back()
                else:
                    self.screen = "dashboard"
            elif direction in ("right", "up") and self.screen == "presets":
                self.screen = "dashboard"
