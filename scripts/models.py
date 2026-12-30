"""Pydantic v2 data models for the AI Frontier Hub pipeline."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

CategoryType = Literal["paper", "release", "opensource", "engineering"]
SourceType = Literal["hf_papers", "rss", "github_search"]


class SourceConfig(BaseModel):
    """Single source definition loaded from sources.yaml."""

    name: str
    type: SourceType
    url: str
    default_category: CategoryType
    max_items: int = Field(default=8, ge=1, le=50)
    enabled: bool = True
    query: str | None = None


class SourcesFile(BaseModel):
    """Root structure of sources.yaml."""

    sources: list[SourceConfig]


class RawCandidate(BaseModel):
    """Normalized raw entry fetched from an upstream RSS feed or public API."""

    id: str
    dedup_key: str
    title_orig: str
    url: str
    source: str
    default_category: CategoryType
    published_at: str
    raw_summary: str = ""

    @field_validator("published_at")
    @classmethod
    def validate_iso_date(cls, value: str) -> str:
        date.fromisoformat(value)
        return value


class RefinedDigest(BaseModel):
    """Structured Chinese digest schema returned by Gemini Interactions API."""

    title_zh: str = Field(
        ...,
        min_length=4,
        max_length=120,
        description="准确、凝练、专业自然的中文标题",
    )
    tldr: list[str] = Field(
        ...,
        min_length=3,
        max_length=3,
        description="恰好 3 条核心要点：第 1 条说明解决的问题，第 2 条说明核心方法或架构创新，第 3 条说明实验结果或工程落地意义",
    )
    why_it_matters: str = Field(
        ...,
        min_length=8,
        max_length=240,
        description="一句话说明这篇内容对 AI 工程师或研究者的学习价值与推荐理由",
    )
    tags: list[str] = Field(
        ...,
        min_length=2,
        max_length=5,
        description="2 到 5 个核心技术术语、框架或模型名称标签（优先保留英文专有名词，如 Transformer、MoE、Agent、vLLM）",
    )
    category: CategoryType = Field(
        ...,
        description="自动分类：paper（学术论文）、release（大厂模型或产品发布）、opensource（开源框架或工具项目）、engineering（工程实践与架构博客）",
    )


class FeedItem(BaseModel):
    """Public JSON item consumed by the static frontend (PRD 4.1)."""

    id: str = Field(..., min_length=6, max_length=64)
    title_zh: str = Field(..., min_length=2)
    title_orig: str = Field(..., min_length=1)
    url: str = Field(..., min_length=8)
    source: str = Field(..., min_length=1)
    category: CategoryType
    published_at: str
    fetched_at: str | None = None
    tldr: list[str] = Field(..., min_length=1, max_length=5)
    why_it_matters: str = Field(..., min_length=2)
    tags: list[str] = Field(default_factory=list)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        cleaned = value.strip()
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError(f"Invalid http(s) URL: {value!r}")
        return cleaned

    @field_validator("published_at")
    @classmethod
    def validate_published_at(cls, value: str) -> str:
        date.fromisoformat(value)
        return value


class FeedDataset(BaseModel):
    """Top-level data.json schema (PRD 4.1)."""

    updated_at: str
    total_count: int = Field(..., ge=0)
    items: list[FeedItem] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_count_matches(self) -> FeedDataset:
        if self.total_count != len(self.items):
            raise ValueError(
                f"total_count ({self.total_count}) does not match len(items) ({len(self.items)})"
            )
        return self
