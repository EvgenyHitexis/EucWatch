"""The wheel session: the mode, the session number, the connection and what was last read over it."""

from .protocol import Assembler, Telemetry


class WheelSession:
    """One wheel session at a time; reset() starts the next one.

    Times are the caller's elapsed seconds: the session owns no clock. The telemetry outlives its session,
    so that the last figures can still be shown dimmed; only a valid reading of this session is fresh.
    """

    def __init__(self) -> None:
        self.mode = "idle"
        self.number = 0
        self.connected = False
        self.established_connection = False
        self.parser = Assembler()
        self.telemetry: Telemetry | None = None
        self.last_valid: float | None = None
        self.valid_frames = 0

    def reset(self) -> None:
        """Start a new session: nothing sent or read in an earlier one counts any more."""
        self.number += 1
        self.last_valid = None
        self.restart_parser()

    def restart_parser(self) -> None:
        """Drop a partly received frame, and the count of rejected ones with it."""
        self.parser = Assembler()

    def read(self, telemetry: Telemetry, now: float) -> None:
        self.telemetry = telemetry
        self.last_valid = now
        self.valid_frames += 1

    def fresh(self, now: float) -> bool:
        return (
            self.connected
            and self.last_valid is not None
            and now - self.last_valid < 1.0
        )
