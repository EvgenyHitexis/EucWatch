"""Narrow configuration stores; atomic local replacement and valid recovery."""

import json
import os
import re
import tempfile
from copy import deepcopy
from datetime import datetime
from pathlib import Path
from typing import Any, Protocol

from .configuration import default_configuration, validate_configuration

MAX_CONFIG_BYTES = 32 * 1024
# How a refused Save is reported to the rider, followed by the store's reason.
SAVE_FAILED = "Configuration save failed: "
# Words with a slash that are no path: a unit, and the system's own texts for a failed device.
SLASHED_WORDS = re.compile("km/h|Input/output|I/O")


def plain_cause(exc: Exception) -> str:
    """Why something failed, from the error's own parts and with no file path; else its kind."""
    reason = str(exc)
    if isinstance(exc, OSError) and exc.strerror is not None:
        reason = exc.strerror if isinstance(exc.strerror, str) else ""
    # Text that holds a path is left out whole: where a path with a space ends cannot be told.
    if "/" in SLASHED_WORDS.sub("", reason) or "\\" in reason:
        reason = ""
    return reason or type(exc).__name__


def _without_path(exc: OSError) -> OSError:
    """The same kind of error in plain words, without its code and file path."""
    reason = plain_cause(exc)
    if isinstance(exc, IsADirectoryError):
        reason = "A folder is where a settings file belongs"
    return type(exc)(reason)


def _verdict(error: Exception, backup_error: Exception | None) -> tuple[Exception, str]:
    """Which failure tells why the active copy was not used, and the words for it.

    backup_error is None when the backup stood in for the active copy.
    """
    missing = isinstance(error, FileNotFoundError)
    if backup_error is not None:
        # With no active copy, the backup is what cannot be read, as on the watch.
        cause = backup_error if missing else error
        return cause, f"Saved configuration cannot be loaded; review required: {cause}"
    # The watch's words for a missing active copy.
    if missing:
        return error, "Recovered previous good configuration: active copy missing"
    return error, f"Recovered last-known-good configuration: {error}"


class ConfigStore(Protocol):
    warning: str | None
    # Whether the last load found saved settings it could not read; a successful save ends it.
    damaged: bool

    def load(self) -> dict[str, Any] | None: ...
    def save(self, config: dict[str, Any]) -> None: ...


class MemoryStore:
    """An explicit in-memory persistence adapter for deterministic scenarios."""

    def __init__(self, config: dict[str, Any] | None = None):
        self.content = deepcopy(config)
        self.warning: str | None = None
        self.damaged = False

    def load(self) -> dict[str, Any] | None:
        return None if self.content is None else validate_configuration(self.content)

    def save(self, config: dict[str, Any]) -> None:
        self.content = validate_configuration(config)
        self.warning = None


class FileStore:
    def __init__(self, path: Path | None = None):
        base = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config")))
        self.path = path or base / "eucwatch" / "configuration.json"
        self.backup = self.path.with_suffix(".last-good.json")
        self.warning: str | None = None
        self.damaged = False
        self.current: dict[str, Any] | None = None

    def _read(self, path: Path) -> dict[str, Any]:
        try:
            with path.open("rb") as handle:
                data = handle.read(MAX_CONFIG_BYTES + 1)
        except OSError as exc:
            raise _without_path(exc) from exc
        if len(data) > MAX_CONFIG_BYTES:
            raise ValueError("Configuration exceeds the supported size")
        try:
            content = json.loads(data)
        except RecursionError as exc:
            raise ValueError("Configuration is nested too deeply") from exc
        except ValueError as exc:
            # The parser's own words name a column or an interpreter setting.
            raise ValueError("Configuration is not valid JSON") from exc
        return validate_configuration(content)

    def load(self) -> dict[str, Any] | None:
        self.warning = None
        self.damaged = False
        # Only a read tells a missing copy from an unreadable one: exists() is false for a
        # link to itself, and raises for a folder that cannot be entered.
        try:
            self.current = self._read(self.path)
        except (OSError, ValueError, UnicodeError) as exc:
            missing = isinstance(exc, FileNotFoundError)
            try:
                self.current = self._read(self.backup)
            except (OSError, ValueError, UnicodeError) as backup_exc:
                if missing and isinstance(backup_exc, FileNotFoundError):
                    self.current = None
                    return None
                self.damaged = True
                cause, words = _verdict(exc, backup_exc)
                raise ValueError(words) from cause
            _, self.warning = _verdict(exc, None)
            # A missing active copy leaves nothing damaged behind.
            self.damaged = not missing
        return deepcopy(self.current)

    def _replace(self, path: Path, data: bytes) -> None:
        fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            if Path(temporary).read_bytes() != data:
                raise OSError("Staged configuration readback failed")
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)

    def _sync_directory(self) -> None:
        directory = os.open(self.path.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)

    def _keep_damaged(self) -> None:
        """Copy each saved file that cannot be read, unchanged, under a new dated name."""
        for path in (self.path, self.backup):
            try:
                self._read(path)
            except FileNotFoundError:
                continue
            except (OSError, ValueError, UnicodeError):
                data = path.read_bytes()
                kept = path.with_name(
                    f"{path.stem}.damaged-{datetime.now():%Y%m%d-%H%M%S-%f}.json"
                )
                # "x" refuses to replace an earlier copy.
                with kept.open("xb") as handle:
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
                if kept.read_bytes() != data:
                    raise OSError("Damaged configuration copy readback failed")
                self._sync_directory()

    def save(self, config: dict[str, Any]) -> None:
        validated = validate_configuration(config)
        data = (
            json.dumps(validated, ensure_ascii=False, allow_nan=False, sort_keys=True)
            + "\n"
        ).encode()
        if len(data) > MAX_CONFIG_BYTES:
            raise ValueError("Configuration exceeds the supported size")
        try:
            self._write(validated, data)
        except OSError as exc:
            raise _without_path(exc) from exc
        self.current = validated
        self.warning = None
        self.damaged = False

    def _write(self, validated: dict[str, Any], data: bytes) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._keep_damaged()
        if self.current is not None:
            previous = (
                json.dumps(
                    self.current, ensure_ascii=False, allow_nan=False, sort_keys=True
                )
                + "\n"
            ).encode()
            self._replace(self.backup, previous)
        else:
            # The first persisted copy needs a validated recovery companion too.
            self._replace(self.backup, (json.dumps(default_configuration()) + "\n").encode())
        self._replace(self.path, data)
        try:
            if self._read(self.path) != validated:
                raise ValueError("Active configuration readback failed")
            self._sync_directory()
        except (OSError, ValueError, UnicodeError):
            # Even syntactically valid content may differ from the candidate.
            # Restart must recover the previous good copy after a failed Save.
            self.path.unlink(missing_ok=True)
            raise
