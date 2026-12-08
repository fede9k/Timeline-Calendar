#!/usr/bin/env python3
"""Antigravity Stop-hook quality gate for projects bootstrapped with dev.py.

Contract reference: Antigravity Lifecycle Hooks (Stop event).
Reads JSON metadata from stdin and outputs JSON {"decision": "allow"|"continue", ...} on stdout.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

MAX_REASON_CHARS = 2400
GIT_TIMEOUT_SEC = 5
CHECK_TIMEOUT_SEC = 35


def emit(decision: str, reason: str | None = None) -> int:
    out: dict[str, Any] = {"decision": decision}
    if reason:
        out["reason"] = reason
    sys.stdout.write(json.dumps(out, ensure_ascii=True) + "\n")
    sys.stdout.flush()
    return 0


def resolve_repo_root(payload: dict[str, Any]) -> Path | None:
    # Standard layout: <repo>/.agents/hooks/stop_quality_gate.py
    script_path = Path(__file__).resolve()
    if len(script_path.parents) >= 3:
        candidate = script_path.parents[2]
        if (candidate / "dev.py").is_file():
            return candidate

    cwd_str = payload.get("cwd")
    if isinstance(cwd_str, str) and cwd_str.strip():
        cwd_path = Path(cwd_str).resolve()
        for folder in (cwd_path, *cwd_path.parents):
            if (folder / "dev.py").is_file():
                return folder
    return None


def has_uncommitted_changes(repo_root: Path) -> bool:
    if not (repo_root / ".git").exists():
        return True
    try:
        proc = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=normal"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=GIT_TIMEOUT_SEC,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False

    if proc.returncode != 0:
        return False
    return bool(proc.stdout.strip())


def run_quality_check(repo_root: Path) -> tuple[bool, str]:
    try:
        proc = subprocess.run(
            [sys.executable, str(repo_root / "dev.py"), "check"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=CHECK_TIMEOUT_SEC,
            check=False,
        )
    except subprocess.TimeoutExpired:
        # Fail-open on heavy builds exceeding hook timeout to avoid blocking IDE loop
        return True, ""
    except OSError as exc:
        return True, str(exc)

    if proc.returncode == 0:
        return True, ""

    combined = "\n".join(
        part.strip() for part in (proc.stdout, proc.stderr) if part and part.strip()
    )
    if len(combined) > MAX_REASON_CHARS:
        combined = "...[truncated]\n" + combined[-MAX_REASON_CHARS:]
    return False, combined


def main() -> int:
    try:
        raw_stdin = sys.stdin.read()
        payload: dict[str, Any] = json.loads(raw_stdin) if raw_stdin.strip() else {}
    except json.JSONDecodeError:
        return emit("allow")

    # 1. Never block user cancellations, errors, token limits, or active background tasks
    if payload.get("terminationReason") != "NO_TOOL_CALL":
        return emit("allow")
    if payload.get("fullyIdle") is False:
        return emit("allow")

    # 2. Prevent infinite continuation loops (allow stop after 1 forced retry in a turn)
    if payload.get("continuationActive") is True:
        return emit("allow")

    # 3. Locate repository root and dev.py entrypoint
    repo_root = resolve_repo_root(payload)
    if repo_root is None:
        return emit("allow")

    # 4. Fast-path (<50ms): skip checks when working tree is clean (read-only Q&A turns)
    if not has_uncommitted_changes(repo_root):
        return emit("allow")

    # 5. Execute deterministic project quality gate
    passed, details = run_quality_check(repo_root)
    if passed:
        return emit("allow")

    reason = (
        "Quality gate failed (`python dev.py check` returned non-zero). "
        "Fix all lint, test, and build errors before finishing the turn:\n\n"
        f"{details}"
    )
    return emit("continue", reason)


if __name__ == "__main__":
    raise SystemExit(main())
