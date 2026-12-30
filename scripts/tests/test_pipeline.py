"""Unit tests for the AI Frontier Hub pipeline and deterministic security gate."""

from __future__ import annotations

import io
import json
from datetime import date
from pathlib import Path

import pytest

import check_secrets
from fetch_and_build import (
    canonicalize_url,
    compute_dedup_key,
    deduplicate_candidates,
    make_item_id,
    prune_and_sort_items,
    write_dataset_atomic,
)
from models import FeedDataset, FeedItem, RawCandidate


def _make_item(item_id: str, url: str, published_at: str) -> FeedItem:
    return FeedItem(
        id=item_id,
        title_zh="测试中文标题",
        title_orig="Test Original Title",
        url=url,
        source="HuggingFace Daily Papers",
        category="paper",
        published_at=published_at,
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
    sample = tmp_path / "sync-ai-feed.sh"
    sample.write_text("#!/usr/bin/env bash\necho ok\n", encoding="utf-8")
    findings = check_secrets.scan_path(sample, base_dir=check_secrets.REPO_ROOT)
    assert findings == []
