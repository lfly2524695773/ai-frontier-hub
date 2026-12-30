"""Unit tests for the Daily AI Skill (每日 AI 实战精选) two-stage funnel pipeline."""

from __future__ import annotations

import asyncio
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
import yaml
from pydantic import ValidationError

from fetch_daily_skills import (
    DEFAULT_PROFILE_PATH,
    DEFAULT_SOURCES_PATH,
    build_daily_run_log,
    compute_video_dedup_key,
    deduplicate_video_candidates,
    fetch_all_video_sources,
    fetch_bilibili_up,
    fetch_youtube_channels_via_api,
    fetch_youtube_videos_details_api,
    format_duration,
    load_profile,
    load_video_sources,
    make_skill_item_id,
    merge_daily_skills_dataset,
    parse_duration_str,
    parse_iso8601_duration,
    select_winners,
    sign_wbi_params,
    write_skills_dataset_atomic,
    youtube_channel_id_to_uploads_playlist_id,
)
from skill_models import (
    METADATA_ONLY_FALLBACK_NOTICE,
    CandidateScore,
    DailySkillDataset,
    DailySkillItem,
    RawVideoCandidate,
    SkillBreakdown,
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
        published_at="2026-12-20",
        recommended_date=recommended_date,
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
    assert profile.min_score == 80
    assert profile.max_daily_picks == 2
    assert profile.lookback_days == 60
    assert len(profile.focus_topics) >= 3

    defaults, enabled_sources = load_video_sources(DEFAULT_SOURCES_PATH)
    assert defaults.min_duration_sec == 300
    assert len(enabled_sources) == 4
    assert all(s.type == "youtube_channel" for s in enabled_sources)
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
