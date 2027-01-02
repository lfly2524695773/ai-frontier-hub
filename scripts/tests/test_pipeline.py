"""Unit tests for the AI Frontier Hub pipeline and deterministic security gate."""

from __future__ import annotations

import asyncio
import io
import json
import subprocess
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

import check_secrets
from fetch_and_build import (
    build_github_api_headers,
    build_github_search_query,
    canonicalize_url,
    compute_dedup_key,
    deduplicate_candidates,
    fetch_github_search,
    make_item_id,
    prune_and_sort_items,
    refine_candidate_with_gemini,
    select_candidates,
    write_dataset_atomic,
)
from models import FeedDataset, FeedItem, RawCandidate, SourceConfig


def _make_item(
    item_id: str,
    url: str,
    published_at: str,
    fetched_at: str | None = None,
) -> FeedItem:
    return FeedItem(
        id=item_id,
        title_zh="测试中文标题",
        title_orig="Test Original Title",
        url=url,
        source="HuggingFace Daily Papers",
        category="paper",
        published_at=published_at,
        fetched_at=fetched_at,
        tldr=["要点一", "要点二", "要点三"],
        why_it_matters="值得学习的核心原因。",
        tags=["Transformer", "Inference"],
    )


def test_canonicalize_and_arxiv_dedup_key() -> None:
    u1 = "https://arxiv.org/abs/2612.12345v2?utm_source=rss&ref=top"
    u2 = "https://huggingface.co/papers/2612.12345"
    assert compute_dedup_key(u1) == "arxiv:2612.12345"
    assert compute_dedup_key(u2) == "arxiv:2612.12345"
    assert make_item_id(compute_dedup_key(u1)) == make_item_id(compute_dedup_key(u2))
    assert canonicalize_url("https://Example.COM/blog/post/?utm_medium=email") == "https://example.com/blog/post"


def test_deduplicate_candidates_skips_existing_and_cross_source_dups() -> None:
    today = date(2026, 12, 26)
    existing = [
        _make_item(
            make_item_id("arxiv:2612.00001"),
            "https://huggingface.co/papers/2612.00001",
            "2026-12-25",
        )
    ]
    cands = [
        RawCandidate(
            id=make_item_id("arxiv:2612.00001"),
            dedup_key="arxiv:2612.00001",
            title_orig="Duplicate via ArXiv",
            url="https://arxiv.org/abs/2612.00001",
            source="ArXiv cs.AI",
            default_category="paper",
            published_at="2026-12-25",
            raw_summary="Already processed.",
        ),
        RawCandidate(
            id=make_item_id("arxiv:2612.00002"),
            dedup_key="arxiv:2612.00002",
            title_orig="Fresh Paper A",
            url="https://huggingface.co/papers/2612.00002",
            source="HuggingFace Daily Papers",
            default_category="paper",
            published_at="2026-12-26",
            raw_summary="Brand new.",
        ),
        RawCandidate(
            id=make_item_id("arxiv:2612.00002"),
            dedup_key="arxiv:2612.00002",
            title_orig="Fresh Paper A Mirror",
            url="https://arxiv.org/abs/2612.00002",
            source="ArXiv cs.CL",
            default_category="paper",
            published_at="2026-12-26",
            raw_summary="Same paper on ArXiv.",
        ),
        RawCandidate(
            id=make_item_id("https://example.com/old"),
            dedup_key="https://example.com/old",
            title_orig="Too Old",
            url="https://example.com/old",
            source="OpenAI News",
            default_category="release",
            published_at="2026-10-01",
            raw_summary="Outside 30-day window.",
        ),
    ]

    result = deduplicate_candidates(cands, existing, retention_days=30, today_utc=today)
    assert len(result) == 1
    assert result[0].title_orig == "Fresh Paper A"


def test_rolling_window_and_atomic_write(tmp_path: Path) -> None:
    today = date(2026, 12, 26)
    old_item = _make_item("old123456789", "https://example.com/old", "2026-11-10")
    recent_item = _make_item("rec123456789", "https://example.com/recent", "2026-12-20")
    newest_item = _make_item("new123456789", "https://example.com/newest", "2026-12-26")

    merged = prune_and_sort_items([old_item, recent_item], [newest_item], retention_days=30, today_utc=today)
    assert [it.id for it in merged] == ["new123456789", "rec123456789"]

    out_file = tmp_path / "data" / "data.json"
    dataset = FeedDataset(updated_at="2026-12-26T04:00:00Z", total_count=len(merged), items=merged)
    write_dataset_atomic(dataset, out_file)

    assert out_file.exists()
    assert not (tmp_path / "data" / "data.json.tmp").exists()
    reloaded = FeedDataset.model_validate_json(out_file.read_text(encoding="utf-8"))
    assert reloaded.total_count == 2


def test_secret_scanner_rules_and_antigravity_hook(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    # Construct synthetic test tokens dynamically so test source itself contains no literal secret pattern
    fake_google_key = "AIza" + "SyDummyTestKey123456789012345678901"
    fake_ghp = "ghp_" + "A" * 36
    fake_priv_header = "BEGIN " + "OPENSSH PRIVATE KEY"

    assert check_secrets.check_filename("scripts/.env")
    assert not check_secrets.check_filename("scripts/.env.example")
    assert check_secrets.check_filename("keys/id_ed25519")
    assert check_secrets.check_filename("certs/server.pem")

    assert check_secrets.scan_text("leak.txt", f"token={fake_google_key}")
    assert check_secrets.scan_text("leak.txt", f"gh={fake_ghp}")
    assert check_secrets.scan_text("leak.txt", f"-----{fake_priv_header}-----")
    assert not check_secrets.scan_text(".env.example", "GEMINI_API_KEY=your_gemini_api_key_here")

    # Verify Antigravity PreToolUse hook blocks --no-verify with exit 0 + decision=deny
    hook_payload = json.dumps(
        {
            "toolCall": {
                "name": "run_command",
                "args": {"CommandLine": "git commit --no-verify -m 'bypass'"},
            }
        }
    )
    stdout_buf = io.StringIO()
    monkeypatch.setattr("sys.stdin", io.StringIO(hook_payload))
    monkeypatch.setattr("sys.stdout", stdout_buf)

    code = check_secrets.handle_antigravity_hook(tmp_path)
    assert code == 0
    decision = json.loads(stdout_buf.getvalue())
    assert decision["decision"] == "deny"
    assert "--no-verify" in decision["reason"]


def test_secret_scanner_handles_cross_drive_or_external_temp_file(tmp_path: Path) -> None:
    # tmp_path on Windows lives on C:, while REPO_ROOT may live on D:
    sample = tmp_path / "vps_sync_data.sh"
    sample.write_text("#!/usr/bin/env bash\necho ok\n", encoding="utf-8")
    findings = check_secrets.scan_path(sample, base_dir=check_secrets.REPO_ROOT)
    assert findings == []


def _git(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        check=True,
    )


def _run_hook(monkeypatch: pytest.MonkeyPatch, repo_root: Path, command: str) -> dict[str, str]:
    payload = json.dumps(
        {
            "toolCall": {
                "name": "run_command",
                "args": {"CommandLine": command},
            }
        }
    )
    stdout_buf = io.StringIO()
    monkeypatch.setattr("sys.stdin", io.StringIO(payload))
    monkeypatch.setattr("sys.stdout", stdout_buf)
    code = check_secrets.handle_antigravity_hook(repo_root)
    assert code == 0
    return json.loads(stdout_buf.getvalue())


def test_secret_scanner_hook_covers_commit_all_explicit_paths_and_git_push(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()

    _git(repo_dir, "init")
    _git(repo_dir, "config", "user.name", "Test User")
    _git(repo_dir, "config", "user.email", "test@example.com")

    # Initial clean commit + simulated upstream tracking ref origin/<branch>
    (repo_dir / ".gitignore").write_text(".env\nscripts/.env\n", encoding="utf-8")
    (repo_dir / "scripts").mkdir()
    (repo_dir / "scripts" / "app.py").write_text("print('clean')\n", encoding="utf-8")
    # Gitignored .env containing a synthetic secret must NOT trigger false positives
    fake_google_key = "AIza" + "SyDummyTestKey123456789012345678901"
    env_var_name = "GEMINI" + "_API_KEY"
    (repo_dir / "scripts" / ".env").write_text(f"{env_var_name}={fake_google_key}\n", encoding="utf-8")

    _git(repo_dir, "add", ".gitignore", "scripts/app.py")
    _git(repo_dir, "commit", "-m", "initial clean commit")
    branch = _git(repo_dir, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
    head_sha = _git(repo_dir, "rev-parse", "HEAD").stdout.strip()

    # Fallback mode (no upstream configured): clean initial commit should be allowed
    decision = _run_hook(monkeypatch, repo_dir, "git push")
    assert decision["decision"] == "allow"

    # Establish upstream tracking ref (@{u} -> origin/<branch>)
    _git(repo_dir, "remote", "add", "origin", "https://example.com/repo.git")
    _git(repo_dir, "update-ref", f"refs/remotes/origin/{branch}", head_sha)
    _git(repo_dir, "branch", f"--set-upstream-to=origin/{branch}", branch)

    # 1. Clean commit message mentioning flags should NOT false-positive
    decision = _run_hook(monkeypatch, repo_dir, 'git commit -m "document --no-verify and -a behavior"')
    assert decision["decision"] == "allow"

    # 2. Clean git commit -am with gitignored scripts/.env present must NOT false-positive
    (repo_dir / "scripts" / "app.py").write_text("print('updated clean')\n", encoding="utf-8")
    decision = _run_hook(monkeypatch, repo_dir, 'git commit -am "clean update"')
    assert decision["decision"] == "allow"
    decision = _run_hook(monkeypatch, repo_dir, 'git commit scripts -m "clean dir update"')
    assert decision["decision"] == "allow"

    # 3. Unstaged secret in tracked file must be BLOCKED by git commit -am / --all / explicit path
    (repo_dir / "scripts" / "app.py").write_text(f"KEY = '{fake_google_key}'\n", encoding="utf-8")
    for cmd in [
        'git commit -am "oops"',
        'git commit --all -m "oops"',
        'git commit scripts/app.py -m "oops"',
        'git commit -m "oops" -- scripts/app.py',
        'git add . && git commit -m "chained add"',
    ]:
        decision = _run_hook(monkeypatch, repo_dir, cmd)
        assert decision["decision"] == "deny", f"Expected deny for: {cmd}"
        assert "scripts/app.py" in decision["reason"]

    # 4. Plain `git commit -m` (without -a or path) only commits staged files; staged is clean
    decision = _run_hook(monkeypatch, repo_dir, 'git commit -m "unrelated staged only"')
    assert decision["decision"] == "allow"

    # 5. Simulate secret committed locally (even if a follow-up commit removes it): git push MUST block
    _git(repo_dir, "add", "scripts/app.py")
    _git(repo_dir, "commit", "-m", "leaked commit")
    (repo_dir / "scripts" / "app.py").write_text("print('cleaned later')\n", encoding="utf-8")
    _git(repo_dir, "add", "scripts/app.py")
    _git(repo_dir, "commit", "-m", "remove leak in later commit")

    decision = _run_hook(monkeypatch, repo_dir, "git push")
    assert decision["decision"] == "deny"
    assert "scripts/app.py@" in decision["reason"]

    # Also verify CLI --unpushed mode exits 1
    assert check_secrets.main(["--unpushed", "--repo-root", str(repo_dir)]) == 1

    # Also verify no-upstream fallback (HEAD --not --remotes) blocks pushing a leaked new branch
    _git(repo_dir, "checkout", "-b", "feature/untracked-upstream")
    decision = _run_hook(monkeypatch, repo_dir, "git push -u origin feature/untracked-upstream")
    assert decision["decision"] == "deny"
    assert "scripts/app.py@" in decision["reason"]

    # 6. After resetting back to upstream on main branch, git push is allowed cleanly
    _git(repo_dir, "checkout", branch)
    _git(repo_dir, "reset", "--hard", f"origin/{branch}")
    decision = _run_hook(monkeypatch, repo_dir, "git push")
    assert decision["decision"] == "allow"
    assert check_secrets.main(["--unpushed", "--repo-root", str(repo_dir)]) == 0


def test_feed_item_fetched_at_backward_compat_and_sorting(tmp_path: Path) -> None:
    # Legacy JSON without fetched_at parses cleanly with fetched_at=None
    legacy_payload = {
        "updated_at": "2026-12-26T04:00:00Z",
        "total_count": 1,
        "items": [
            {
                "id": "legacy000001",
                "title_zh": "历史动态",
                "title_orig": "Legacy Item",
                "url": "https://example.com/legacy-1",
                "source": "OpenAI News",
                "category": "release",
                "published_at": "2026-12-25",
                "tldr": ["要点一", "要点二", "要点三"],
                "why_it_matters": "用于测试历史数据向后兼容。",
                "tags": ["LLM", "Release"],
            }
        ],
    }
    parsed_legacy = FeedDataset.model_validate_json(json.dumps(legacy_payload))
    assert parsed_legacy.items[0].fetched_at is None

    today = date(2026, 12, 30)
    older_pub_newer_fetch = _make_item(
        "zzzzzz999999",
        "https://example.com/old-pub",
        "2026-12-28",
        fetched_at="2026-12-30T12:00:00Z",
    )
    same_day_latest_fetch = _make_item(
        "aaaaaa111111",
        "https://example.com/same-latest",
        "2026-12-29",
        fetched_at="2026-12-29T10:30:00Z",
    )
    same_day_earlier_fetch = _make_item(
        "mmmmmm222222",
        "https://example.com/same-earlier",
        "2026-12-29",
        fetched_at="2026-12-29T08:00:00Z",
    )
    same_day_legacy_high_id = _make_item(
        "ffffff333333",
        "https://example.com/same-legacy-high",
        "2026-12-29",
        fetched_at=None,
    )
    same_day_legacy_low_id = _make_item(
        "bbbbbb444444",
        "https://example.com/same-legacy-low",
        "2026-12-29",
        fetched_at=None,
    )

    merged = prune_and_sort_items(
        existing_items=[
            same_day_legacy_low_id,
            older_pub_newer_fetch,
            same_day_earlier_fetch,
            same_day_legacy_high_id,
        ],
        new_items=[same_day_latest_fetch],
        retention_days=30,
        today_utc=today,
    )
    expected_ids = [
        "aaaaaa111111",  # 2026-12-29, 10:30Z
        "mmmmmm222222",  # 2026-12-29, 08:00Z
        "ffffff333333",  # 2026-12-29, None, higher id
        "bbbbbb444444",  # 2026-12-29, None, lower id
        "zzzzzz999999",  # 2026-12-28
    ]
    assert [it.id for it in merged] == expected_ids

    # write_dataset_atomic enforces sort even if given unsorted items
    unsorted_ds = FeedDataset(
        updated_at="2026-12-30T12:00:00Z",
        total_count=len(merged),
        items=list(reversed(merged)),
    )
    out_path = tmp_path / "data.json"
    write_dataset_atomic(unsorted_ds, out_path)
    reloaded = FeedDataset.model_validate_json(out_path.read_text(encoding="utf-8"))
    assert [it.id for it in reloaded.items] == expected_ids


def test_refine_candidate_sets_iso_utc_fetched_at() -> None:
    cand = RawCandidate(
        id="abcdef123456",
        dedup_key="https://example.com/new-paper",
        title_orig="New Agentic Paper",
        url="https://example.com/new-paper",
        source="HuggingFace Daily Papers",
        default_category="paper",
        published_at="2026-12-30",
        raw_summary="Summary text.",
    )
    stub_response = json.dumps(
        {
            "title_zh": "新一代智能体论文速览",
            "tldr": ["解决核心瓶颈问题", "提出轻量级架构方法", "在主流评测中表现优异"],
            "why_it_matters": "对工程落地 Agent 具有直接参考价值。",
            "tags": ["Agent", "LLM"],
            "category": "paper",
        },
        ensure_ascii=False,
    )
    stub_client = SimpleNamespace(
        interactions=SimpleNamespace(
            create=lambda **_kwargs: SimpleNamespace(output_text=stub_response)
        )
    )
    item = refine_candidate_with_gemini(stub_client, "gemini-3.5-flash-lite", cand)  # type: ignore[arg-type]
    assert item is not None
    assert item.fetched_at is not None
    assert item.fetched_at.endswith("Z")
    datetime.fromisoformat(item.fetched_at.replace("Z", "+00:00"))


def _make_cand(
    source: str,
    category: str,
    published_at: str,
    idx: int,
    item_id: str | None = None,
) -> RawCandidate:
    url = f"https://example.com/{source.lower().replace(' ', '-')}/{published_at}/{idx}"
    dedup_key = canonicalize_url(url)
    return RawCandidate(
        id=item_id or make_item_id(dedup_key),
        dedup_key=dedup_key,
        title_orig=f"{source} #{idx}",
        url=url,
        source=source,
        default_category=category,  # type: ignore[arg-type]
        published_at=published_at,
        raw_summary=f"Summary {idx}",
    )


def test_select_candidates_protects_lab_releases_from_same_day_arxiv_flood() -> None:
    day = "2026-12-30"
    candidates: list[RawCandidate] = []

    # Heavy same-day paper flood (30 papers across 4 sources) with high hex IDs ("fff...")
    for i in range(6):
        candidates.append(_make_cand("HuggingFace Daily Papers", "paper", day, i, item_id=f"ffffa000000{i}"))
    for src_tag, src_name in [("b", "ArXiv cs.AI"), ("c", "ArXiv cs.CL"), ("d", "ArXiv cs.LG")]:
        for i in range(8):
            candidates.append(_make_cand(src_name, "paper", day, i, item_id=f"ffff{src_tag}000000{i}"))

    # Lab releases & engineering posts with low hex IDs ("000...") that previously lost to SHA-256 sorting
    candidates.append(_make_cand("OpenAI News", "release", day, 0, item_id="000000000001"))
    candidates.append(_make_cand("Anthropic News", "release", day, 0, item_id="000000000002"))
    candidates.append(_make_cand("Google DeepMind Blog", "release", day, 0, item_id="000000000003"))
    candidates.append(_make_cand("Anthropic Engineering", "engineering", day, 0, item_id="000000000004"))
    candidates.append(_make_cand("HuggingFace Blog", "engineering", day, 0, item_id="000000000005"))

    # 8 GitHub trending repos on the same day
    for i in range(8):
        candidates.append(_make_cand("GitHub AI/ML Trending", "opensource", day, i, item_id=f"eeee0000000{i}"))

    selected = select_candidates(candidates, max_items=15)
    assert len(selected) == 15

    # All 3 lab releases and 2 engineering posts MUST be selected
    selected_sources = [c.source for c in selected]
    assert selected_sources.count("OpenAI News") == 1
    assert selected_sources.count("Anthropic News") == 1
    assert selected_sources.count("Google DeepMind Blog") == 1
    assert selected_sources.count("Anthropic Engineering") == 1
    assert selected_sources.count("HuggingFace Blog") == 1

    # GitHub repos should be bounded by quota + fair round-robin (not taking all 8 slots)
    assert 3 <= selected_sources.count("GitHub AI/ML Trending") <= 4

    # Paper slots must be fairly distributed across HF Daily Papers and all 3 ArXiv feeds
    for paper_src in ("HuggingFace Daily Papers", "ArXiv cs.AI", "ArXiv cs.CL", "ArXiv cs.LG"):
        assert selected_sources.count(paper_src) >= 1

    # Upstream ranking order within each source must be preserved (#0 before #1)
    gh_titles = [c.title_orig for c in selected if c.source == "GitHub AI/ML Trending"]
    assert gh_titles[:3] == [
        "GitHub AI/ML Trending #0",
        "GitHub AI/ML Trending #1",
        "GitHub AI/ML Trending #2",
    ]


def test_select_candidates_multi_day_and_edge_cases() -> None:
    assert select_candidates([], max_items=10) == []
    cands = [
        _make_cand("ArXiv cs.AI", "paper", "2026-12-29", 0),
        _make_cand("OpenAI News", "release", "2026-12-29", 0),
        _make_cand("ArXiv cs.AI", "paper", "2026-12-30", 0),
        _make_cand("ArXiv cs.AI", "paper", "2026-12-30", 1),
    ]
    assert select_candidates(cands, max_items=0) == []

    # 2026-12-30 has 2 items (fits in budget=3), remaining 1 slot on 2026-12-29 goes to release over paper
    picked = select_candidates(cands, max_items=3)
    assert len(picked) == 3
    assert [c.published_at for c in picked] == ["2026-12-30", "2026-12-30", "2026-12-29"]
    assert picked[2].source == "OpenAI News"


def test_github_search_query_and_token_header(monkeypatch: pytest.MonkeyPatch) -> None:
    today = date(2026, 12, 30)
    q = build_github_search_query("topic:llm stars:>=50", today_utc=today, window_days=30)
    assert "topic:llm stars:>=50" in q
    assert "created:>=2026-11-30" in q
    assert "pushed:>=" not in q
    assert "archived:false" in q
    assert "fork:false" in q

    # Explicit date/filter qualifiers in user query should not be duplicated
    custom_q = build_github_search_query("topic:mcp created:>=2026-12-01 archived:false fork:true", today_utc=today)
    assert custom_q == "topic:mcp created:>=2026-12-01 archived:false fork:true"

    # Header helper attaches Bearer auth only for valid tokens
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    unauth_headers = build_github_api_headers()
    assert "Authorization" not in unauth_headers
    assert unauth_headers["X-GitHub-Api-Version"] == "2022-11-28"

    fake_token = "ghs_" + "ExampleTokenValueForUnitTestOnly12345"
    monkeypatch.setenv("GITHUB_TOKEN", fake_token)
    auth_headers = build_github_api_headers()
    assert auth_headers["Authorization"] == f"Bearer {fake_token}"

    assert "Authorization" not in build_github_api_headers("your_github_token_here")

    # End-to-end fetch_github_search request verification via MockTransport
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("Authorization")
        captured["q"] = request.url.params.get("q")
        captured["per_page"] = request.url.params.get("per_page")
        return httpx.Response(
            200,
            json={
                "items": [
                    {
                        "full_name": "demo/new-agent-framework",
                        "html_url": "https://github.com/demo/new-agent-framework",
                        "description": "Fast rising agent orchestration library",
                        "stargazers_count": 420,
                        "language": "Python",
                        "topics": ["llm", "agent"],
                        "created_at": "2026-12-20T08:00:00Z",
                        "pushed_at": "2026-12-30T06:00:00Z",
                    }
                ]
            },
        )

    source = SourceConfig(
        name="GitHub AI/ML Trending",
        type="github_search",
        url="https://api.github.com/search/repositories",
        query="topic:llm stars:>=50",
        default_category="opensource",
        max_items=15,
        enabled=True,
    )

    async def _run() -> list[RawCandidate]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await fetch_github_search(client, source)

    rows = asyncio.run(_run())
    assert captured["auth"] == f"Bearer {fake_token}"
    assert captured["per_page"] == "15"
    assert "created:>=" in str(captured["q"])
    assert "archived:false" in str(captured["q"])
    assert "fork:false" in str(captured["q"])
    assert len(rows) == 1
    assert rows[0].published_at == "2026-12-30"
    assert "Created: 2026-12-20" in rows[0].raw_summary
