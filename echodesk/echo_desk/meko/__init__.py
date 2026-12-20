"""Meko adapters: LocalMeko (offline, SQLite) and CloudMekoClient (Meko Cloud MCP)."""

from __future__ import annotations

import os

from .base import (
    ContextResult,
    Hit,
    MekoClient,
    MekoError,
    MekoQuotaError,
    MekoToolError,
    normalize_context,
    normalize_record,
    normalize_results,
)
from .local import LocalMeko, band_for, relevance

__all__ = [
    "MekoClient",
    "MekoError",
    "MekoQuotaError",
    "MekoToolError",
    "LocalMeko",
    "CloudMekoClient",
    "ContextResult",
    "Hit",
    "normalize_context",
    "normalize_record",
    "normalize_results",
    "band_for",
    "relevance",
    "get_meko_client",
    "default_db_path",
]


def default_db_path() -> str:
    return os.environ.get("ECHODESK_DB", os.path.join(os.path.expanduser("~"), ".echodesk", "echodesk.sqlite3"))


def get_meko_client(
    mode: str | None = None,
    db_path: str | None = None,
    api_key: str | None = None,
    mcp_url: str | None = None,
):
    """Build the configured Meko client.

    ``ECHODESK_MEKO_MODE=cloud`` (or a MEKO_API_KEY + mode cloud) selects Meko Cloud;
    otherwise the local SQLite engine is used. Cloud is never selected implicitly by
    an API key alone — the mode must be requested, so tests and demos stay offline.
    """
    mode = (mode or os.environ.get("ECHODESK_MEKO_MODE", "local")).strip().lower()
    if mode == "cloud":
        from .cloud import CloudMekoClient, DEFAULT_MCP_URL

        key = api_key or os.environ.get("MEKO_API_KEY", "")
        return CloudMekoClient(api_key=key, mcp_url=mcp_url or os.environ.get("MEKO_MCP_URL", DEFAULT_MCP_URL))
    path = db_path or default_db_path()
    if path != ":memory:":
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    return LocalMeko(db_path=path)
