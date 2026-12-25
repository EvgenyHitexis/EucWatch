"""Versioned configuration backup review, without wheel/session state.

Schema 1 is explicitly migrated to independent remembered dip and inclusion.
"""

import json
from copy import deepcopy
from typing import Any

from .configuration import VERSION, validate_configuration
from .persistence import MAX_CONFIG_BYTES


def export(config: dict[str, Any]) -> dict[str, Any]:
    return validate_configuration(config)


class _Duplicate(ValueError):
    """The one refusal of the parse that is in our own words."""


def _object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise _Duplicate(f"Duplicate configuration field: {key}")
        result[key] = value
    return result


def migrate(content: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """Known-schema normalization preserves every field's existing meaning."""
    if (
        not isinstance(content, dict)
        or type(content.get("version")) is not int
        or content["version"] not in (1, VERSION)
    ):
        raise ValueError("Unsupported configuration version; owner review required")
    return validate_configuration(content), {
        "from": content["version"],
        "to": VERSION,
        "changes": ([] if content["version"] == VERSION else [
            "Initialize unconfigured slots from editable defaults",
            "Retain saved dip separately from inclusion; fill absent remembered dip by slot",
        ]),
    }


def prepare(content: Any, base_revision: int) -> dict[str, Any]:
    if not isinstance(content, str):
        raise TypeError("Configuration import must contain JSON text")
    try:
        encoded = content.encode("utf-8")
    except UnicodeError as exc:
        raise ValueError("Configuration import must contain valid UTF-8") from exc
    if len(encoded) > MAX_CONFIG_BYTES:
        raise ValueError("Configuration exceeds the supported size (32 KiB)")
    try:
        parsed = json.loads(content, object_pairs_hook=_object)
    except _Duplicate as exc:
        raise ValueError(f"Invalid configuration JSON: {exc}") from exc
    except RecursionError as exc:
        raise ValueError("Configuration is nested too deeply") from exc
    except ValueError as exc:
        # The parser's own words name a column or an interpreter setting.
        raise ValueError("Configuration is not valid JSON") from exc
    normalized, migration = migrate(parsed)
    return {
        "content": normalized,
        "base_revision": base_revision,
        "migration": migration,
    }


def replacement(preview: dict[str, Any], current_revision: int) -> dict[str, Any]:
    if preview["base_revision"] != current_revision:
        raise ValueError(
            "Saved configuration changed after preview; review the import again"
        )
    proposed = deepcopy(preview["content"])
    proposed["revision"] = current_revision + 1
    return validate_configuration(proposed)
