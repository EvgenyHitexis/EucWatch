"""The wheel session: the mode, the session number, the connection and what was last read over it."""

from .alerts import AlertScheduler
from .protocol import Assembler, Telemetry


class WheelSession:
    """One wheel session at a time; reset() starts the next one and disconnect() does so without a wheel.

    Times are the caller's elapsed seconds: the session owns no clock. The telemetry outlives its session,
    so that the last figures can still be shown dimmed; only a valid reading of this session is fresh.
    """

    def __init__(self) -> None:
        self.mode = "idle"
        self.address: str | None = None  # the last one connected, whose alerts are remembered
        self.attempted_address: str | None = None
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

    def connect(self) -> None:
        self.connected = True
        self.established_connection = True  # there has been a connection, and it stays so

    def disconnect(self) -> None:
        """Start a new session with no wheel connected; reset() alone keeps the connection, as a resume does."""
        self.reset()
        self.connected = False

    def enter(self, mode: str, alerts: AlertScheduler, now: float, *, by_connect: bool = False) -> None:
        """Enter the simulator or a replay, resetting as much of the alerts as that change asks."""
        # Connect in the mode already used is a reconnect, which keeps the alert signs.
        alerts.reset(now, clear_trace=True, keep_signs=by_connect and self.mode == mode)
        self.mode = mode

    def enter_live(self, address: str, alerts: AlertScheduler, now: float) -> None:
        """Enter a live attempt on the wheel at `address`."""
        # A live attempt in live mode leaves the alerts alone: see remember_wheel().
        if self.mode != "live":
            alerts.reset(now, clear_trace=True)
        self.mode = "live"
        self.attempted_address = address

    def resume_alerts(self, alerts: AlertScheduler, now: float) -> None:
        """The same ride goes on after an interruption, a resume or a replayed reconnection."""
        alerts.reset(now, keep_signs=True)

    def remember_wheel(self, alerts: AlertScheduler, now: float) -> None:
        """The attempted wheel has connected: another one starts the alerts afresh, as on the watch."""
        if self.address is not None and self.attempted_address != self.address:
            alerts.reset(now)
        self.address = self.attempted_address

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
