#!/usr/bin/env python3
"""Install the local Git pre-commit secret-scanning hook."""

from __future__ import annotations

import stat
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

PRE_COMMIT_HOOK = """#!/bin/sh
# Deterministic pre-commit security gate (ai-frontier-hub)
set -e

REPO_ROOT="$(git rev-parse --show-toplevel)"
if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
    PYTHON_BIN="python"
else
    echo "[SECURITY GATE ERROR] Neither python3 nor python found in PATH." >&2
    exit 1
fi

"$PYTHON_BIN" "$REPO_ROOT/scripts/check_secrets.py" --staged
"""


def main() -> int:
    git_dir = REPO_ROOT / ".git"
    if not git_dir.is_dir():
        sys.stderr.write(f"Error: {git_dir} not found. Run 'git init' first.\n")
        return 1

    hooks_dir = git_dir / "hooks"
    hooks_dir.mkdir(parents=True, exist_ok=True)
    hook_path = hooks_dir / "pre-commit"
    hook_path.write_text(PRE_COMMIT_HOOK, encoding="utf-8", newline="\n")

    current_mode = hook_path.stat().st_mode
    hook_path.chmod(current_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    print(f"Installed Git pre-commit hook at: {hook_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
