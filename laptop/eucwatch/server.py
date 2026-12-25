"""Loopback-only application host; the browser never owns behavior time."""

import argparse
import asyncio
import logging
import secrets
from contextlib import suppress
from pathlib import Path

from aiohttp import web

from eucwatch import Application
from eucwatch.clock import SystemClock
from eucwatch.lease import Conflict, ControllerExpired, ControllerLease, Refused
from eucwatch.live import EXPECTED, LiveSession
from eucwatch.live_control import LiveControl
from eucwatch.persistence import FileStore, plain_cause
from eucwatch.recording import Recorder
from eucwatch.scenarios import FileScenarioStore, ScenarioLibrary

ROOT = Path(__file__).resolve().parents[2]
log = logging.getLogger(__name__)
REQUEST_BYTES = 16 * 1024 * 1024 + 4096  # a recording's own limit and the fields around it
def cause(exc: Exception) -> str:
    """A failure as the page tells it: the error's type and plain cause, or that it was unexpected."""
    name = type(exc).__name__
    # A bare RuntimeError carries a sentence; another unforeseen error carries a programmer's words.
    if type(exc) is not RuntimeError and not isinstance(exc, EXPECTED):
        return f"{name}: unexpected error"
    reason = plain_cause(exc)
    return name if reason == name else f"{name}: {reason}"


def create_app(
    application=None,
    recorder=None,
    store=None,
    live=None,
    *,
    controller_timeout=10.0,
    result_limit=2048,
    scenario_store=None,
    clock=None,
):
    behavior = application or Application(
        store=store, event_sink=None if recorder is None else recorder.record
    )
    live = live or LiveSession(behavior)
    control = LiveControl(live, behavior)
    behavior.live_command_output = control.submit
    behavior.live_link = live.link_state
    credential = secrets.token_urlsafe(32)
    background_error = None  # what the page is told of the app's own failed work
    lease = ControllerLease(
        behavior,
        live,
        ScenarioLibrary(scenario_store),
        clock or SystemClock(),
        recorder=recorder,
        background_error=lambda: background_error,
        timeout=controller_timeout,
        result_limit=result_limit,
    )

    first = None
    logged = set()

    def failed(exc):
        """Tell the first failure of the app's own work and the latest different one; log each once."""
        nonlocal first, background_error
        told = cause(exc)
        first = first or told
        if told != first:
            background_error = f"{first}; latest: {told}"
        elif background_error is None:
            background_error = first
        # A turn that keeps failing comes many times a second.
        if (kind := (type(exc), str(exc))) not in logged:
            logged.add(kind)
            log.error("Background work failed", exc_info=exc)

    behavior.turn_failed = failed

    def local(request):
        expected = f"{request.scheme}://{request.host}"
        origin = request.headers.get("Origin")
        if origin and origin != expected:
            raise web.HTTPForbidden(text="Untrusted origin")
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            raise web.HTTPForbidden(text="Cross-site access is unavailable")
        # DNS rebinding protection: host must name the loopback binding.
        if request.url.host not in ("127.0.0.1", "localhost", "::1"):
            raise web.HTTPForbidden(text="Loopback host required")

    async def state(request):
        local(request)
        try:
            lease.observe(request.query.get("controller"))
        except ControllerExpired as exc:
            raise web.HTTPForbidden(text=str(exc)) from None
        return web.json_response(lease.snapshot())

    async def session(request):
        local(request)
        controller = lease.acquire(
            request.query.get("controller"), request.query.get("document")
        )
        return web.json_response(
            {"credential": credential, "controller": controller},
            headers={"Cache-Control": "no-store"},
        )

    async def action(request):
        local(request)
        if request.headers.get("Origin") != f"{request.scheme}://{request.host}":
            raise web.HTTPForbidden(text="Same-origin control required")
        if not secrets.compare_digest(
            request.headers.get("X-EucWatch-Key", ""), credential
        ):
            raise web.HTTPForbidden(text="Launch credential required")
        # Only a chosen file makes a request this large; aiohttp's own refusal is plain text.
        too_large = web.json_response(
            {"error": "The file exceeds the size limit"}, status=413
        )
        try:
            body = await request.read()
            payload = await request.json()
        except web.HTTPRequestEntityTooLarge:
            return too_large
        except (ValueError, LookupError, RecursionError):
            payload = None
        # A recording is sent as escaped text, up to six times its own bytes; nothing else gets that room.
        replaying = isinstance(payload, dict) and payload.get("action") == "replay_start"
        if len(body) > REQUEST_BYTES and not replaying:
            return too_large
        if not isinstance(payload, dict):
            return web.json_response(
                {"error": "The request body must be a JSON object"}, status=400
            )
        try:
            return web.json_response(await lease.act(payload))
        except ControllerExpired as exc:
            raise web.HTTPForbidden(text=str(exc)) from None
        except Conflict as exc:
            return web.json_response({"error": str(exc)}, status=409)
        except Refused as exc:
            return web.json_response({"error": str(exc), "refused_by": "application"}, status=400)
        except (KeyError, TypeError, ValueError) as exc:
            return web.json_response({"error": str(exc)}, status=400)
        except OSError as exc:
            return web.json_response({"error": plain_cause(exc)}, status=400)

    async def index(request):
        local(request)
        path = ROOT / "frontend/dist/index.html"
        if not path.is_file():
            return web.Response(
                text="Build frontend assets with ./scripts/setup.sh", status=503
            )
        return web.FileResponse(path, headers={"Cache-Control": "no-store"})

    async def recording(request):
        local(request)
        if not secrets.compare_digest(
            request.headers.get("X-EucWatch-Key", ""), credential
        ):
            raise web.HTTPForbidden(text="Launch credential required")
        if recorder is None:
            raise web.HTTPNotFound(text="Recording is not enabled")
        await recorder.drain()
        if recorder.status()["error"]:
            raise web.HTTPServiceUnavailable(text=recorder.status()["error"])
        if not recorder.path.is_file():
            raise web.HTTPNotFound(text="No captured events yet")
        return web.FileResponse(
            recorder.path,
            headers={
                "Content-Disposition": 'attachment; filename="wheel-recording.jsonl"'
            },
        )

    async def repeat(turn, pause):
        """Background work: a turn that fails is told until the app closes, and the next one still runs."""
        while True:
            try:
                await turn()
            except Exception as exc:
                failed(exc)
            await asyncio.sleep(pause)

    async def stop(task):
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

    async def clean_up(step):
        """One step of closing; its failure does not keep the later steps from running."""
        try:
            await step
        except Exception:
            log.exception("Clean-up step failed")

    async def lifetime(app):
        async def run():
            # One that keeps failing must not keep the ones after it from running.
            for tick in (lease.tick, behavior.tick, live.tick, control.tick):
                try:
                    tick()
                except Exception as exc:
                    failed(exc)

        task = asyncio.create_task(repeat(run, 0.02))
        writer = (
            None if recorder is None else asyncio.create_task(repeat(recorder.drain, 0.05))
        )
        yield
        await clean_up(stop(task))
        await clean_up(control.close())
        behavior.live_command_output = None
        await clean_up(live.close())
        if writer is not None:
            await clean_up(stop(writer))
        if recorder is not None:
            await clean_up(recorder.close())

    app = web.Application(client_max_size=6 * REQUEST_BYTES)
    app.cleanup_ctx.append(lifetime)
    app.add_routes(
        [
            web.get("/api/state", state),
            web.get("/api/session", session),
            web.post("/api/action", action),
            web.get("/api/recording", recording),
            web.get("/", index),
        ]
    )
    assets = ROOT / "frontend/dist/assets"
    if assets.is_dir():
        app.router.add_static("/assets/", assets)
    return app


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    web.run_app(
        create_app(
            recorder=Recorder(), store=FileStore(), scenario_store=FileScenarioStore()
        ),
        host="127.0.0.1",
        port=args.port,
        print=None,
        handle_signals=True,
    )


if __name__ == "__main__":
    main()
