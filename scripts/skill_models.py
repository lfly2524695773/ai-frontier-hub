"""Pydantic v2 data models for the Daily AI Skill (每日 AI 实战精选) pipeline."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

SkillPlatform = Literal["youtube", "bilibili"]
VideoSourceType = Literal["youtube_channel", "bilibili_up"]
ContentBasis = Literal["gemini_video", "transcript", "metadata_only"]
DailyRunStatus = Literal["picked", "no_match", "no_candidates", "fetch_error"]

METADATA_ONLY_FALLBACK_NOTICE = "仅基于标题与简介大纲整理，完整实操细节请查看原视频"
FALLBACK_REASON_QUOTA = "Gemini 原生视频额度不足，已自动降级"
FALLBACK_REASON_DURATION = "视频超过原生解析时长上限，已自动降级"
FALLBACK_REASON_UNAVAILABLE = "Gemini 原生视频解析暂不可用，已自动降级"


class UserProfile(BaseModel):
    """Personal learning profile loaded from scripts/profile.yaml."""

    current_stack: list[str] = Field(default_factory=list)
    focus_topics: list[str] = Field(default_factory=list)
    mastered_or_ignore: list[str] = Field(default_factory=list)
    min_score: int = Field(default=80, ge=0, le=100)
    max_daily_picks: int = Field(default=2, ge=0, le=10)
    lookback_days: int = Field(default=60, ge=1, le=365)
    enable_native_video_understanding: bool = Field(default=True)
    max_native_video_minutes: int = Field(default=90, ge=1, le=1440)


class VideoSourceDefaults(BaseModel):
    """Global defaults for video_sources.yaml."""

    min_duration_sec: int = Field(default=300, ge=0, le=36000)
    max_items_per_source: int = Field(default=15, ge=1, le=50)


class VideoSourceConfig(BaseModel):
    """Single creator source definition loaded from scripts/video_sources.yaml."""

    name: str = Field(..., min_length=1)
    type: VideoSourceType
    channel_id: str | None = None
    uid: str | None = None
    min_duration_sec: int | None = Field(default=None, ge=0, le=36000)
    max_items: int | None = Field(default=None, ge=1, le=50)
    enabled: bool = True
    note: str = ""

    @model_validator(mode="after")
    def validate_source_identifier(self) -> VideoSourceConfig:
        if self.type == "youtube_channel":
            if not self.channel_id or not self.channel_id.strip():
                raise ValueError(f"YouTube source '{self.name}' must define channel_id")
            self.channel_id = self.channel_id.strip()
        elif self.type == "bilibili_up":
            if not self.uid or not str(self.uid).strip().isdigit():
                raise ValueError(f"Bilibili source '{self.name}' must define numeric uid")
            self.uid = str(self.uid).strip()
        return self


class VideoSourcesFile(BaseModel):
    """Root structure of scripts/video_sources.yaml."""

    defaults: VideoSourceDefaults = Field(default_factory=VideoSourceDefaults)
    sources: list[VideoSourceConfig] = Field(default_factory=list)


class RawVideoCandidate(BaseModel):
    """Normalized video entry fetched from YouTube RSS or Bilibili WBI API."""

    id: str = Field(..., min_length=6, max_length=64)
    dedup_key: str = Field(..., min_length=4)
    platform: SkillPlatform
    video_id: str = Field(..., min_length=2)
    creator: str = Field(..., min_length=1)
    title_orig: str = Field(..., min_length=1)
    description: str = ""
    url: str = Field(..., min_length=8)
    published_at: str
    duration_sec: int | None = Field(default=None, ge=0)
    duration_str: str = "未知时长"
    views: int | None = Field(default=None, ge=0)
    likes: int | None = Field(default=None, ge=0)
    chapters: list[str] = Field(default_factory=list)

    @field_validator("published_at")
    @classmethod
    def validate_published_at(cls, value: str) -> str:
        date.fromisoformat(value)
        return value

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        cleaned = value.strip()
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError(f"Invalid http(s) URL: {value!r}")
        return cleaned


class CandidateScore(BaseModel):
    """Stage 1 screening score for a single video candidate."""

    candidate_id: str = Field(..., min_length=6, max_length=64)
    score: int = Field(..., ge=0, le=100, description="综合匹配与含金量打分（0~100）")
    matched_goal: str = Field(
        ...,
        min_length=1,
        max_length=120,
        description="命中的个人学习方向，未命中时填“未命中核心方向”",
    )
    reject_reason: str = Field(
        default="",
        max_length=240,
        description="若分数低于及格线，简明说明淘汰原因；达标可留空",
    )


class ScreeningResponse(BaseModel):
    """Stage 1 Gemini structured output schema for batch candidate scoring."""

    evaluations: list[CandidateScore] = Field(default_factory=list)


class SkillBreakdown(BaseModel):
    """Zone B (collapsed by default): 3-minute practical breakdown."""

    content_basis: ContentBasis = Field(
        ...,
        description="提炼依据：gemini_video（基于 Gemini 原生视频理解）、transcript（基于真实字幕）或 metadata_only（仅基于标题与简介/分P大纲）",
    )
    basis_notice: str | None = Field(
        default=None,
        max_length=200,
        description="当 content_basis 为 metadata_only 时的明确防幻觉提示",
    )
    fallback_reason: str | None = Field(
        default=None,
        max_length=200,
        description="当 Gemini 原生视频理解触发降级到字幕或简介大纲时的中文原因说明；未降级时为 None",
    )
    core_workflow: list[str] = Field(
        default_factory=list,
        max_length=6,
        description="核心实操技巧或步骤；若仅基于简短简介且信息不足，严禁脑补，可留空或仅保留简介明确提及的大纲",
    )
    key_takeaways: list[str] = Field(
        default_factory=list,
        max_length=6,
        description="关键工具、Prompt 思路、架构要点或避坑建议",
    )
    prerequisites: list[str] = Field(
        default_factory=list,
        max_length=5,
        description="学习或复现所需的前置知识或环境准备",
    )

    @model_validator(mode="after")
    def enforce_metadata_only_notice(self) -> SkillBreakdown:
        if self.content_basis == "metadata_only":
            if not self.basis_notice or not self.basis_notice.strip():
                self.basis_notice = METADATA_ONLY_FALLBACK_NOTICE
            else:
                self.basis_notice = self.basis_notice.strip()
        elif self.basis_notice is not None:
            cleaned = self.basis_notice.strip()
            self.basis_notice = cleaned or None

        if self.content_basis == "gemini_video":
            self.fallback_reason = None
        elif self.fallback_reason is not None:
            cleaned_reason = self.fallback_reason.strip()
            self.fallback_reason = cleaned_reason or None
        return self


class SkillSynthesisOutput(BaseModel):
    """Stage 2 Gemini structured output schema generating both Zone A and Zone B."""

    title_zh: str = Field(
        ...,
        min_length=4,
        max_length=120,
        description="凝练、专业自然的中文标题，保留必要英文专有名词",
    )
    why_for_you: str = Field(
        ...,
        min_length=8,
        max_length=260,
        description="结合用户个人画像，说明为什么现在值得花时间看这个视频",
    )
    highlights: list[str] = Field(
        ...,
        min_length=3,
        max_length=3,
        description="恰好 3 条核心看点，信息密度高、不水字数",
    )
    tags: list[str] = Field(
        ...,
        min_length=2,
        max_length=5,
        description="2 到 5 个核心技术标签（如 Agent、MCP、Claude Code、RAG）",
    )
    content_basis: ContentBasis
    basis_notice: str | None = Field(default=None, max_length=200)
    core_workflow: list[str] = Field(default_factory=list, max_length=6)
    key_takeaways: list[str] = Field(default_factory=list, max_length=6)
    prerequisites: list[str] = Field(default_factory=list, max_length=5)


class DailySkillItem(BaseModel):
    """Single recommended video item stored in web/public/data/daily_skills.json."""

    id: str = Field(..., min_length=6, max_length=64)
    dedup_key: str = Field(..., min_length=4)
    platform: SkillPlatform
    creator: str = Field(..., min_length=1)
    title_zh: str = Field(..., min_length=2)
    title_orig: str = Field(..., min_length=1)
    why_for_you: str = Field(..., min_length=4)
    highlights: list[str] = Field(..., min_length=3, max_length=3)
    tags: list[str] = Field(..., min_length=2, max_length=5)
    duration_sec: int | None = Field(default=None, ge=0)
    duration_str: str = Field(..., min_length=1)
    published_at: str
    recommended_date: str
    added_at: str | None = None
    score: int = Field(..., ge=0, le=100)
    matched_goal: str = Field(default="", max_length=160)
    url: str = Field(..., min_length=8)
    breakdown: SkillBreakdown

    @field_validator("published_at", "recommended_date")
    @classmethod
    def validate_iso_dates(cls, value: str) -> str:
        date.fromisoformat(value)
        return value

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        cleaned = value.strip()
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError(f"Invalid http(s) URL: {value!r}")
        return cleaned


class DailyRunLog(BaseModel):
    """Per-day execution record (including 0-pick '宁缺毋滥' days)."""

    date: str
    status: DailyRunStatus
    picked_count: int = Field(..., ge=0)
    picked_ids: list[str] = Field(default_factory=list)
    candidates_fetched: int = Field(default=0, ge=0)
    candidates_screened: int = Field(default=0, ge=0)
    top_score: int | None = Field(default=None, ge=0, le=100)
    note: str = ""
    source_warnings: list[str] = Field(default_factory=list)

    @field_validator("date")
    @classmethod
    def validate_date(cls, value: str) -> str:
        date.fromisoformat(value)
        return value


class DailySkillDataset(BaseModel):
    """Top-level schema for web/public/data/daily_skills.json."""

    updated_at: str
    min_score: int = Field(default=80, ge=0, le=100)
    max_daily_picks: int = Field(default=2, ge=0, le=10)
    lookback_days: int = Field(default=60, ge=1, le=365)
    total_items: int = Field(..., ge=0)
    items: list[DailySkillItem] = Field(default_factory=list)
    daily_logs: list[DailyRunLog] = Field(default_factory=list)
    recommended_dedup_keys: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_integrity(self) -> DailySkillDataset:
        if self.total_items != len(self.items):
            raise ValueError(
                f"total_items ({self.total_items}) does not match len(items) ({len(self.items)})"
            )
        return self
