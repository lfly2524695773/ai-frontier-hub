"""Unit tests for the Daily AI Skill (每日 AI 实战精选) two-stage funnel pipeline."""

from __future__ import annotations

import asyncio
from datetime import date
from pathlib import Path

import httpx
import pytest
from pydantic import ValidationError

from fetch_daily_skills import (
    DEFAULT_PROFILE_PATH,
    DEFAULT_SOURCES_PATH,
    build_daily_run_log,
    compute_video_dedup_key,
    deduplicate_video_candidates,
    fetch_bilibili_up,
    format_duration,
    load_profile,
    load_video_sources,
    make_skill_item_id,
    merge_daily_skills_dataset,
    parse_duration_str,
    select_winners,
    sign_wbi_params,
    write_skills_dataset_atomic,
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


def test_real_yaml_configs_load_cleanly() -> None:
    profile = load_profile(DEFAULT_PROFILE_PATH)
    assert profile.min_score == 80
    assert profile.max_daily_picks == 2
    assert profile.lookback_days == 60
    assert len(profile.focus_topics) >= 3

    defaults, sources = load_video_sources(DEFAULT_SOURCES_PATH)
    assert defaults.min_duration_sec == 300
    assert len(sources) >= 3
    assert any(s.type == "youtube_channel" for s in sources)
    assert any(s.type == "bilibili_up" for s in sources)
