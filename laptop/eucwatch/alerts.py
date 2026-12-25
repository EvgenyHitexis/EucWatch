"""Deterministic nonoverlapping tactile patterns and simulated pulse output."""

from collections.abc import Callable
from copy import deepcopy
from typing import Any

from .configuration import ALERTS, validate_alerts

PRIORITY = {"lost": 0, "pwm": 1, "speed": 2, "battery": 3}
PATTERNS = {
    "lost": (0.15,),
    "pwm": (0.15, 0.15, 0.15),
    "speed": (0.15, 0.15),
    "battery": (0.5,),
}
REPEATS = {"pwm": 2.0, "speed": 5.0}
GAP = 0.15
EPSILON = 1e-9


class AlertScheduler:
    def __init__(
        self,
        settings: dict[str, Any],
        output: Callable[[dict[str, Any]], None] | None = None,
    ):
        self.settings = validate_alerts(settings)
        self.output = output
        self.events: list[dict[str, Any]] = []
        self.queue: list[tuple[str, bool]] = []
        self.pattern: dict[str, Any] | None = None
        # Per alert, from what raises it to what ends it. A raised battery alert does not sound again.
        self.raised = {name: False for name in ALERTS}
        self.next_repeat: dict[str, float] = {}
        self.battery_rearm_since: float | None = None
        self.had_fresh = False
        self.fresh = False

    def configure(self, settings: dict[str, Any], now: float) -> None:
        proposed = validate_alerts(settings)
        for name in ALERTS:
            if proposed[name] != self.settings[name]:
                if name != "lost":  # only a reading ends it: see active_alerts()
                    self.raised[name] = False
                self.next_repeat.pop(name, None)
                self.queue = [
                    entry for entry in self.queue if entry[0] != name or entry[1]
                ]
                if (
                    self.pattern
                    and self.pattern["alert"] == name
                    and not self.pattern["test"]
                ):
                    self._cancel_pattern(now)
                if name == "battery":
                    self.battery_rearm_since = None
        self.settings = proposed

    def reset(self, now: float, *, clear_trace: bool = False, keep_signs: bool = False) -> None:
        """Drop the motor work. keep_signs, for the same ride going on: lost and battery stay active."""
        self._cancel_pattern(now)
        self.queue.clear()
        self.raised["pwm"] = self.raised["speed"] = False
        self.next_repeat.clear()
        self.battery_rearm_since = None
        if not keep_signs:
            self.raised["lost"] = self.raised["battery"] = False
            self.had_fresh = False
        self.fresh = False
        if clear_trace:
            self.events.clear()

    def _event(self, phase: str, at: float) -> None:
        assert self.pattern is not None
        row = {
            "alert": self.pattern["alert"],
            "test": self.pattern["test"],
            "phase": phase,
            "at_s": at,
            "duration_s": PATTERNS[self.pattern["alert"]][self.pattern["index"]],
        }
        self.events.append(row)
        del self.events[:-256]
        if self.output is not None:
            self.output(deepcopy(row))

    def _enqueue(self, name: str, test: bool = False) -> None:
        entry = (name, test)
        if entry not in self.queue and not (
            self.pattern
            and self.pattern["alert"] == name
            and self.pattern["test"] == test
        ):
            self.queue.append(entry)

    def _cancel_pattern(self, now: float) -> None:
        if self.pattern is not None and self.pattern["on"]:
            self._event("stop", min(now, self.pattern["deadline"]))
        self.pattern = None

    def evaluate(
        self,
        now: float,
        *,
        fresh: bool,
        pwm: float | None = None,
        speed: float | None = None,
        battery: int | None = None,
    ) -> None:
        # Cancel invalid measurements before consuming any overdue motor work.
        self.fresh = fresh
        if not fresh:
            self.queue = [
                entry for entry in self.queue if entry[0] == "lost" or entry[1]
            ]
            if (
                self.pattern
                and self.pattern["alert"] != "lost"
                and not self.pattern["test"]
            ):
                self._cancel_pattern(now)
            self.raised["pwm"] = self.raised["speed"] = False
            self.next_repeat.clear()
            self.battery_rearm_since = None
            if (
                self.had_fresh
                and not self.raised["lost"]
                and self.settings["lost"]["enabled"]
            ):
                self._enqueue("lost")
                self.raised["lost"] = True
        else:
            self.had_fresh = True
            self.raised["lost"] = False
            for name, value, hysteresis in (("pwm", pwm, 3), ("speed", speed, 2)):
                setting = self.settings[name]
                if not setting["enabled"] or value is None:
                    continue
                threshold = setting["threshold"]
                if self.raised[name] and value <= threshold - hysteresis:
                    self.raised[name] = False
                    self.next_repeat.pop(name, None)
                    self.queue = [
                        entry for entry in self.queue if entry != (name, False)
                    ]
                    if (
                        self.pattern
                        and self.pattern["alert"] == name
                        and not self.pattern["test"]
                    ):
                        self._cancel_pattern(now)
                elif not self.raised[name] and value >= threshold:
                    self.raised[name] = True
                    self._enqueue(name)
            setting = self.settings["battery"]
            if setting["enabled"] and battery is not None:
                threshold = setting["threshold"]
                if battery <= threshold and not self.raised["battery"]:
                    self.raised["battery"] = True
                    self.battery_rearm_since = None
                    self._enqueue("battery")
                elif battery >= threshold + 3:
                    if self.battery_rearm_since is None:
                        self.battery_rearm_since = now
                    if now - self.battery_rearm_since >= 5 - EPSILON:
                        self.raised["battery"] = False
                else:
                    self.battery_rearm_since = None
        self.tick(now)

    def test(self, name: str, now: float) -> None:
        if name not in PATTERNS:
            raise ValueError("Unknown alert pattern")
        self._enqueue(name, True)
        self.tick(now)

    def _start_next(self, now: float) -> None:
        if self.pattern is not None or not self.queue:
            return
        self.queue.sort(key=lambda entry: PRIORITY[entry[0]])
        name, test = self.queue.pop(0)
        self.pattern = {
            "alert": name,
            "test": test,
            "index": 0,
            "on": True,
            "started_s": now,
            "deadline": now + PATTERNS[name][0],
        }
        if not test and name in REPEATS:
            self.next_repeat[name] = now + REPEATS[name]
        self._event("start", now)

    def tick(self, now: float, *, inclusive: bool = True) -> None:
        # Timed pattern phases are replayable output events. Actual resume calls
        # reset rather than replaying expired pulses.
        def due(deadline: float) -> bool:
            return now + EPSILON >= deadline if inclusive else now - EPSILON > deadline

        while self.pattern is not None and due(self.pattern["deadline"]):
            deadline = self.pattern["deadline"]
            if self.pattern["on"]:
                self._event("stop", deadline)
                self.pattern["on"] = False
                if self.pattern["index"] + 1 == len(PATTERNS[self.pattern["alert"]]):
                    self.pattern = None
                    self._start_next(deadline)
                else:
                    self.pattern["deadline"] = deadline + GAP
            else:
                self.pattern["index"] += 1
                self.pattern["on"] = True
                self.pattern["started_s"] = deadline
                self.pattern["deadline"] = (
                    deadline + PATTERNS[self.pattern["alert"]][self.pattern["index"]]
                )
                self._event("start", deadline)
        if self.fresh:
            for name, deadline in list(self.next_repeat.items()):
                if self.raised[name] and due(deadline):
                    self._enqueue(name)
        # A freshness boundary processes earlier edges only; stale evaluation
        # cancels measurement work before anything can start at the boundary.
        if inclusive:
            self._start_next(now)

    def active_alerts(self) -> list[str]:
        """The alerts active now, each from the reading that raises it until something ends it.

        pwm and speed end on a lower reading, stale telemetry, a change of their settings or any reset.
        lost ends on a fresh reading; battery on a reading that has stayed higher for 5 s or a change of
        its settings; both also on a reset without keep_signs, as for another wheel or mode. A disabled
        alert is not told.
        """
        return [name for name in PRIORITY if self.raised[name] and self.settings[name]["enabled"]]

    def view(self) -> dict[str, Any]:
        current = None
        if self.pattern and self.pattern["on"]:
            current = {
                "alert": self.pattern["alert"],
                "test": self.pattern["test"],
                "started_s": self.pattern["started_s"],
                "duration_s": PATTERNS[self.pattern["alert"]][self.pattern["index"]],
            }
        return {
            "simulated": True,
            "current": current,
            "events": deepcopy(self.events),
            "queued": [name for name, _test in self.queue],
        }
