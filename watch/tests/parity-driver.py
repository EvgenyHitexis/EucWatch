"""The laptop side of parity.cjs: one ride on stdin, the public Application's view after every step on stdout."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "laptop"))
from eucwatch import Application, ManualClock
from eucwatch.configuration import default_configuration
from eucwatch.persistence import MemoryStore

ride = json.load(sys.stdin)
config = None
if ride["presets"]:
    config = default_configuration()
    for preset in ride["presets"]:
        config["presets"][preset["id"] - 1] = preset
clock, store, writes, previous = ManualClock(), MemoryStore(config), [], 0


def create():
    return Application(clock=clock, store=store, command_output=writes.append)


app, observed = create(), []
for operation in ride["operations"]:
    clock.advance(operation["at_s"] - previous)
    previous = operation["at_s"]
    rejected = False
    try:
        if operation.get("tick") or operation["type"] == "tick":
            app.tick()
        if operation["type"] == "raw":
            app.receive(app.session, bytes.fromhex(operation["hex"]))
        elif operation["type"] == "restart":
            app = create()
        elif operation["type"] == "action":
            payload = dict(operation["payload"])
            if "write" in payload:
                row = writes[payload.pop("write")]
                payload.update({key: row[key] for key in ("attempt", "request", "session", "index") if key in row})
            # A live link opens and drops through the transport's callbacks, not the rider's actions.
            if operation["action"] == "connect" and payload.get("mode") == "live":
                started = app.transport_callback("live_start", wheel=payload.get("wheel"))
                app.transport_callback("live_connected", session=started["session"])
            elif operation["action"] == "attempt":
                app.transport_callback("live_start", wheel=payload["wheel"])
            elif operation["action"] == "disconnect" and app.mode == "live":
                app.transport_callback("live_disconnected", session=app.session)
            else:
                app.action(operation["action"], **payload)
    except ValueError:
        if not ride["refusals"]:
            raise
        rejected = True
    observed.append({**app.view(), "rejected": rejected})
json.dump(observed, sys.stdout)
