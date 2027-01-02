"""Unit tests for the Daily AI Skill (每日 AI 实战精选) two-stage funnel pipeline."""

from __future__ import annotations

import asyncio
import json
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
import yaml
from pydantic import ValidationError

from fetch_daily_skills import (
    DEFAULT_PROFILE_PATH,
    DEFAULT_SOURCES_PATH,
    STAGE1_THINKING_LEVEL_ENV,
    STAGE2_THINKING_LEVEL_ENV,
    _call_gemini_structured,
    build_daily_run_log,
    build_native_video_input,
    compute_video_dedup_key,
    deduplicate_video_candidates,
    fetch_all_video_sources,
    fetch_bilibili_up,
    fetch_youtube_channels_via_api,
    fetch_youtube_videos_details_api,
    format_duration,
    get_stage1_thinking_level,
    get_stage2_thinking_level,
    load_profile,
    load_video_sources,
    make_skill_item_id,
    merge_daily_skills_dataset,
    parse_duration_str,
    parse_iso8601_duration,
    screen_candidates_with_gemini,
    select_winners,
    sign_wbi_params,
    synthesize_skill_with_gemini,
    synthesize_youtube_skill_with_fallback,
    write_skills_dataset_atomic,
    youtube_channel_id_to_uploads_playlist_id,
)
from skill_models import (
    FALLBACK_REASON_DURATION,
    FALLBACK_REASON_QUOTA,
    FALLBACK_REASON_UNAVAILABLE,
    METADATA_ONLY_FALLBACK_NOTICE,
    CandidateScore,
    DailyRunLog,
    DailySkillDataset,
    DailySkillItem,
    RawVideoCandidate,
    ScreeningResponse,
    SkillBreakdown,
    SkillSynthesisOutput,
    UserProfile,
    VideoSourceConfig,
    VideoSourceDefaults,
    VideoSourcesFile,
)


def _make_candidate(
    platform: str,
    video_id: str,
    published_at: str,
    title: str = "Agentic Workflow Deep Dive",
    duration_sec: int | None = 900,
    views: int | None = 12000,
) -> RawVideoCandidate:
    dedup_key = compute_video_dedup_key(platform, video_id)  # type: ignore[arg-type]
    url = (
        f"https://www.youtube.com/watch?v={video_id}"
        if platform == "youtube"
        else f"https://www.bilibili.com/video/{video_id}"
    )
    return RawVideoCandidate(
        id=make_skill_item_id(dedup_key),
        dedup_key=dedup_key,
        platform=platform,  # type: ignore[arg-type]
        video_id=video_id,
        creator="TestCreator",
        title_orig=title,
        description="Practical AI engineering walkthrough.",
        url=url,
        published_at=published_at,
        duration_sec=duration_sec,
        duration_str=format_duration(duration_sec),
        views=views,
    )


def _make_skill_item(
    platform: str,
    video_id: str,
    recommended_date: str,
    score: int = 88,
    content_basis: str = "transcript",
    published_at: str = "2026-12-20",
    added_at: str | None = None,
) -> DailySkillItem:
    dedup_key = compute_video_dedup_key(platform, video_id)  # type: ignore[arg-type]
    url = (
        f"https://www.youtube.com/watch?v={video_id}"
        if platform == "youtube"
        else f"https://www.bilibili.com/video/{video_id}"
    )
    return DailySkillItem(
        id=make_skill_item_id(dedup_key),
        dedup_key=dedup_key,
        platform=platform,  # type: ignore[arg-type]
        creator="IndyDevDan" if platform == "youtube" else "技术爬爬虾",
        title_zh="用 MCP 与多智能体构建工程级 AI Coding 工作流",
        title_orig="Building Production Agentic Coding Workflows with MCP",
        why_for_you="直接命中你近期重点关注的 Agent 编排与 MCP 实战方向。",
        highlights=["看点一：任务拆解与上下文隔离", "看点二：MCP 工具协议落地", "看点三：自动化回归验证"],
        tags=["Agent", "MCP", "AI Coding"],
        duration_sec=1140,
        duration_str="19:00",
        published_at=published_at,
        recommended_date=recommended_date,
        added_at=added_at,
        score=score,
        matched_goal="AI Coding 高效工作流",
        url=url,
        breakdown=SkillBreakdown(
            content_basis=content_basis,  # type: ignore[arg-type]
            core_workflow=["步骤一：初始化 MCP Server", "步骤二：配置规则与上下文窗口"],
            key_takeaways=["控制工具返回体体积以避免上下文污染"],
            prerequisites=["Python 3.11+", "uv"],
        ),
    )


def test_dedup_key_normalization_youtube_and_bilibili() -> None:
    assert compute_video_dedup_key("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s") == "yt:dQw4w9WgXcQ"
    assert compute_video_dedup_key("youtube", "https://youtu.be/dQw4w9WgXcQ?si=xyz") == "yt:dQw4w9WgXcQ"
    assert compute_video_dedup_key("youtube", "dQw4w9WgXcQ") == "yt:dQw4w9WgXcQ"

    # Bilibili BVIDs are case-sensitive and must remain untouched
    assert (
        compute_video_dedup_key("bilibili", "https://www.bilibili.com/video/BV1Ab4y1c7De/?spm_id_from=333")
        == "bili:BV1Ab4y1c7De"
    )
    assert compute_video_dedup_key("bilibili", "BV1Ab4y1c7De") == "bili:BV1Ab4y1c7De"


def test_deduplicate_video_candidates_respects_history_and_lookback() -> None:
    today = date(2026, 12, 30)
    existing_keys = {"yt:AlreadySn01"}

    c_seen = _make_candidate("youtube", "AlreadySn01", "2026-12-28")
    c_fresh_1 = _make_candidate("youtube", "FreshVid001", "2026-12-29")
    c_fresh_dup = _make_candidate("youtube", "FreshVid001", "2026-12-29")
    c_bili_fresh = _make_candidate("bilibili", "BV1Xy2Z3a4Bc", "2026-12-25")
    c_too_old = _make_candidate("youtube", "OldVideo001", "2026-09-01")

    result = deduplicate_video_candidates(
        candidates=[c_seen, c_fresh_1, c_fresh_dup, c_bili_fresh, c_too_old],
        existing_dedup_keys=existing_keys,
        lookback_days=60,
        today=today,
    )
    assert [c.dedup_key for c in result] == ["yt:FreshVid001", "bili:BV1Xy2Z3a4Bc"]


def test_select_winners_enforces_min_score_and_max_daily_picks() -> None:
    c1 = _make_candidate("youtube", "VidScore092", "2026-12-28")
    c2 = _make_candidate("bilibili", "BV1Score85ab", "2026-12-27")
    c3 = _make_candidate("youtube", "VidScore081", "2026-12-29")
    c4 = _make_candidate("youtube", "VidScore074", "2026-12-29")

    scores = [
        CandidateScore(candidate_id=c1.id, score=92, matched_goal="Agent 编排", reject_reason=""),
        CandidateScore(candidate_id=c2.id, score=85, matched_goal="MCP 开发", reject_reason=""),
        CandidateScore(candidate_id=c3.id, score=81, matched_goal="RAG 实战", reject_reason=""),
        CandidateScore(candidate_id=c4.id, score=74, matched_goal="未命中核心方向", reject_reason="偏概念科普"),
    ]

    winners, top_score = select_winners([c1, c2, c3, c4], scores, min_score=80, max_daily_picks=2)
    assert top_score == 92
    assert len(winners) == 2
    assert [w[0].video_id for w in winners] == ["VidScore092", "BV1Score85ab"]

    # Zero-pick case when all candidates fall below min_score
    strict_winners, strict_top = select_winners([c1, c2, c3, c4], scores, min_score=95, max_daily_picks=2)
    assert strict_top == 92
    assert strict_winners == []


def test_zero_pick_day_logging_merge_and_atomic_write(tmp_path: Path) -> None:
    profile = UserProfile(min_score=80, max_daily_picks=2, lookback_days=60)

    # Day 1: 1 pick
    item_day1 = _make_skill_item("youtube", "DayOnePck01", recommended_date="2026-12-29", score=91)
    log_day1 = build_daily_run_log(
        run_date="2026-12-29",
        picked_items=[item_day1],
        candidates_fetched=8,
        candidates_screened=8,
        top_score=91,
        min_score=80,
        succeeded_sources=4,
        source_warnings=[],
    )
    ds_day1 = merge_daily_skills_dataset(
        existing=None,
        new_items=[item_day1],
        run_log=log_day1,
        profile=profile,
        updated_at="2026-12-29T16:00:00Z",
    )
    assert ds_day1.total_items == 1
    assert ds_day1.daily_logs[0].status == "picked"
    assert "yt:DayOnePck01" in ds_day1.recommended_dedup_keys

    # Day 2: 0 picks ("宁缺毋滥")
    log_day2 = build_daily_run_log(
        run_date="2026-12-30",
        picked_items=[],
        candidates_fetched=10,
        candidates_screened=6,
        top_score=73,
        min_score=80,
        succeeded_sources=4,
        source_warnings=["B 站源 [测试] 触发风控 code=-352，已安全跳过"],
    )
    assert log_day2.status == "no_match"
    assert log_day2.picked_count == 0
    assert "宁缺毋滥" in log_day2.note
    assert "73" in log_day2.note

    ds_day2 = merge_daily_skills_dataset(
        existing=ds_day1,
        new_items=[],
        run_log=log_day2,
        profile=profile,
        updated_at="2026-12-30T16:00:00Z",
    )
    assert ds_day2.total_items == 1
    assert [lg.date for lg in ds_day2.daily_logs] == ["2026-12-30", "2026-12-29"]
    assert ds_day2.daily_logs[0].status == "no_match"
    assert ds_day2.daily_logs[1].status == "picked"
    assert ds_day2.recommended_dedup_keys == ["yt:DayOnePck01"]

    # Atomic write & reload verification
    out_file = tmp_path / "daily_skills.json"
    write_skills_dataset_atomic(ds_day2, out_file)
    assert out_file.exists()
    assert not (tmp_path / "daily_skills.json.tmp").exists()

    reloaded = DailySkillDataset.model_validate_json(out_file.read_text(encoding="utf-8"))
    assert reloaded.total_items == 1
    assert len(reloaded.daily_logs) == 2


def test_pydantic_schema_and_anti_hallucination_rules() -> None:
    # metadata_only automatically populates anti-hallucination notice when omitted
    meta_breakdown = SkillBreakdown(
        content_basis="metadata_only",
        core_workflow=[],
        key_takeaways=["MCP 工具注册范式"],
        prerequisites=["Python"],
    )
    assert meta_breakdown.basis_notice == METADATA_ONLY_FALLBACK_NOTICE

    # highlights must be exact length 3
    with pytest.raises(ValidationError):
        DailySkillItem(
            id="abcdef123456",
            dedup_key="yt:AbCdEf12345",
            platform="youtube",
            creator="Creator",
            title_zh="标题测试",
            title_orig="Title",
            why_for_you="非常贴合你的学习方向。",
            highlights=["只有两条", "不够三条"],
            tags=["Agent", "MCP"],
            duration_str="12:00",
            published_at="2026-12-29",
            recommended_date="2026-12-30",
            score=85,
            url="https://www.youtube.com/watch?v=AbCdEf12345",
            breakdown=meta_breakdown,
        )

    # total_items mismatch rejected
    with pytest.raises(ValidationError):
        DailySkillDataset(
            updated_at="2026-12-30T00:00:00Z",
            total_items=3,
            items=[],
            daily_logs=[],
        )


def test_wbi_signing_and_duration_helpers() -> None:
    signed = sign_wbi_params(
        {"mid": "316183842", "ps": "15", "note": "a!b'c(d)*e"},
        img_key="7cd084941338484aae1ad9425b84077c",
        sub_key="4932caff0ff746eab6f01bf08b70ac45",
        wts=1700000000,
    )
    assert signed["wts"] == "1700000000"
    assert signed["note"] == "abcde"
    assert len(signed["w_rid"]) == 32

    assert parse_duration_str("12:34") == 754
    assert parse_duration_str("1:02:03") == 3723
    assert parse_duration_str(None) is None
    assert format_duration(754) == "12:34"
    assert format_duration(3723) == "1:02:03"
    assert format_duration(None) == "未知时长"


def test_bilibili_risk_control_isolated_without_raising() -> None:
    """Verify Bilibili -352 risk control returns warning gracefully and never crashes."""

    def mock_handler(request: httpx.Request) -> httpx.Response:
        if "finger/spi" in str(request.url):
            return httpx.Response(200, json={"code": 0, "data": {"b_3": "test3", "b_4": "test4"}})
        if "web-interface/nav" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "code": 0,
                    "data": {
                        "wbi_img": {
                            "img_url": "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                            "sub_url": "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png",
                        }
                    },
                },
            )
        return httpx.Response(200, json={"code": -352, "message": "风控校验失败"})

    async def _run() -> tuple[list[RawVideoCandidate], str | None]:
        transport = httpx.MockTransport(mock_handler)
        async with httpx.AsyncClient(transport=transport) as client:
            src = VideoSourceConfig(name="测试UP", type="bilibili_up", uid="316183842")
            return await fetch_bilibili_up(
                client=client,
                source=src,
                defaults=VideoSourceDefaults(),
                lookback_days=60,
                today=date(2026, 12, 30),
                wbi_keys=("7cd084941338484aae1ad9425b84077c", "4932caff0ff746eab6f01bf08b70ac45"),
            )

    rows, warning = asyncio.run(_run())
    assert rows == []
    assert warning is not None
    assert "-352" in warning


def test_parse_iso8601_duration_boundaries() -> None:
    assert parse_iso8601_duration("PT1H12M30S") == 4350
    assert parse_iso8601_duration("PT14M5S") == 845
    assert parse_iso8601_duration("PT45S") == 45
    assert parse_iso8601_duration("PT0S") == 0
    assert parse_iso8601_duration("P0D") == 0
    assert parse_iso8601_duration("PT2H") == 7200
    assert parse_iso8601_duration("PT15M") == 900
    assert parse_iso8601_duration("P1DT1H2M3S") == 90123
    assert parse_iso8601_duration(" pt5m10s ") == 310
    assert parse_iso8601_duration("") is None
    assert parse_iso8601_duration(None) is None
    assert parse_iso8601_duration("P") is None
    assert parse_iso8601_duration("PT") is None
    assert parse_iso8601_duration("12:34") is None


def test_youtube_channel_id_to_uploads_playlist_id() -> None:
    assert youtube_channel_id_to_uploads_playlist_id("UCa6D2k5qhpOI9I-WT8fpd6g") == "UUa6D2k5qhpOI9I-WT8fpd6g"
    assert youtube_channel_id_to_uploads_playlist_id(" UC_x36zCEGilGpB1m-V4gmjg ") == "UU_x36zCEGilGpB1m-V4gmjg"
    assert youtube_channel_id_to_uploads_playlist_id("UUa6D2k5qhpOI9I-WT8fpd6g") == "UUa6D2k5qhpOI9I-WT8fpd6g"

    with pytest.raises(ValueError):
        youtube_channel_id_to_uploads_playlist_id("PL1234567890")
    with pytest.raises(ValueError):
        youtube_channel_id_to_uploads_playlist_id("UC")


def test_youtube_data_api_v3_fetch_duration_filter_dedup_and_stats() -> None:
    """Mock playlistItems + videos.list to verify UC->UU, dedup, duration/Shorts filtering, and stats."""
    seen_requests: list[tuple[str, dict[str, list[str]]]] = []
    videos_requested_ids: list[str] = []

    def mock_handler(request: httpx.Request) -> httpx.Response:
        parsed = urlparse(str(request.url))
        qs = parse_qs(parsed.query)
        seen_requests.append((parsed.path, qs))

        if parsed.path.endswith("/playlistItems"):
            assert qs["playlistId"] == ["UUa6D2k5qhpOI9I-WT8fpd6g"]
            assert qs["part"] == ["snippet,contentDetails"]
            assert qs["key"] == ["example_yt_api_key"]
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "snippet": {
                                "title": "Production MCP Server Architecture Deep Dive",
                                "description": "Snippet preview",
                                "publishedAt": "2026-12-28T10:00:00Z",
                            },
                            "contentDetails": {
                                "videoId": "GoodVid0001",
                                "videoPublishedAt": "2026-12-28T10:00:00Z",
                            },
                        },
                        {
                            "snippet": {
                                "title": "Quick 45s Tip",
                                "description": "Too short",
                                "publishedAt": "2026-12-29T10:00:00Z",
                            },
                            "contentDetails": {
                                "videoId": "ShortVid002",
                                "videoPublishedAt": "2026-12-29T10:00:00Z",
                            },
                        },
                        {
                            "snippet": {
                                "title": "Looks Long But Tagged In Desc",
                                "description": "Preview",
                                "publishedAt": "2026-12-29T12:00:00Z",
                            },
                            "contentDetails": {
                                "videoId": "HashShrt003",
                                "videoPublishedAt": "2026-12-29T12:00:00Z",
                            },
                        },
                        {
                            "snippet": {
                                "title": "Already Recommended Video",
                                "description": "Should be deduped before videos.list",
                                "publishedAt": "2026-12-27T10:00:00Z",
                            },
                            "contentDetails": {
                                "videoId": "Deduped0004",
                                "videoPublishedAt": "2026-12-27T10:00:00Z",
                            },
                        },
                        {
                            "snippet": {
                                "title": "Too Old Video",
                                "description": "Outside lookback window",
                                "publishedAt": "2026-08-01T10:00:00Z",
                            },
                            "contentDetails": {
                                "videoId": "TooOldV0005",
                                "videoPublishedAt": "2026-08-01T10:00:00Z",
                            },
                        },
                        {
                            "snippet": {
                                "title": "Upcoming Live #0s",
                                "description": "PT0S live placeholder",
                                "publishedAt": "2026-12-30T08:00:00Z",
                            },
                            "contentDetails": {
                                "videoId": "ZeroSec0006",
                                "videoPublishedAt": "2026-12-30T08:00:00Z",
                            },
                        },
                    ]
                },
            )

        if parsed.path.endswith("/videos"):
            assert qs["part"] == ["snippet,contentDetails,statistics"]
            ids = qs["id"][0].split(",")
            videos_requested_ids.extend(ids)
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "id": "GoodVid0001",
                            "snippet": {
                                "title": "Production MCP Server Architecture Deep Dive",
                                "description": "00:00 Intro\n05:30 Tool Schema Design\n12:10 Deployment",
                                "publishedAt": "2026-12-28T10:00:00Z",
                            },
                            "contentDetails": {"duration": "PT14M5S"},
                            "statistics": {"viewCount": "54321", "likeCount": "2345"},
                        },
                        {
                            "id": "ShortVid002",
                            "snippet": {
                                "title": "Quick 45s Tip",
                                "description": "Short clip",
                                "publishedAt": "2026-12-29T10:00:00Z",
                            },
                            "contentDetails": {"duration": "PT45S"},
                            "statistics": {"viewCount": "999", "likeCount": "50"},
                        },
                        {
                            "id": "HashShrt003",
                            "snippet": {
                                "title": "Looks Long But Tagged In Desc",
                                "description": "Check this out #Shorts #AI",
                                "publishedAt": "2026-12-29T12:00:00Z",
                            },
                            "contentDetails": {"duration": "PT6M10S"},
                            "statistics": {"viewCount": "1500", "likeCount": "80"},
                        },
                        {
                            "id": "ZeroSec0006",
                            "snippet": {
                                "title": "Upcoming Live #0s",
                                "description": "Live placeholder",
                                "publishedAt": "2026-12-30T08:00:00Z",
                            },
                            "contentDetails": {"duration": "PT0S"},
                            "statistics": {"viewCount": "0", "likeCount": "0"},
                        },
                    ]
                },
            )

        raise AssertionError(f"Unexpected request URL (HTML watch/RSS must not be called in API mode): {request.url}")

    async def _run() -> tuple[list[RawVideoCandidate], int, int, list[str]]:
        transport = httpx.MockTransport(mock_handler)
        async with httpx.AsyncClient(transport=transport) as client:
            src = VideoSourceConfig(
                name="技术爬爬虾 TechShrimp",
                type="youtube_channel",
                channel_id="UCa6D2k5qhpOI9I-WT8fpd6g",
                min_duration_sec=300,
            )
            return await fetch_youtube_channels_via_api(
                client=client,
                sources=[src],
                defaults=VideoSourceDefaults(),
                lookback_days=60,
                today=date(2026, 12, 30),
                existing_dedup_keys={"yt:Deduped0004"},
                api_key="example_yt_api_key",
            )

    candidates, succeeded, failed, warnings = asyncio.run(_run())
    assert succeeded == 1
    assert failed == 0
    assert warnings == []

    # Deduped & too-old IDs must be filtered before videos.list
    assert "Deduped0004" not in videos_requested_ids
    assert "TooOldV0005" not in videos_requested_ids
    assert set(videos_requested_ids) == {"GoodVid0001", "ShortVid002", "HashShrt003", "ZeroSec0006"}

    # Only the qualifying long non-Shorts video survives
    assert len(candidates) == 1
    cand = candidates[0]
    assert cand.video_id == "GoodVid0001"
    assert cand.dedup_key == "yt:GoodVid0001"
    assert cand.duration_sec == 845
    assert cand.duration_str == "14:05"
    assert cand.views == 54321
    assert cand.likes == 2345
    assert "05:30 Tool Schema Design" in cand.description


def test_youtube_videos_details_api_batches_by_50() -> None:
    """Verify videos.list splits >50 IDs into batches of at most 50."""
    batch_sizes: list[int] = []

    def mock_handler(request: httpx.Request) -> httpx.Response:
        qs = parse_qs(urlparse(str(request.url)).query)
        ids = qs["id"][0].split(",")
        batch_sizes.append(len(ids))
        return httpx.Response(200, json={"items": [{"id": vid} for vid in ids]})

    video_ids = [f"VidBatch{idx:03d}" for idx in range(55)]

    async def _run() -> tuple[dict[str, dict[str, object]], list[str]]:
        transport = httpx.MockTransport(mock_handler)
        async with httpx.AsyncClient(transport=transport) as client:
            return await fetch_youtube_videos_details_api(
                client=client,
                video_ids=video_ids,
                api_key="example_yt_api_key",
            )

    details, warnings = asyncio.run(_run())
    assert batch_sizes == [50, 5]
    assert len(details) == 55
    assert warnings == []


def test_youtube_api_fault_isolation_and_dual_mode_switching() -> None:
    """Verify single-channel API failure is isolated, API key never leaks, and unset key falls back to RSS."""
    secret_token = "example_secret_token_xyz"

    def api_handler(request: httpx.Request) -> httpx.Response:
        parsed = urlparse(str(request.url))
        qs = parse_qs(parsed.query)
        if parsed.path.endswith("/playlistItems"):
            if qs["playlistId"] == ["UUBadChannel000000000001"]:
                return httpx.Response(
                    403,
                    json={"error": {"message": f"Forbidden for key {secret_token}", "errors": [{"reason": "forbidden"}]}},
                )
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "snippet": {"title": "Healthy Channel Video", "publishedAt": "2026-12-29T00:00:00Z"},
                            "contentDetails": {"videoId": "HealthyV001", "videoPublishedAt": "2026-12-29T00:00:00Z"},
                        }
                    ]
                },
            )
        if parsed.path.endswith("/videos"):
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "id": "HealthyV001",
                            "snippet": {
                                "title": "Healthy Channel Video",
                                "description": "Full walkthrough",
                                "publishedAt": "2026-12-29T00:00:00Z",
                            },
                            "contentDetails": {"duration": "PT10M0S"},
                            "statistics": {"viewCount": "1000", "likeCount": "100"},
                        }
                    ]
                },
            )
        raise AssertionError(f"Unexpected URL in API mode: {request.url}")

    async def _run_api_mode() -> tuple[list[RawVideoCandidate], int, int, list[str]]:
        transport = httpx.MockTransport(api_handler)
        async with httpx.AsyncClient(transport=transport) as client:
            sources = [
                VideoSourceConfig(name="BrokenChan", type="youtube_channel", channel_id="UCBadChannel000000000001"),
                VideoSourceConfig(name="GoodChan", type="youtube_channel", channel_id="UCGoodChannl000000000002"),
            ]
            return await fetch_all_video_sources(
                sources=sources,
                defaults=VideoSourceDefaults(),
                lookback_days=60,
                existing_dedup_keys=set(),
                today=date(2026, 12, 30),
                youtube_api_key=secret_token,
                client=client,
            )

    api_rows, api_ok, api_fail, api_warns = asyncio.run(_run_api_mode())
    assert api_ok == 1
    assert api_fail == 1
    assert len(api_rows) == 1
    assert api_rows[0].video_id == "HealthyV001"
    assert len(api_warns) == 1
    assert secret_token not in api_warns[0]

    # Unset / empty YOUTUBE_API_KEY must fall back to Atom RSS
    rss_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <yt:videoId>RssFallbk01</yt:videoId>
        <title>RSS Fallback Video</title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=RssFallbk01"/>
        <published>2026-12-29T00:00:00+00:00</published>
        <summary>Fallback description</summary>
      </entry>
    </feed>"""
    rss_called = False

    def rss_handler(request: httpx.Request) -> httpx.Response:
        nonlocal rss_called
        url_str = str(request.url)
        if "/feeds/videos.xml" in url_str:
            rss_called = True
            return httpx.Response(200, text=rss_xml)
        if "youtube.com/watch" in url_str:
            return httpx.Response(200, text='"lengthSeconds":"620"')
        raise AssertionError(f"Unexpected URL in RSS fallback mode: {url_str}")

    async def _run_rss_mode() -> tuple[list[RawVideoCandidate], int, int, list[str]]:
        transport = httpx.MockTransport(rss_handler)
        async with httpx.AsyncClient(transport=transport) as client:
            sources = [
                VideoSourceConfig(name="RssChan", type="youtube_channel", channel_id="UCRssChannel000000000003"),
            ]
            return await fetch_all_video_sources(
                sources=sources,
                defaults=VideoSourceDefaults(),
                lookback_days=60,
                existing_dedup_keys=set(),
                today=date(2026, 12, 30),
                youtube_api_key="",
                client=client,
            )

    rss_rows, rss_ok, rss_fail, rss_warns = asyncio.run(_run_rss_mode())
    assert rss_called is True
    assert rss_ok == 1
    assert rss_fail == 0
    assert rss_warns == []
    assert [r.video_id for r in rss_rows] == ["RssFallbk01"]
    assert rss_rows[0].duration_sec == 620


def test_real_yaml_configs_load_cleanly() -> None:
    profile = load_profile(DEFAULT_PROFILE_PATH)
    assert 0 <= profile.min_score <= 100
    assert 1 <= profile.max_daily_picks <= 10
    assert 1 <= profile.lookback_days <= 365
    assert isinstance(profile.enable_native_video_understanding, bool)
    assert 1 <= profile.max_native_video_minutes <= 1440
    assert len(profile.focus_topics) >= 3

    defaults, enabled_sources = load_video_sources(DEFAULT_SOURCES_PATH)
    assert defaults.min_duration_sec == 300
    assert len(enabled_sources) >= 4
    assert all(s.type == "youtube_channel" for s in enabled_sources)
    assert all(s.channel_id and s.channel_id.startswith("UC") for s in enabled_sources)
    enabled_names = {s.name for s in enabled_sources}
    assert {"IndyDevDan", "Cole Medin", "AI Jason", "技术爬爬虾 TechShrimp"} <= enabled_names
    shrimp = next(s for s in enabled_sources if s.name == "技术爬爬虾 TechShrimp")
    assert shrimp.channel_id == "UCa6D2k5qhpOI9I-WT8fpd6g"

    # Bilibili config template remains preserved in video_sources.yaml (disabled)
    raw_yaml = yaml.safe_load(DEFAULT_SOURCES_PATH.read_text(encoding="utf-8"))
    full_cfg = VideoSourcesFile.model_validate(raw_yaml)
    bili_entries = [s for s in full_cfg.sources if s.type == "bilibili_up"]
    assert len(bili_entries) >= 1
    assert all(not s.enabled for s in bili_entries)


# ---------------------------------------------------------------------------
# Stage 2 Native YouTube Video Understanding & 3-Tier Fallback Tests
# ---------------------------------------------------------------------------


def _sample_synthesis_json(content_basis: str = "gemini_video", basis_notice: str | None = None) -> str:
    payload = SkillSynthesisOutput(
        title_zh="基于 Gemini 原生视频理解的 MCP Agent 工程拆解",
        why_for_you="直接覆盖你正在深挖的 Agent 编排与 MCP Server 工程化实践。",
        highlights=[
            "看点一：01:20 工具注册与 Schema 边界设计",
            "看点二：06:45 多智能体状态同步与容错回退",
            "看点三：12:10 自动化回归测试与评估闭环",
        ],
        tags=["Agent", "MCP", "AI Coding"],
        content_basis=content_basis,  # type: ignore[arg-type]
        basis_notice=basis_notice,
        core_workflow=[
            "01:20 定义 MCP 工具 Schema 并约束返回体大小",
            "06:45 实现多阶段回退链路避免单点失败",
        ],
        key_takeaways=["控制上下文窗口噪声比堆叠工具数量更关键"],
        prerequisites=["Python 3.11+", "uv"],
    )
    return json.dumps(payload.model_dump(mode="json"), ensure_ascii=False)


class _StubInteractionsClient:
    """Minimal google-genai Client stub recording every interactions.create() call."""

    def __init__(self, responses: list[Any]) -> None:
        self._responses = list(responses)
        self.calls: list[dict[str, Any]] = []
        self.interactions = SimpleNamespace(create=self._create)

    def _create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        if not self._responses:
            raise AssertionError("Unexpected extra call to interactions.create")
        outcome = self._responses.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return SimpleNamespace(output_text=outcome)


def test_stage2_native_video_input_order_and_structure() -> None:
    """Verify Priority 1 sends [video(agentic), text] with store=False and locks content_basis='gemini_video'."""
    cand = _make_candidate("youtube", "NativeVid01", "2026-12-29", duration_sec=1200)
    score = CandidateScore(candidate_id=cand.id, score=93, matched_goal="Agent 编排", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)
    stub_client = _StubInteractionsClient([_sample_synthesis_json("gemini_video")])

    transcript_called = False

    def _fail_if_called(_video_id: str) -> str | None:
        nonlocal transcript_called
        transcript_called = True
        return "should not be called"

    item = synthesize_youtube_skill_with_fallback(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=_fail_if_called,
    )

    assert item is not None
    assert transcript_called is False
    assert item.breakdown.content_basis == "gemini_video"
    assert item.breakdown.fallback_reason is None
    assert item.breakdown.basis_notice is None

    assert len(stub_client.calls) == 1
    call = stub_client.calls[0]
    assert call["store"] is False
    assert call["response_format"]["mime_type"] == "application/json"
    assert "schema" in call["response_format"]

    input_payload = call["input"]
    assert isinstance(input_payload, list)
    assert len(input_payload) == 2
    assert input_payload[0] == {
        "type": "video",
        "uri": cand.url,
        "processing": "agentic",
    }
    assert input_payload[1]["type"] == "text"
    assert 'content_basis = "gemini_video"' in input_payload[1]["text"]

    # Also validate helper directly
    built = build_native_video_input(cand.url, "prompt", use_agentic=False)
    assert built == [{"type": "video", "uri": cand.url}, {"type": "text", "text": "prompt"}]


def test_stage2_native_video_400_retries_without_processing_field() -> None:
    """Verify HTTP 400 with processing='agentic' strips 'processing' and retries once in default mode."""
    cand = _make_candidate("youtube", "Retry400Vid", "2026-12-29", duration_sec=900)
    score = CandidateScore(candidate_id=cand.id, score=90, matched_goal="MCP 开发", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)

    stub_client = _StubInteractionsClient(
        [
            RuntimeError("400 INVALID_ARGUMENT: Unknown field 'processing'"),
            _sample_synthesis_json("gemini_video"),
        ]
    )

    item = synthesize_youtube_skill_with_fallback(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: None,
    )

    assert item is not None
    assert item.breakdown.content_basis == "gemini_video"
    assert item.breakdown.fallback_reason is None
    assert len(stub_client.calls) == 2
    assert stub_client.calls[0]["input"][0] == {
        "type": "video",
        "uri": cand.url,
        "processing": "agentic",
    }
    assert stub_client.calls[1]["input"][0] == {
        "type": "video",
        "uri": cand.url,
    }
    assert "processing" not in stub_client.calls[1]["input"][0]


def test_stage2_skips_native_video_when_exceeding_max_native_video_minutes() -> None:
    """Verify videos longer than max_native_video_minutes skip Priority 1 and record duration fallback_reason."""
    long_cand = _make_candidate("youtube", "LongLive001", "2026-12-29", duration_sec=95 * 60)
    score = CandidateScore(candidate_id=long_cand.id, score=88, matched_goal="Agent 编排", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)

    stub_client = _StubInteractionsClient([_sample_synthesis_json("transcript")])

    item = synthesize_youtube_skill_with_fallback(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=long_cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: "Real transcript content " * 20,
    )

    assert item is not None
    assert item.breakdown.content_basis == "transcript"
    assert item.breakdown.fallback_reason == FALLBACK_REASON_DURATION
    assert item.breakdown.basis_notice is None

    # Only the text-based Priority 2 call should have been sent (no multimodal video call)
    assert len(stub_client.calls) == 1
    assert isinstance(stub_client.calls[0]["input"], str)
    assert 'content_basis = "transcript"' in stub_client.calls[0]["input"]


def test_stage2_native_video_failure_degrades_to_transcript_and_metadata_only() -> None:
    """Verify Priority 1 failure degrades cleanly to transcript (P2) or metadata_only (P3) with notice."""
    cand = _make_candidate("youtube", "FallbackV01", "2026-12-29", duration_sec=1000)
    score = CandidateScore(candidate_id=cand.id, score=86, matched_goal="LLM 评测", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)

    # Case 1: Priority 1 unavailable -> Priority 2 transcript succeeds
    client_p2 = _StubInteractionsClient(
        [
            RuntimeError("503 Video stream temporarily unavailable"),
            _sample_synthesis_json("transcript"),
        ]
    )
    item_p2 = synthesize_youtube_skill_with_fallback(
        client=client_p2,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: "Full transcript from captions " * 20,
    )
    assert item_p2 is not None
    assert item_p2.breakdown.content_basis == "transcript"
    assert item_p2.breakdown.fallback_reason == FALLBACK_REASON_UNAVAILABLE
    assert item_p2.breakdown.basis_notice is None

    # Case 2: Priority 1 unavailable + Priority 2 no transcript -> Priority 3 metadata_only with anti-hallucination notice
    client_p3 = _StubInteractionsClient(
        [
            TimeoutError("Request timed out while processing YouTube video"),
            _sample_synthesis_json("gemini_video", basis_notice=None),  # LLM even tries to misreport basis
        ]
    )
    item_p3 = synthesize_youtube_skill_with_fallback(
        client=client_p3,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: None,
    )
    assert item_p3 is not None
    assert item_p3.breakdown.content_basis == "metadata_only"
    assert item_p3.breakdown.fallback_reason == FALLBACK_REASON_UNAVAILABLE
    assert item_p3.breakdown.basis_notice == METADATA_ONLY_FALLBACK_NOTICE


def test_stage2_native_video_429_quota_sets_quota_fallback_reason() -> None:
    """Verify 429 / RESOURCE_EXHAUSTED degrades cleanly and sets fallback_reason containing '额度不足'."""
    cand = _make_candidate("youtube", "Quota429V01", "2026-12-29", duration_sec=1500)
    score = CandidateScore(candidate_id=cand.id, score=91, matched_goal="AI Coding 工作流", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)

    stub_client = _StubInteractionsClient(
        [
            RuntimeError("429 RESOURCE_EXHAUSTED: YouTube daily 8 hours video quota exceeded"),
            _sample_synthesis_json("metadata_only", basis_notice=METADATA_ONLY_FALLBACK_NOTICE),
        ]
    )

    item = synthesize_youtube_skill_with_fallback(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: None,
    )

    assert item is not None
    assert item.breakdown.content_basis == "metadata_only"
    assert item.breakdown.fallback_reason == FALLBACK_REASON_QUOTA
    assert "额度不足" in (item.breakdown.fallback_reason or "")
    assert item.breakdown.basis_notice == METADATA_ONLY_FALLBACK_NOTICE
    assert len(stub_client.calls) == 2


def test_stage2_disabled_native_video_leaves_fallback_reason_none() -> None:
    """Verify disabling native video in profile skips Priority 1 without marking as degraded."""
    cand = _make_candidate("youtube", "DisabledV01", "2026-12-29", duration_sec=900)
    score = CandidateScore(candidate_id=cand.id, score=85, matched_goal="RAG 实战", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=False, max_native_video_minutes=90)

    stub_client = _StubInteractionsClient([_sample_synthesis_json("transcript")])
    item = synthesize_youtube_skill_with_fallback(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: "Transcript content " * 20,
    )

    assert item is not None
    assert item.breakdown.content_basis == "transcript"
    assert item.breakdown.fallback_reason is None
    assert item.added_at is not None
    assert item.added_at.endswith("Z")
    datetime.fromisoformat(item.added_at.replace("Z", "+00:00"))
    assert len(stub_client.calls) == 1
    assert isinstance(stub_client.calls[0]["input"], str)


def test_daily_skill_added_at_backward_compat_and_sorting(tmp_path: Path) -> None:
    """Verify legacy JSON without added_at loads cleanly and sorting obeys strict latest-on-top rules."""
    legacy_item = _make_skill_item(
        "youtube",
        "LegacyItm01",
        recommended_date="2026-12-30",
        score=95,
        published_at="2026-12-18",
        added_at=None,
    )
    legacy_dict = legacy_item.model_dump(mode="json")
    legacy_dict.pop("added_at", None)
    legacy_dataset_json = json.dumps(
        {
            "updated_at": "2026-12-30T08:00:00Z",
            "min_score": 80,
            "max_daily_picks": 2,
            "lookback_days": 60,
            "total_items": 1,
            "items": [legacy_dict],
            "daily_logs": [
                {
                    "date": "2026-12-28",
                    "status": "no_match",
                    "picked_count": 0,
                    "picked_ids": [],
                    "candidates_fetched": 4,
                    "candidates_screened": 4,
                    "top_score": 72,
                    "note": "宁缺毋滥",
                    "source_warnings": [],
                }
            ],
            "recommended_dedup_keys": ["yt:LegacyItm01"],
        },
        ensure_ascii=False,
    )
    parsed_legacy = DailySkillDataset.model_validate_json(legacy_dataset_json)
    assert parsed_legacy.items[0].added_at is None

    # Construct items to verify (recommended_date desc, added_at or "" desc, score desc, published_at desc)
    item_newest_run = _make_skill_item(
        "youtube",
        "NewRunVid01",
        recommended_date="2026-12-30",
        score=86,
        published_at="2026-12-15",
        added_at="2026-12-30T10:00:00Z",
    )
    item_earlier_run_high_score = _make_skill_item(
        "youtube",
        "EarlierHi01",
        recommended_date="2026-12-30",
        score=94,
        published_at="2026-12-10",
        added_at="2026-12-30T09:00:00Z",
    )
    item_earlier_run_same_score_newer_pub = _make_skill_item(
        "youtube",
        "EarlierNp01",
        recommended_date="2026-12-30",
        score=94,
        published_at="2026-12-22",
        added_at="2026-12-30T09:00:00Z",
    )
    item_earlier_run_low_score = _make_skill_item(
        "youtube",
        "EarlierLo01",
        recommended_date="2026-12-30",
        score=88,
        published_at="2026-12-29",
        added_at="2026-12-30T09:00:00Z",
    )
    item_prev_day_late_add = _make_skill_item(
        "youtube",
        "PrevDayVi01",
        recommended_date="2026-12-29",
        score=99,
        published_at="2026-12-29",
        added_at="2026-12-30T11:00:00Z",
    )

    profile = UserProfile(min_score=80, max_daily_picks=2, lookback_days=60)
    run_log = build_daily_run_log(
        run_date="2026-12-30",
        picked_items=[item_newest_run],
        candidates_fetched=5,
        candidates_screened=5,
        top_score=94,
        min_score=80,
        succeeded_sources=4,
        source_warnings=[],
    )
    merged = merge_daily_skills_dataset(
        existing=parsed_legacy.model_copy(
            update={
                "items": [
                    item_prev_day_late_add,
                    parsed_legacy.items[0],
                    item_earlier_run_low_score,
                    item_earlier_run_high_score,
                ],
                "total_items": 4,
            }
        ),
        new_items=[item_earlier_run_same_score_newer_pub, item_newest_run],
        run_log=run_log,
        profile=profile,
        updated_at="2026-12-30T10:05:00Z",
    )

    expected_order = [
        "yt:NewRunVid01",  # 2026-12-30, added_at 10:00Z
        "yt:EarlierNp01",  # 2026-12-30, added_at 09:00Z, score 94, pub 2026-12-22
        "yt:EarlierHi01",  # 2026-12-30, added_at 09:00Z, score 94, pub 2026-12-10
        "yt:EarlierLo01",  # 2026-12-30, added_at 09:00Z, score 88
        "yt:LegacyItm01",  # 2026-12-30, added_at None, score 95
        "yt:PrevDayVi01",  # 2026-12-29
    ]
    assert [it.dedup_key for it in merged.items] == expected_order
    assert [lg.date for lg in merged.daily_logs] == ["2026-12-30", "2026-12-28"]

    # write_skills_dataset_atomic also guarantees sorted items & daily_logs
    unsorted_ds = merged.model_copy(
        update={
            "items": list(reversed(merged.items)),
            "daily_logs": [
                DailyRunLog(date="2026-12-27", status="no_match", picked_count=0),
                DailyRunLog(date="2026-12-30", status="picked", picked_count=1),
                DailyRunLog(date="2026-12-29", status="picked", picked_count=1),
            ],
        }
    )
    out_file = tmp_path / "daily_skills.json"
    write_skills_dataset_atomic(unsorted_ds, out_file)
    reloaded = DailySkillDataset.model_validate_json(out_file.read_text(encoding="utf-8"))
    assert [it.dedup_key for it in reloaded.items] == expected_order
    assert [lg.date for lg in reloaded.daily_logs] == ["2026-12-30", "2026-12-29", "2026-12-27"]


# ---------------------------------------------------------------------------
# Staged thinking_level Configuration & Env Override Tests
# ---------------------------------------------------------------------------


def _sample_screening_json(candidate_id: str, score: int = 88) -> str:
    payload = ScreeningResponse(
        evaluations=[
            CandidateScore(
                candidate_id=candidate_id,
                score=score,
                matched_goal="Agent 编排与工作流",
                reject_reason="",
            )
        ]
    )
    return json.dumps(payload.model_dump(mode="json"), ensure_ascii=False)


def test_call_gemini_structured_thinking_level_backward_compat() -> None:
    """Omitting thinking_level (None) must not pass generation_config; setting it must pass thinking_level."""
    stub_client = _StubInteractionsClient(['{"ok": true}', '{"ok": true}'])

    _call_gemini_structured(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        system_instruction="sys",
        user_prompt="hello",
        schema={"type": "object"},
    )
    assert "generation_config" not in stub_client.calls[0]

    _call_gemini_structured(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        system_instruction="sys",
        user_prompt="hello",
        schema={"type": "object"},
        thinking_level="high",
    )
    assert stub_client.calls[1]["generation_config"] == {"thinking_level": "high"}


def test_stage1_screening_uses_low_thinking_level_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    """Stage 1 screen_candidates_with_gemini must default to generation_config={'thinking_level': 'low'}."""
    monkeypatch.delenv(STAGE1_THINKING_LEVEL_ENV, raising=False)
    cand = _make_candidate("youtube", "Stage1Vid01", "2026-12-29", duration_sec=900)
    profile = UserProfile()
    stub_client = _StubInteractionsClient([_sample_screening_json(cand.id, score=90)])

    scores = screen_candidates_with_gemini(
        client=stub_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidates=[cand],
        delay_seconds=0,
    )

    assert len(scores) == 1
    assert scores[0].candidate_id == cand.id
    assert len(stub_client.calls) == 1
    assert stub_client.calls[0]["generation_config"] == {"thinking_level": "low"}


def test_stage2_all_paths_use_medium_thinking_level_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    """Stage 2 native video (incl. 400 retry), transcript, and metadata_only paths default to 'medium'."""
    monkeypatch.delenv(STAGE2_THINKING_LEVEL_ENV, raising=False)
    cand = _make_candidate("youtube", "Stage2Vid01", "2026-12-29", duration_sec=1000)
    score = CandidateScore(candidate_id=cand.id, score=91, matched_goal="MCP 实战", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)

    # 1) Native video (use_agentic=True -> 400 -> use_agentic=False retry)
    retry_client = _StubInteractionsClient(
        [
            RuntimeError("400 INVALID_ARGUMENT: Unknown field 'processing'"),
            _sample_synthesis_json("gemini_video"),
        ]
    )
    item_video = synthesize_youtube_skill_with_fallback(
        client=retry_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: None,
    )
    assert item_video is not None
    assert len(retry_client.calls) == 2
    assert retry_client.calls[0]["generation_config"] == {"thinking_level": "medium"}
    assert retry_client.calls[1]["generation_config"] == {"thinking_level": "medium"}

    # 2) Transcript fallback path (Priority 1 fails -> Priority 2 transcript)
    transcript_client = _StubInteractionsClient(
        [
            RuntimeError("503 Video stream temporarily unavailable"),
            _sample_synthesis_json("transcript"),
        ]
    )
    item_transcript = synthesize_youtube_skill_with_fallback(
        client=transcript_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: "Real transcript content " * 20,
    )
    assert item_transcript is not None
    assert item_transcript.breakdown.content_basis == "transcript"
    assert len(transcript_client.calls) == 2
    assert transcript_client.calls[0]["generation_config"] == {"thinking_level": "medium"}
    assert transcript_client.calls[1]["generation_config"] == {"thinking_level": "medium"}

    # 3) Direct metadata_only text synthesis path (e.g. Bilibili or P3 fallback)
    bili_cand = _make_candidate("bilibili", "BV1Stage2Me0", "2026-12-29", duration_sec=800)
    bili_score = CandidateScore(candidate_id=bili_cand.id, score=87, matched_goal="AI Coding", reject_reason="")
    meta_client = _StubInteractionsClient(
        [_sample_synthesis_json("metadata_only", basis_notice=METADATA_ONLY_FALLBACK_NOTICE)]
    )
    item_meta = synthesize_skill_with_gemini(
        client=meta_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=bili_cand,
        score_info=bili_score,
        recommended_date="2026-12-30",
        transcript_text=None,
    )
    assert item_meta is not None
    assert item_meta.breakdown.content_basis == "metadata_only"
    assert len(meta_client.calls) == 1
    assert meta_client.calls[0]["generation_config"] == {"thinking_level": "medium"}


def test_thinking_level_env_override_and_invalid_fallback(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify env vars override defaults (lowercased) and invalid values fall back to stage defaults."""
    cand = _make_candidate("youtube", "EnvOverrV01", "2026-12-29", duration_sec=900)
    score = CandidateScore(candidate_id=cand.id, score=89, matched_goal="Agent 编排", reject_reason="")
    profile = UserProfile(enable_native_video_understanding=True, max_native_video_minutes=90)

    # Valid overrides with mixed case and whitespace
    monkeypatch.setenv(STAGE1_THINKING_LEVEL_ENV, "  HIGH ")
    monkeypatch.setenv(STAGE2_THINKING_LEVEL_ENV, "Minimal")
    assert get_stage1_thinking_level() == "high"
    assert get_stage2_thinking_level() == "minimal"

    stage1_client = _StubInteractionsClient([_sample_screening_json(cand.id, score=89)])
    screen_candidates_with_gemini(
        client=stage1_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidates=[cand],
        delay_seconds=0,
    )
    assert stage1_client.calls[0]["generation_config"] == {"thinking_level": "high"}

    stage2_client = _StubInteractionsClient(
        [
            RuntimeError("400 INVALID_ARGUMENT: Unknown field 'processing'"),
            _sample_synthesis_json("gemini_video"),
        ]
    )
    synthesize_youtube_skill_with_fallback(
        client=stage2_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_fetcher=lambda _vid: None,
    )
    assert stage2_client.calls[0]["generation_config"] == {"thinking_level": "minimal"}
    assert stage2_client.calls[1]["generation_config"] == {"thinking_level": "minimal"}

    # Invalid values must log a warning and fall back to defaults ("low" / "medium")
    monkeypatch.setenv(STAGE1_THINKING_LEVEL_ENV, "ultra")
    monkeypatch.setenv(STAGE2_THINKING_LEVEL_ENV, "turbo")
    with caplog.at_level("WARNING"):
        assert get_stage1_thinking_level() == "low"
        assert get_stage2_thinking_level() == "medium"
    assert STAGE1_THINKING_LEVEL_ENV in caplog.text
    assert STAGE2_THINKING_LEVEL_ENV in caplog.text

    fallback_s1_client = _StubInteractionsClient([_sample_screening_json(cand.id, score=85)])
    screen_candidates_with_gemini(
        client=fallback_s1_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidates=[cand],
        delay_seconds=0,
    )
    assert fallback_s1_client.calls[0]["generation_config"] == {"thinking_level": "low"}

    fallback_s2_client = _StubInteractionsClient([_sample_synthesis_json("transcript")])
    synthesize_skill_with_gemini(
        client=fallback_s2_client,  # type: ignore[arg-type]
        model_name="gemini-3.5-flash-lite",
        profile=profile,
        candidate=cand,
        score_info=score,
        recommended_date="2026-12-30",
        transcript_text="Transcript text " * 20,
    )
    assert fallback_s2_client.calls[0]["generation_config"] == {"thinking_level": "medium"}

    # Empty / whitespace-only values also fall back silently to defaults
    monkeypatch.setenv(STAGE1_THINKING_LEVEL_ENV, "   ")
    monkeypatch.setenv(STAGE2_THINKING_LEVEL_ENV, "")
    assert get_stage1_thinking_level() == "low"
    assert get_stage2_thinking_level() == "medium"
