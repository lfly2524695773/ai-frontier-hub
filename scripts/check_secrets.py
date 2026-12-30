#!/usr/bin/env python3
"""Zero-dependency deterministic secret & sensitive-file scanner.

Supports three modes:
1. --staged (default): Scans Git staged files (for .git/hooks/pre-commit).
   Exits with code 1 when any violation is found.
2. --path <dir_or_file>: Scans files on disk (e.g., web/dist before SCP deploy).
   Exits with code 1 when any violation is found.
3. --antigravity-hook: Reads Antigravity PreToolUse JSON payload from stdin.
   Blocks git commit --no-verify/-n and blocks git commit/push/deploy/scp
   when any staged or built secret violation is detected, exiting with code 0
   and emitting strict protojson {"decision": "deny", "reason": "..."}.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

SKIP_DIRS = {".git", "node_modules", ".venv", "__pycache__", ".pytest_cache", ".vite"}

BINARY_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".otf",
    ".pdf",
    ".zip",
    ".gz",
    ".tar",
    ".mp3",
    ".mp4",
    ".wav",
    ".wasm",
}

ALLOWED_ENV_NAMES = {".env.example", ".env.sample", ".env.template"}

FORBIDDEN_EXTENSIONS = {".pem", ".key", ".p12", ".pfx", ".jks"}

FORBIDDEN_NAME_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Environment file (.env*)", re.compile(r"^\.env(?:\..+)?$", re.IGNORECASE)),
    ("SSH private key file", re.compile(r"(?:^|[._-])id_(?:ed25519|rsa|dsa|ecdsa)(?:$|\.)", re.IGNORECASE)),
]

SECRET_CONTENT_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Google / Gemini API Key", re.compile(r"AIza[0-9A-Za-z\-_]{35}")),
    ("Secret API Key (sk-*)", re.compile(r"\bsk-(?:proj-|ant-|live-|test-)?[0-9A-Za-z\-_]{20,}")),
    ("GitHub Classic PAT", re.compile(r"\bghp_[0-9A-Za-z]{36}\b")),
    ("GitHub Fine-Grained PAT", re.compile(r"\bgithub_pat_[0-9A-Za-z_]{22,}\b")),
    ("Private Key Block", re.compile(r"BEGIN (?:OPENSSH|RSA|EC|DSA|PGP) PRIVATE KEY")),
    (
        "Hardcoded API Key Env Assignment",
        re.compile(
            r"""(?i)\b(?:GEMINI|GOOGLE|OPENAI|ANTHROPIC)_API_KEY\s*=\s*["']?"""
            r"""(?!\s*$|\$\{|%|\$|你的|your_|placeholder|example|<|os\.|env\.|process\.env|None\b|True\b|False\b)"""
            r"""([^\s#"']{8,})"""
        ),
    ),
]


@dataclass(frozen=True)
class Finding:
    file_path: str
    rule: str
    detail: str
    line_no: int | None = None

    def format(self) -> str:
        loc = f"{self.file_path}:{self.line_no}" if self.line_no is not None else self.file_path
        return f"  - [{self.rule}] {loc} -> {self.detail}"


def mask_snippet(text: str) -> str:
    cleaned = text.strip()
    if len(cleaned) <= 10:
        return "***"
    return f"{cleaned[:6]}...{cleaned[-4:]}"


def check_filename(rel_path: str) -> list[Finding]:
    findings: list[Finding] = []
    name = Path(rel_path).name
    lower_name = name.lower()
    suffix = Path(rel_path).suffix.lower()

    if lower_name in ALLOWED_ENV_NAMES:
        return findings

    if suffix in FORBIDDEN_EXTENSIONS:
        findings.append(
            Finding(
                file_path=rel_path,
                rule="Forbidden key/certificate extension",
                detail=f"File extension '{suffix}' is blocked from version control.",
            )
        )

    for rule_name, pattern in FORBIDDEN_NAME_PATTERNS:
        if pattern.search(name):
            findings.append(
                Finding(
                    file_path=rel_path,
                    rule=rule_name,
                    detail=f"Sensitive filename '{name}' is blocked.",
                )
            )
    return findings


def is_binary_content(rel_path: str, data: bytes) -> bool:
    if Path(rel_path).suffix.lower() in BINARY_EXTENSIONS:
        return True
    sample = data[:4096]
    return b"\x00" in sample


def scan_text(rel_path: str, text: str) -> list[Finding]:
    findings: list[Finding] = []
    for line_no, line in enumerate(text.splitlines(), start=1):
        for rule_name, pattern in SECRET_CONTENT_PATTERNS:
            match = pattern.search(line)
            if match:
                findings.append(
                    Finding(
                        file_path=rel_path,
                        rule=rule_name,
                        detail=f"Matched token '{mask_snippet(match.group(0))}'",
                        line_no=line_no,
                    )
                )
    return findings


def scan_bytes(rel_path: str, data: bytes) -> list[Finding]:
    findings = check_filename(rel_path)
    if is_binary_content(rel_path, data):
        return findings
    text = data.decode("utf-8", errors="replace")
    findings.extend(scan_text(rel_path, text))
    return findings


def run_git(args: list[str], cwd: Path) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


def scan_staged(repo_root: Path) -> list[Finding]:
    if not (repo_root / ".git").exists():
        return []

    proc = run_git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], cwd=repo_root)
    if proc.returncode != 0:
        return []

    raw_paths = [p.decode("utf-8", errors="replace") for p in proc.stdout.split(b"\x00") if p]
    findings: list[Finding] = []
    for rel_path in raw_paths:
        findings.extend(check_filename(rel_path))
        blob_proc = run_git(["show", f":{rel_path}"], cwd=repo_root)
        if blob_proc.returncode == 0:
            if not is_binary_content(rel_path, blob_proc.stdout):
                text = blob_proc.stdout.decode("utf-8", errors="replace")
                findings.extend(scan_text(rel_path, text))
    return findings


def _safe_relpath(target: Path, start: Path) -> str:
    """Compute forward-slash relative path, falling back to full path across Windows drives."""
    try:
        return os.path.relpath(target, start).replace("\\", "/")
    except ValueError:
        return str(target).replace("\\", "/")


def scan_path(target: Path, base_dir: Path | None = None) -> list[Finding]:
    findings: list[Finding] = []
    if not target.exists():
        return findings

    root_ref = base_dir or target
    if target.is_file():
        rel = _safe_relpath(target, root_ref.parent if root_ref == target else root_ref)
        try:
            data = target.read_bytes()
        except OSError:
            return findings
        return scan_bytes(rel, data)

    for dirpath, dirnames, filenames in os.walk(target):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for filename in filenames:
            full_path = Path(dirpath) / filename
            rel = _safe_relpath(full_path, root_ref)
            try:
                data = full_path.read_bytes()
            except OSError:
                continue
            findings.extend(scan_bytes(rel, data))
    return findings


def _emit_hook_decision(decision: str, reason: str | None = None) -> None:
    payload: dict[str, str] = {"decision": decision}
    if reason:
        payload["reason"] = reason
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle_antigravity_hook(repo_root: Path) -> int:
    """Process Antigravity PreToolUse hook payload on stdin.

    IMPORTANT: Per Antigravity Hooks contract, PreToolUse hooks MUST exit 0 and
    write {"decision": "deny", "reason": "..."} to stdout to enforce a hard block.
    """
    raw_stdin = sys.stdin.read().strip()
    if not raw_stdin:
        _emit_hook_decision("allow")
        return 0

    try:
        event = json.loads(raw_stdin)
    except json.JSONDecodeError:
        _emit_hook_decision("allow")
        return 0

    tool_call = event.get("toolCall") or {}
    tool_name = str(tool_call.get("name") or "").lower()
    if tool_name and tool_name != "run_command":
        _emit_hook_decision("allow")
        return 0

    args = tool_call.get("args") or {}
    cmd = str(args.get("CommandLine") or args.get("command") or "")
    if not cmd:
        _emit_hook_decision("allow")
        return 0

    # 1. Block any attempt to bypass git hooks (--no-verify or git commit -n)
    if re.search(r"\bgit\b[^\n;|&]*\b(?:commit|push)\b[^\n;|&]*--no-verify\b", cmd, re.IGNORECASE) or re.search(
        r"\bgit\b[^\n;|&]*\bcommit\b[^\n;|&]*(?:^|\s)-[a-zA-Z]*n[a-zA-Z]*(?:\s|$)", cmd, re.IGNORECASE
    ):
        _emit_hook_decision(
            "deny",
            "Security Hard Gate: Using --no-verify or -n to bypass git pre-commit secret scanning is strictly forbidden.",
        )
        return 0

    # 2. Gate git commit, git push, deploy.ps1, and scp commands
    is_git_commit_or_push = bool(re.search(r"\bgit\b[^\n;|&]*\b(?:commit|push)\b", cmd, re.IGNORECASE))
    is_deploy_or_scp = bool(re.search(r"(?:deploy\.ps1|\bscp\b)", cmd, re.IGNORECASE))

    if not (is_git_commit_or_push or is_deploy_or_scp):
        _emit_hook_decision("allow")
        return 0

    findings: list[Finding] = []
    if is_git_commit_or_push:
        findings.extend(scan_staged(repo_root))
    if is_deploy_or_scp:
        dist_dir = repo_root / "web" / "dist"
        if dist_dir.exists():
            findings.extend(scan_path(dist_dir, base_dir=repo_root))

    if findings:
        details = "\n".join(f.format() for f in findings[:15])
        extra = f"\n  ... and {len(findings) - 15} more." if len(findings) > 15 else ""
        _emit_hook_decision(
            "deny",
            f"Security Hard Gate blocked command due to detected secret(s) or sensitive file(s):\n{details}{extra}",
        )
        return 0

    _emit_hook_decision("allow")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Deterministic secret & sensitive-file scanner.")
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--staged",
        action="store_true",
        help="Scan Git staged files (default mode for pre-commit).",
    )
    group.add_argument(
        "--path",
        type=Path,
        help="Scan a specific file or directory on disk (e.g., web/dist).",
    )
    group.add_argument(
        "--antigravity-hook",
        action="store_true",
        help="Run as an Antigravity PreToolUse hook reading JSON from stdin.",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="Override repository root directory.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    ns = parser.parse_args(argv)
    repo_root = ns.repo_root.resolve()

    if ns.antigravity_hook:
        return handle_antigravity_hook(repo_root)

    if ns.path is not None:
        target = ns.path if ns.path.is_absolute() else (repo_root / ns.path)
        findings = scan_path(target.resolve(), base_dir=repo_root)
        scope_label = str(ns.path)
    else:
        findings = scan_staged(repo_root)
        scope_label = "git staged files"

    if findings:
        sys.stderr.write(
            f"\n[SECURITY GATE BLOCKED] Found {len(findings)} potential secret(s) or sensitive file(s) in {scope_label}:\n"
        )
        for finding in findings:
            sys.stderr.write(finding.format() + "\n")
        sys.stderr.write(
            "\nAction required: Remove the sensitive file/secret from staging or build output before retrying.\n"
            "Do NOT use --no-verify to bypass this gate.\n"
        )
        return 1

    print(f"[SECURITY GATE PASSED] No secrets or sensitive files detected in {scope_label}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
