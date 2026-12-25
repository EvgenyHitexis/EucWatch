"""The Preset message: what the rider is told about choosing a riding preset. watch/app.js does the same."""

from typing import Any

from .control import (
    CONFIRMATION_TIMED_OUT,
    PRESETS_CHANGED,
    SESSION_ENDED,
    SETTINGS_CHANGED,
    SUBMISSION_TIMED_OUT,
    TELEMETRY_LOST,
)

SHOWN_FOR = 5.0  # how long a confirmed message stays
FAILURES = {
    CONFIRMATION_TIMED_OUT: "Wheel did not confirm",
    SESSION_ENDED: "Wheel link ended",
    PRESETS_CHANGED: "Presets were changed",
    SETTINGS_CHANGED: "Settings were changed",
    TELEMETRY_LOST: "Lost the wheel",
}


def failure_text(reason: str) -> str:
    """Why an attempt ended, in the rider's words. A write cut off at its limit reaches here as a TimeoutError."""
    if SUBMISSION_TIMED_OUT.lower() in reason.lower() or reason.startswith("Live command failed: TimeoutError:"):
        return "Sending timed out"
    return FAILURES.get(reason, "Could not send")


def _worded(attempt: dict[str, Any], status: str) -> dict[str, str | None]:
    """The message for an attempt's new status; a failed one says why."""
    reason = None
    if not attempt["pending"] and status != "Confirmed":
        reason = failure_text(attempt["reason"])
    return {"text": f"{attempt['name']}, {status}", "reason": reason}


class PresetMessage:
    """A confirmed message lasts 5 s while the confirmation does; a failed one, until the next press or touch."""

    def __init__(self) -> None:
        self.shown: dict[str, str | None] | None = None
        self.key: tuple[int, str] | None = None
        self.applying: str | None = None  # the pending attempt's preset name
        self.confirmed_at: float | None = None

    def follow(self, attempt: dict[str, Any] | None, confirmed: bool, now: float) -> None:
        if attempt is None:
            return
        status = "Applying" if attempt["pending"] else attempt["status"]
        self.applying = attempt["name"] if attempt["pending"] else None
        if (attempt["id"], status) != self.key:
            self.key = attempt["id"], status
            self.confirmed_at = now if status == "Confirmed" else None
            self.shown = _worded(attempt, status)
        if self.confirmed_at is not None and (not confirmed or now - self.confirmed_at >= SHOWN_FOR - 1e-9):
            self.shown = self.confirmed_at = None

    def refuse(self, text: str) -> None:
        self.shown = {"text": text, "reason": None}

    def dismiss(self) -> None:
        """A button press or touch.

        Call it after follow() has seen the attempt as it is in this tick: what stays shown is decided
        from what follow() noted there.
        """
        if self.applying is not None:
            self.shown = {"text": f"{self.applying}, Applying", "reason": None}
        elif self.confirmed_at is None:
            self.shown = None

    def view(self) -> dict[str, str | None] | None:
        return None if self.shown is None else dict(self.shown)
