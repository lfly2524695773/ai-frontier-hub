#!/usr/bin/env python3
"""Zero-dependency deterministic secret & sensitive-file scanner.

Supports four modes:
1. --staged (default): Scans Git staged files (for .git/hooks/pre-commit).
   Exits with code 1 when any violation is found.
2. --unpushed: Scans unpushed Git commits (@{u}..HEAD or HEAD --not --remotes).
   Exits with code 1 when any violation is found.
3. --path <dir_or_file>: Scans files on disk (e.g., web/dist before SCP deploy).
   Exits with code 1 when any violation is found.
4. --antigravity-hook: Reads Antigravity PreToolUse JSON payload from stdin.
   Blocks git commit/push --no-verify/-n and blocks git commit (including -a/--all
   and explicit paths), git push (unpushed commits), deploy.ps1, and scp when any
   secret violation is detected, exiting with code 0 and emitting strict protojson
   {"decision": "deny", "reason": "..."}.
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


def _dedup_findings(findings: list[Finding]) -> list[Finding]:
    return list(dict.fromkeys(findings))


def _scan_repo_relative_file(repo_root: Path, rel_path: str) -> list[Finding]:
    normalized = rel_path.replace("\\", "/")
    findings = check_filename(normalized)
    full_path = repo_root / normalized
    if not full_path.is_file():
        return findings
    try:
        data = full_path.read_bytes()
    except OSError:
        return findings
    if not is_binary_content(normalized, data):
        text = data.decode("utf-8", errors="replace")
        findings.extend(scan_text(normalized, text))
    return findings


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
    return _dedup_findings(findings)


def scan_unstaged_tracked(repo_root: Path, pathspecs: list[str] | None = None) -> list[Finding]:
    """Scan modified tracked files in the working tree (matches git commit -a / <path>)."""
    if not (repo_root / ".git").exists():
        return []

    args = ["diff", "--name-only", "--diff-filter=ACMR", "-z"]
    if pathspecs:
        args.extend(["--", *pathspecs])

    proc = run_git(args, cwd=repo_root)
    if proc.returncode != 0:
        return []

    raw_paths = [p.decode("utf-8", errors="replace") for p in proc.stdout.split(b"\x00") if p]
    findings: list[Finding] = []
    for rel_path in raw_paths:
        findings.extend(_scan_repo_relative_file(repo_root, rel_path))
    return _dedup_findings(findings)


def scan_untracked_non_ignored(repo_root: Path) -> list[Finding]:
    """Scan untracked files that are NOT gitignored (matches chained git add . && git commit)."""
    if not (repo_root / ".git").exists():
        return []

    proc = run_git(["ls-files", "--others", "--exclude-standard", "-z"], cwd=repo_root)
    if proc.returncode != 0:
        return []

    raw_paths = [p.decode("utf-8", errors="replace") for p in proc.stdout.split(b"\x00") if p]
    findings: list[Finding] = []
    for rel_path in raw_paths:
        findings.extend(_scan_repo_relative_file(repo_root, rel_path))
    return _dedup_findings(findings)


def scan_explicit_file_args(repo_root: Path, paths: list[str]) -> list[Finding]:
    """Scan explicit file path arguments passed to git commit/add (without recursing gitignored dirs)."""
    findings: list[Finding] = []
    if not paths:
        return findings

    findings.extend(scan_unstaged_tracked(repo_root, pathspecs=paths))

    for raw in paths:
        candidate = Path(raw)
        full_path = candidate if candidate.is_absolute() else (repo_root / candidate)
        if full_path.is_file():
            findings.extend(scan_path(full_path, base_dir=repo_root))
    return _dedup_findings(findings)


def scan_unpushed_commits(repo_root: Path, max_commits: int = 100) -> list[Finding]:
    """Scan all commits pending push (@{u}..HEAD, falling back to HEAD --not --remotes)."""
    if not (repo_root / ".git").exists():
        return []

    rev_proc = run_git(["rev-list", f"--max-count={max_commits}", "@{u}..HEAD"], cwd=repo_root)
    if rev_proc.returncode != 0:
        rev_proc = run_git(["rev-list", f"--max-count={max_commits}", "HEAD", "--not", "--remotes"], cwd=repo_root)
        if rev_proc.returncode != 0:
            return []

    commits = [
        line.strip()
        for line in rev_proc.stdout.decode("utf-8", errors="replace").splitlines()
        if line.strip()
    ]
    if not commits:
        return []

    findings: list[Finding] = []
    for sha in commits:
        short_sha = sha[:7]
        tree_proc = run_git(
            ["diff-tree", "--root", "--no-commit-id", "--name-only", "-r", "--diff-filter=ACMR", "-z", sha],
            cwd=repo_root,
        )
        if tree_proc.returncode != 0:
            continue

        raw_paths = [p.decode("utf-8", errors="replace") for p in tree_proc.stdout.split(b"\x00") if p]
        for rel_path in raw_paths:
            tagged_path = f"{rel_path}@{short_sha}"
            for f in check_filename(rel_path):
                findings.append(
                    Finding(file_path=tagged_path, rule=f.rule, detail=f.detail, line_no=f.line_no)
                )
            blob_proc = run_git(["show", f"{sha}:{rel_path}"], cwd=repo_root)
            if blob_proc.returncode == 0 and not is_binary_content(rel_path, blob_proc.stdout):
                text = blob_proc.stdout.decode("utf-8", errors="replace")
                for f in scan_text(rel_path, text):
                    findings.append(
                        Finding(file_path=tagged_path, rule=f.rule, detail=f.detail, line_no=f.line_no)
                    )
    return _dedup_findings(findings)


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


_GIT_GLOBAL_VALUE_FLAGS = {
    "-C",
    "-c",
    "--git-dir",
    "--work-tree",
    "--namespace",
    "--config-env",
    "--exec-path",
}

_GIT_COMMIT_LONG_VALUE_FLAGS = {
    "--message",
    "--file",
    "--reuse-message",
    "--reedit-message",
    "--fixup",
    "--squash",
    "--template",
    "--author",
    "--date",
    "--cleanup",
    "--trailer",
    "--untracked-files",
    "--pathspec-from-file",
}

_GIT_COMMIT_SHORT_VALUE_FLAGS = {"m", "F", "C", "c", "t", "u"}

_GIT_ADD_LONG_VALUE_FLAGS = {"--pathspec-from-file", "--chmod"}


def _split_shell_segments(cmd: str) -> list[list[str]]:
    """Split a shell command line into segments and tokens without mangling Windows backslashes."""
    segments: list[list[str]] = []
    cur_tokens: list[str] = []
    cur_buf: list[str] = []
    quote: str | None = None
    has_token = False

    def flush_token() -> None:
        nonlocal has_token
        if has_token or cur_buf:
            cur_tokens.append("".join(cur_buf))
            cur_buf.clear()
            has_token = False

    def flush_segment() -> None:
        flush_token()
        if cur_tokens:
            segments.append(list(cur_tokens))
            cur_tokens.clear()

    i = 0
    n = len(cmd)
    while i < n:
        ch = cmd[i]
        if quote is not None:
            if quote == '"' and ch == "\\" and i + 1 < n and cmd[i + 1] in {'"', "\\"}:
                cur_buf.append(cmd[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = None
            else:
                cur_buf.append(ch)
            i += 1
            continue

        if ch in {"'", '"'}:
            quote = ch
            has_token = True
            i += 1
            continue

        if ch in {";", "\n", "\r"}:
            flush_segment()
            i += 1
            continue

        if ch in {"&", "|"}:
            if i + 1 < n and cmd[i + 1] == ch:
                flush_segment()
                i += 2
                continue
            if ch == "|":
                flush_segment()
                i += 1
                continue

        if ch.isspace():
            flush_token()
            i += 1
            continue

        cur_buf.append(ch)
        has_token = True
        i += 1

    flush_segment()
    return segments


def _extract_git_subcommand(tokens: list[str]) -> tuple[str | None, list[str]]:
    """Return (subcommand, rest_tokens) for a shell segment invoking git, or (None, [])."""
    git_idx = -1
    for idx, tok in enumerate(tokens):
        base = Path(tok).name.lower()
        if base in {"git", "git.exe"}:
            git_idx = idx
            break
    if git_idx < 0:
        return None, []

    i = git_idx + 1
    while i < len(tokens):
        tok = tokens[i]
        if tok in _GIT_GLOBAL_VALUE_FLAGS:
            i += 2
            continue
        if tok.startswith("-"):
            i += 1
            continue
        return tok.lower(), tokens[i + 1 :]
    return None, []


def _parse_git_commit_args(rest: list[str]) -> tuple[bool, bool, list[str]]:
    """Parse git commit args -> (has_no_verify, has_all, explicit_paths)."""
    has_no_verify = False
    has_all = False
    explicit_paths: list[str] = []
    after_double_dash = False

    i = 0
    while i < len(rest):
        tok = rest[i]
        if after_double_dash:
            explicit_paths.append(tok)
            i += 1
            continue

        if tok == "--":
            after_double_dash = True
            i += 1
            continue

        if tok == "--no-verify":
            has_no_verify = True
            i += 1
            continue

        if tok == "--all":
            has_all = True
            i += 1
            continue

        if tok.startswith("--"):
            if tok in _GIT_COMMIT_LONG_VALUE_FLAGS:
                i += 2
            else:
                i += 1
            continue

        if tok.startswith("-") and len(tok) > 1:
            cluster = tok[1:]
            consumed_next = False
            for idx, ch in enumerate(cluster):
                if ch == "n":
                    has_no_verify = True
                elif ch == "a":
                    has_all = True
                elif ch in _GIT_COMMIT_SHORT_VALUE_FLAGS:
                    if idx == len(cluster) - 1:
                        consumed_next = True
                    break
            i += 2 if consumed_next else 1
            continue

        explicit_paths.append(tok)
        i += 1

    return has_no_verify, has_all, explicit_paths


def _parse_git_push_no_verify(rest: list[str]) -> bool:
    for tok in rest:
        if tok == "--":
            break
        if tok == "--no-verify":
            return True
    return False


def _parse_git_add_paths(rest: list[str]) -> list[str]:
    paths: list[str] = []
    after_double_dash = False
    i = 0
    while i < len(rest):
        tok = rest[i]
        if after_double_dash:
            paths.append(tok)
            i += 1
            continue
        if tok == "--":
            after_double_dash = True
            i += 1
            continue
        if tok.startswith("--"):
            i += 2 if tok in _GIT_ADD_LONG_VALUE_FLAGS else 1
            continue
        if tok.startswith("-") and len(tok) > 1:
            i += 1
            continue
        paths.append(tok)
        i += 1
    return paths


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

    segments = _split_shell_segments(cmd)

    has_git_commit = False
    has_commit_all = False
    has_git_push = False
    has_git_add = False
    commit_explicit_paths: list[str] = []
    add_explicit_paths: list[str] = []

    for seg in segments:
        subcmd, rest = _extract_git_subcommand(seg)
        if subcmd == "commit":
            has_git_commit = True
            no_verify, commit_all, paths = _parse_git_commit_args(rest)
            if no_verify:
                _emit_hook_decision(
                    "deny",
                    "Security Hard Gate: Using --no-verify or -n to bypass git pre-commit secret scanning is strictly forbidden.",
                )
                return 0
            if commit_all:
                has_commit_all = True
            commit_explicit_paths.extend(paths)
        elif subcmd == "push":
            has_git_push = True
            if _parse_git_push_no_verify(rest):
                _emit_hook_decision(
                    "deny",
                    "Security Hard Gate: Using --no-verify to bypass git push secret scanning is strictly forbidden.",
                )
                return 0
        elif subcmd == "add":
            has_git_add = True
            add_explicit_paths.extend(_parse_git_add_paths(rest))

    # 2. Gate git commit, git push, deploy.ps1, and scp commands
    is_deploy_or_scp = bool(re.search(r"(?:deploy\.ps1|\bscp\b)", cmd, re.IGNORECASE))

    if not (has_git_commit or has_git_push or is_deploy_or_scp):
        _emit_hook_decision("allow")
        return 0

    findings: list[Finding] = []
    if has_git_commit:
        findings.extend(scan_staged(repo_root))
        if has_commit_all:
            findings.extend(scan_unstaged_tracked(repo_root))
        if commit_explicit_paths:
            findings.extend(scan_explicit_file_args(repo_root, commit_explicit_paths))
        if has_git_add:
            findings.extend(scan_unstaged_tracked(repo_root))
            findings.extend(scan_untracked_non_ignored(repo_root))
            if add_explicit_paths:
                findings.extend(scan_explicit_file_args(repo_root, add_explicit_paths))
    if has_git_push:
        findings.extend(scan_unpushed_commits(repo_root))
    if is_deploy_or_scp:
        dist_dir = repo_root / "web" / "dist"
        if dist_dir.exists():
            findings.extend(scan_path(dist_dir, base_dir=repo_root))

    findings = _dedup_findings(findings)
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
        "--unpushed",
        action="store_true",
        help="Scan unpushed Git commits (@{u}..HEAD or HEAD --not --remotes).",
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
    elif ns.unpushed:
        findings = scan_unpushed_commits(repo_root)
        scope_label = "unpushed git commits"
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
