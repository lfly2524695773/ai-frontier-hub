#!/usr/bin/env python3
"""Daily AI Skill (每日 AI 实战精选) two-stage funnel fetcher & Gemini synthesizer.

Pipeline overview:
1. Fetch recent videos from whitelisted YouTube channels and Bilibili UP accounts:
   - YouTube: automatically uses Official YouTube Data API v3 (`playlistItems` + batched
     `videos.list`) when `YOUTUBE_API_KEY` is configured (put in gitignored `scripts/.env`
     for local runs, or GitHub Actions Secrets in CI); falls back to Atom RSS when unset.
   - Bilibili: lightweight cookie-less WBI signing with strict per-source fault isolation
     so Bilibili risk-control (-352/-412) never aborts the run.
2. Deduplicate against permanent historical `recommended_dedup_keys` in
   `web/public/data/daily_skills.json` and filter by `lookback_days` & `min_duration_sec`.
3. Stage 1 (Gemini Screening): Score candidates against `scripts/profile.yaml` (0~100).
   Enforce strict quality bar (`score >= min_score`) and keep top 0~max_daily_picks.
4. Stage 2 (A + B Dual-Layer Synthesis): Only for the 0~2 winners:
   - YouTube (3-tier priority):
     1) Gemini native YouTube URL video understanding (`content_basis="gemini_video"`),
        guarded by `enable_native_video_understanding` and `max_native_video_minutes`,
        with automatic 400 retry without `processing="agentic"`.
     2) Fallback to `youtube-transcript-api` (`content_basis="transcript"`).
     3) Final fallback to title/description/chapters (`content_basis="metadata_only"`).
   - Bilibili: synthesize strictly from title, description & multi-P chapters,
     enforcing `content_basis="metadata_only"` anti-hallucination guarantees.
5. Atomically write `web/public/data/daily_skills.json` via `.tmp -> os.replace()`.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import html
import json
import logging
import os
import re
import time
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Literal
from urllib.parse import parse_qs, urlencode, urlparse

import feedparser
import httpx
import yaml
from dotenv import load_dotenv
from google import genai

from skill_models import (
    FALLBACK_REASON_DURATION,
    FALLBACK_REASON_QUOTA,
    FALLBACK_REASON_UNAVAILABLE,
    METADATA_ONLY_FALLBACK_NOTICE,
    CandidateScore,
    ContentBasis,
    DailyRunLog,
    DailyRunStatus,
    DailySkillDataset,
    DailySkillItem,
    RawVideoCandidate,
    ScreeningResponse,
    SkillBreakdown,
    SkillPlatform,
    SkillSynthesisOutput,
    UserProfile,
    VideoSourceConfig,
    VideoSourceDefaults,
    VideoSourcesFile,
)

SCRIPTS_DIR = Path(__file__).resolve().parent
DEFAULT_PROFILE_PATH = SCRIPTS_DIR / "profile.yaml"
DEFAULT_SOURCES_PATH = SCRIPTS_DIR / "video_sources.yaml"
DEFAULT_OUTPUT_PATH = SCRIPTS_DIR.parent / "web" / "public" / "data" / "daily_skills.json"

BEIJING_TZ = timezone(timedelta(hours=8))

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)
RSS_USER_AGENT = "ai-frontier-hub-daily-skills/1.0 (+https://node.lfly520.top)"

ThinkingLevel = Literal["minimal", "low", "medium", "high"]
VALID_THINKING_LEVELS: tuple[ThinkingLevel, ...] = ("minimal", "low", "medium", "high")
DEFAULT_STAGE1_THINKING_LEVEL: ThinkingLevel = "low"
DEFAULT_STAGE2_THINKING_LEVEL: ThinkingLevel = "medium"
STAGE1_THINKING_LEVEL_ENV = "DAILY_SKILLS_STAGE1_THINKING_LEVEL"
STAGE2_THINKING_LEVEL_ENV = "DAILY_SKILLS_STAGE2_THINKING_LEVEL"

# Standard Bilibili WBI mixin key permutation table
MIXIN_KEY_ENC_TAB: tuple[int, ...] = (
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
)
WBI_FILTER_RE = re.compile(r"[!'()*]")
BILIBILI_RISK_CODES = {-352, -412, -401, -403, -799}

YOUTUBE_DATA_API_BASE = "https://www.googleapis.com/youtube/v3"
YOUTUBE_API_VIDEOS_BATCH_SIZE = 50
ISO8601_DURATION_RE = re.compile(
    r"^P(?:(?P<days>\d+)D)?(?:T(?:(?P<hours>\d+)H)?(?:(?P<minutes>\d+)M)?(?:(?P<seconds>\d+)S)?)?$",
    re.IGNORECASE,
)
API_KEY_PARAM_RE = re.compile(r"([?&]key=)[^&\s'\"\\]+", re.IGNORECASE)

YT_VIDEO_ID_RE = re.compile(
    r"(?:v=|youtu\.be/|youtube\.com/(?:embed|shorts|live)/)([0-9A-Za-z_-]{11})"
)
YT_LENGTH_SECONDS_RE = re.compile(r'"lengthSeconds"\s*:\s*"(\d+)"')
YT_SHORT_DESC_RE = re.compile(r'"shortDescription"\s*:\s*"((?:\\.|[^"\\])*)"')
BILI_BVID_RE = re.compile(r"(BV[0-9A-Za-z]{10})")
HTML_TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")

STAGE1_SYSTEM_INSTRUCTION = """你是一位严格、挑剔的 AI 工程学习顾问，正在根据用户的个人技术画像（profile.yaml）从候选视频中执行“宁缺毋滥”的初筛打分。

评分标准（0~100 分）：
- 90~100 分：硬核实战、深度工程/Agent/AI Coding/MCP/工作流拆解，精准命中用户的 focus_topics，实操含金量极高且无水分。
- 80~89 分：高质量实操教程或架构分析，明显贴合 focus_topics，能直接转化为工程能力或工作流提升。
- 60~79 分：泛泛而谈、偏概念介绍、与用户近期焦点相关性一般，或属于用户已掌握的基础内容。
- 0~59 分：明显命中 mastered_or_ignore（入门 101、标题党、焦虑营销、纯新闻速报、无实操干货、短视频/广告）。

严格规则：
1. 坚持宁缺毋滥：不要为了凑数而强行打高分；如果不达标，请如实打 <80 分并写明简短 reject_reason。
2. 必须覆盖输入中给出的每一个 candidate_id，不得遗漏或编造不存在的 candidate_id。
3. matched_goal 简明写出命中的用户学习方向；未命中时写“未命中核心方向”。
4. 输出必须严格符合给定 JSON Schema。"""

STAGE2_SYSTEM_INSTRUCTION = """你是一位资深 AI 工程实战导师，正在为用户生成「每日 AI 实战精选」的 A 区轻量导览与 B 区 3 分钟实战拆解。

严格规则与反幻觉红线：
1. A 区（默认展示）：
   - title_zh：凝练、专业自然的中文标题，保留核心英文专有名词（如 MCP、Agent、Claude Code、RAG）。
   - why_for_you：结合用户个人画像（当前技术栈与重点方向），用 1~2 句话说明“为什么现在值得花时间看”。
   - highlights：必须恰好 3 条高信息密度核心看点，避免空话套话。
   - tags：2~5 个精准技术标签。
2. B 区（默认折叠，3 分钟实战拆解）：
   - 你会收到明确的 content_basis 标记（`gemini_video`、`transcript` 或 `metadata_only`），必须原样遵守，不得擅自篡改。
   - 当 content_basis 为 `gemini_video` 时：严格基于真实视频内容（语音讲解、屏幕演示画面、关键代码/Prompt/工作流）提炼 core_workflow（核心实操技巧/步骤）、key_takeaways（关键工具/Prompt/架构要点）、prerequisites（前置知识），并可在关键步骤或要点中顺带标注关键时间点（`MM:SS`，超过 1 小时用 `H:MM:SS`，如 `04:20`、`1:02:15`）。
   - 当 content_basis 为 `transcript` 时：严格基于提供的真实字幕内容提炼 core_workflow（核心实操技巧/步骤）、key_takeaways（关键工具/Prompt/架构要点）、prerequisites（前置知识）。
   - 当 content_basis 为 `metadata_only` 时：**绝对禁止脑补或捏造未在标题、简介、分 P 章节中出现的具体操作步骤、命令、参数或代码细节！**
     - 必须在 basis_notice 中明确写出：“仅基于标题与简介大纲整理，完整实操细节请查看原视频”。
     - 如果简介/分 P 信息较少，core_workflow 可以仅列出简介明确提及的主题大纲，甚至留空数组 `[]`，切勿为了填满而编造步骤。
3. 输出必须严格符合给定 JSON Schema。"""

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("daily-skills")


def clean_text(raw: str, max_len: int = 2000) -> str:
    """Strip HTML tags, unescape entities, collapse whitespace, and truncate."""
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    no_tags = HTML_TAG_RE.sub(" ", unescaped)
    collapsed = WHITESPACE_RE.sub(" ", no_tags).strip()
    if len(collapsed) > max_len:
        return collapsed[:max_len].rstrip() + "..."
    return collapsed


def clean_multiline_text(raw: str, max_len: int = 3000) -> str:
    """Clean description text while preserving line breaks (useful for YouTube chapter timestamps)."""
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    no_tags = HTML_TAG_RE.sub(" ", unescaped)
    cleaned_lines: list[str] = []
    prev_blank = False
    for line in no_tags.splitlines():
        normalized = re.sub(r"[ \t\r\f\v]+", " ", line).strip()
        if not normalized:
            if cleaned_lines and not prev_blank:
                cleaned_lines.append("")
                prev_blank = True
            continue
        cleaned_lines.append(normalized)
        prev_blank = False
    result = "\n".join(cleaned_lines).strip()
    if len(result) > max_len:
        return result[:max_len].rstrip() + "..."
    return result


def _redact_secret(text: str, secret: str | None = None) -> str:
    """Strip API keys from error messages or URLs before logging/storing warnings."""
    redacted = API_KEY_PARAM_RE.sub(r"\1***", text)
    if secret:
        redacted = redacted.replace(secret, "***")
    return redacted


def _parse_optional_non_negative_int(raw: Any) -> int | None:
    if isinstance(raw, bool) or raw is None:
        return None
    if isinstance(raw, int):
        return raw if raw >= 0 else None
    text = str(raw).strip()
    return int(text) if text.isdigit() else None


def strip_json_fence(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def today_beijing_date() -> date:
    """Return current date in Beijing Time (UTC+8) to align with the 00:00 CST cron."""
    return datetime.now(BEIJING_TZ).date()


def parse_to_iso_date(raw_value: Any, fallback_today: date | None = None) -> str:
    """Normalize timestamps, struct_time, ISO strings, or RFC-2822 strings to YYYY-MM-DD."""
    fallback = fallback_today or today_beijing_date()
    if raw_value is None:
        return fallback.isoformat()

    if isinstance(raw_value, (int, float)) and raw_value > 0:
        return datetime.fromtimestamp(raw_value, tz=BEIJING_TZ).date().isoformat()

    if isinstance(raw_value, time.struct_time):
        return date(raw_value.tm_year, raw_value.tm_mon, raw_value.tm_mday).isoformat()

    if isinstance(raw_value, str):
        text = raw_value.strip()
        if not text:
            return fallback.isoformat()
        try:
            return date.fromisoformat(text[:10]).isoformat()
        except ValueError:
            pass
        try:
            return datetime.fromisoformat(text.replace("Z", "+00:00")).date().isoformat()
        except ValueError:
            pass
        try:
            return parsedate_to_datetime(text).date().isoformat()
        except (TypeError, ValueError):
            pass

    return fallback.isoformat()


def format_duration(seconds: int | None) -> str:
    """Format duration in seconds into MM:SS or H:MM:SS."""
    if seconds is None or seconds < 0:
        return "未知时长"
    hours, rem = divmod(int(seconds), 3600)
    minutes, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def parse_duration_str(raw: str | int | None) -> int | None:
    """Parse Bilibili 'MM:SS' or 'HH:MM:SS' or integer seconds into int seconds."""
    if raw is None:
        return None
    if isinstance(raw, int):
        return raw if raw >= 0 else None
    text = str(raw).strip()
    if not text:
        return None
    if text.isdigit():
        return int(text)
    parts = text.split(":")
    if not all(part.isdigit() for part in parts):
        return None
    nums = [int(part) for part in parts]
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    if len(nums) == 3:
        return nums[0] * 3600 + nums[1] * 60 + nums[2]
    return None


def parse_iso8601_duration(raw: str | None) -> int | None:
    """Parse YouTube Data API v3 ISO-8601 duration (e.g. PT1H12M30S, PT14M5S, PT45S, PT0S) into seconds."""
    if raw is None or not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    match = ISO8601_DURATION_RE.fullmatch(text)
    if not match:
        return None
    days_s, hours_s, minutes_s, seconds_s = (
        match.group("days"),
        match.group("hours"),
        match.group("minutes"),
        match.group("seconds"),
    )
    if days_s is None and hours_s is None and minutes_s is None and seconds_s is None:
        return None
    days = int(days_s) if days_s is not None else 0
    hours = int(hours_s) if hours_s is not None else 0
    minutes = int(minutes_s) if minutes_s is not None else 0
    seconds = int(seconds_s) if seconds_s is not None else 0
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def youtube_channel_id_to_uploads_playlist_id(channel_id: str) -> str:
    """Convert a YouTube channel ID (UC...) into its canonical uploads playlist ID (UU...)."""
    cleaned = channel_id.strip()
    if cleaned.startswith("UC") and len(cleaned) > 2:
        return "UU" + cleaned[2:]
    if cleaned.startswith("UU") and len(cleaned) > 2:
        return cleaned
    raise ValueError(f"Invalid YouTube channel_id (expected 'UC...' prefix): {channel_id!r}")


def normalize_youtube_video_id(raw: str) -> str | None:
    """Extract canonical 11-char YouTube video_id from ID or URL."""
    cleaned = raw.strip()
    if not cleaned:
        return None
    if re.fullmatch(r"[0-9A-Za-z_-]{11}", cleaned):
        return cleaned
    match = YT_VIDEO_ID_RE.search(cleaned)
    if match:
        return match.group(1)
    parsed = urlparse(cleaned)
    qs = parse_qs(parsed.query)
    if "v" in qs and qs["v"]:
        candidate = qs["v"][0].strip()
        if re.fullmatch(r"[0-9A-Za-z_-]{11}", candidate):
            return candidate
    return None


def normalize_bilibili_bvid(raw: str) -> str | None:
    """Extract case-sensitive Bilibili BVID from raw ID or URL."""
    cleaned = raw.strip()
    if not cleaned:
        return None
    match = BILI_BVID_RE.search(cleaned)
    return match.group(1) if match else None


def compute_video_dedup_key(platform: SkillPlatform, raw_id_or_url: str) -> str:
    """Compute canonical deduplication key: yt:<video_id> or bili:<bvid>."""
    if platform == "youtube":
        vid = normalize_youtube_video_id(raw_id_or_url)
        if not vid:
            raise ValueError(f"Unable to normalize YouTube video ID from: {raw_id_or_url!r}")
        return f"yt:{vid}"
    if platform == "bilibili":
        bvid = normalize_bilibili_bvid(raw_id_or_url)
        if not bvid:
            raise ValueError(f"Unable to normalize Bilibili BVID from: {raw_id_or_url!r}")
        return f"bili:{bvid}"
    raise ValueError(f"Unsupported platform: {platform!r}")


def make_skill_item_id(dedup_key: str) -> str:
    """Deterministic 12-char SHA-256 hex ID."""
    return hashlib.sha256(dedup_key.encode("utf-8")).hexdigest()[:12]


# ---------------------------------------------------------------------------
# Bilibili WBI Signing (Zero-Cookie Lightweight Implementation)
# ---------------------------------------------------------------------------


def get_wbi_mixin_key(img_key: str, sub_key: str) -> str:
    """Derive 32-char WBI mixin key from img_key and sub_key."""
    orig = img_key + sub_key
    return "".join(orig[i] for i in MIXIN_KEY_ENC_TAB if i < len(orig))[:32]


def sign_wbi_params(params: dict[str, Any], img_key: str, sub_key: str, wts: int | None = None) -> dict[str, str]:
    """Attach `wts` and MD5 `w_rid` signature to Bilibili WBI query parameters."""
    mixin_key = get_wbi_mixin_key(img_key, sub_key)
    signed: dict[str, str] = {}
    for key, value in params.items():
        filtered_val = WBI_FILTER_RE.sub("", str(value))
        signed[str(key)] = filtered_val
    signed["wts"] = str(int(wts if wts is not None else time.time()))
    sorted_items = sorted(signed.items(), key=lambda kv: kv[0])
    query_str = urlencode(sorted_items)
    w_rid = hashlib.md5((query_str + mixin_key).encode("utf-8")).hexdigest()
    signed["w_rid"] = w_rid
    return signed


def _extract_wbi_key_from_url(url: str) -> str:
    filename = url.rsplit("/", 1)[-1]
    return filename.split(".", 1)[0]


async def bootstrap_bilibili_wbi(client: httpx.AsyncClient) -> tuple[str, str]:
    """Acquire buvid3/buvid4 fingerprint cookies (via spi) and WBI img/sub keys (via nav)."""
    headers = {
        "User-Agent": BROWSER_USER_AGENT,
        "Referer": "https://www.bilibili.com/",
        "Origin": "https://www.bilibili.com",
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }
    # Step 1: Fetch spi to populate buvid3/buvid4 cookies (reduces -352 risk control)
    try:
        spi_resp = await client.get("https://api.bilibili.com/x/frontend/finger/spi", headers=headers)
        if spi_resp.status_code == 200:
            spi_json = spi_resp.json()
            spi_data = spi_json.get("data") or {}
            b3 = spi_data.get("b_3")
            b4 = spi_data.get("b_4")
            if b3:
                client.cookies.set("buvid3", str(b3), domain=".bilibili.com")
            if b4:
                client.cookies.set("buvid4", str(b4), domain=".bilibili.com")
    except Exception as exc:
        logger.debug("Bilibili spi fingerprint bootstrap skipped: %s", exc)

    # Step 2: Fetch WBI img_url & sub_url from /x/web-interface/nav
    nav_resp = await client.get("https://api.bilibili.com/x/web-interface/nav", headers=headers)
    nav_resp.raise_for_status()
    nav_json = nav_resp.json()
    wbi_img = (nav_json.get("data") or {}).get("wbi_img") or {}
    img_url = str(wbi_img.get("img_url") or "")
    sub_url = str(wbi_img.get("sub_url") or "")
    if not img_url or not sub_url:
        raise RuntimeError(f"Missing WBI keys in Bilibili nav response (code={nav_json.get('code')})")
    return _extract_wbi_key_from_url(img_url), _extract_wbi_key_from_url(sub_url)


async def fetch_bilibili_up(
    client: httpx.AsyncClient,
    source: VideoSourceConfig,
    defaults: VideoSourceDefaults,
    lookback_days: int,
    today: date,
    wbi_keys: tuple[str, str] | None = None,
) -> tuple[list[RawVideoCandidate], str | None]:
    """Fetch recent videos for one Bilibili UP with risk-control isolation (-352/-412)."""
    assert source.uid is not None
    min_duration = source.min_duration_sec if source.min_duration_sec is not None else defaults.min_duration_sec
    max_items = source.max_items if source.max_items is not None else defaults.max_items_per_source
    cutoff = today - timedelta(days=lookback_days)

    headers = {
        "User-Agent": BROWSER_USER_AGENT,
        "Referer": f"https://space.bilibili.com/{source.uid}/video",
        "Origin": "https://space.bilibili.com",
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }

    keys = wbi_keys
    last_warning: str | None = None

    for attempt in range(2):
        try:
            if keys is None or attempt > 0:
                keys = await bootstrap_bilibili_wbi(client)
            img_key, sub_key = keys
            raw_params = {
                "mid": source.uid,
                "ps": str(min(30, max(10, max_items))),
                "pn": "1",
                "order": "pubdate",
                "platform": "web",
                "web_location": "1550101",
                "dm_img_list": "[]",
                "dm_img_str": "V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ",
                "dm_cover_img_str": (
                    "QU5HTEUgKE5WSURJQSwgTlZJRElBIEdlRm9yY2UgUlRYIDQwOTAgRGlyZWN0M0QxMSB2c181XzAgcHNfNV8w"
                ),
            }
            signed_params = sign_wbi_params(raw_params, img_key, sub_key)
            resp = await client.get(
                "https://api.bilibili.com/x/space/wbi/arc/search",
                params=signed_params,
                headers=headers,
            )

            if resp.status_code in (403, 412, 429):
                last_warning = (
                    f"B 站源 [{source.name}] (UID:{source.uid}) 触发 HTTP {resp.status_code} 风控/限流，已跳过"
                )
                logger.warning("%s (attempt %d/2)", last_warning, attempt + 1)
                if attempt == 0:
                    await asyncio.sleep(1.5)
                    continue
                return [], last_warning

            resp.raise_for_status()
            payload = resp.json()
            code = payload.get("code")
            if code in BILIBILI_RISK_CODES:
                msg = payload.get("message") or ""
                last_warning = (
                    f"B 站源 [{source.name}] (UID:{source.uid}) 触发风控 code={code} ({msg})，已安全跳过"
                )
                logger.warning("%s (attempt %d/2)", last_warning, attempt + 1)
                if attempt == 0:
                    await asyncio.sleep(1.5)
                    continue
                return [], last_warning

            if code != 0:
                last_warning = (
                    f"B 站源 [{source.name}] (UID:{source.uid}) 接口返回异常 code={code}: {payload.get('message')}"
                )
                logger.warning(last_warning)
                return [], last_warning

            vlist = ((payload.get("data") or {}).get("list") or {}).get("vlist") or []
            candidates: list[RawVideoCandidate] = []
            for entry in vlist[:max_items]:
                bvid = normalize_bilibili_bvid(str(entry.get("bvid") or ""))
                title = clean_text(str(entry.get("title") or ""), max_len=300)
                if not bvid or not title:
                    continue
                published_at = parse_to_iso_date(entry.get("created"), fallback_today=today)
                if date.fromisoformat(published_at) < cutoff:
                    continue
                duration_sec = parse_duration_str(entry.get("length"))
                if duration_sec is not None and duration_sec < min_duration:
                    continue
                desc = clean_text(str(entry.get("description") or ""), max_len=1600)
                views_raw = entry.get("play")
                views = int(views_raw) if isinstance(views_raw, int) or (isinstance(views_raw, str) and views_raw.isdigit()) else None
                dedup_key = compute_video_dedup_key("bilibili", bvid)
                candidates.append(
                    RawVideoCandidate(
                        id=make_skill_item_id(dedup_key),
                        dedup_key=dedup_key,
                        platform="bilibili",
                        video_id=bvid,
                        creator=source.name,
                        title_orig=title,
                        description=desc,
                        url=f"https://www.bilibili.com/video/{bvid}",
                        published_at=published_at,
                        duration_sec=duration_sec,
                        duration_str=format_duration(duration_sec),
                        views=views,
                    )
                )
            logger.info("Fetched %d Bilibili candidate(s) from [%s]", len(candidates), source.name)
            return candidates, None
        except Exception as exc:
            last_warning = f"B 站源 [{source.name}] (UID:{source.uid}) 抓取异常并跳过: {exc}"
            logger.warning("%s (attempt %d/2)", last_warning, attempt + 1)
            if attempt == 0:
                await asyncio.sleep(1.5)
                continue
            return [], last_warning

    return [], last_warning


async def fetch_bilibili_video_detail(client: httpx.AsyncClient, bvid: str) -> tuple[str | None, list[str], int | None]:
    """Fetch public video detail (full description, multi-P chapter titles, likes) for a winning Bilibili video."""
    headers = {
        "User-Agent": BROWSER_USER_AGENT,
        "Referer": f"https://www.bilibili.com/video/{bvid}",
    }
    try:
        resp = await client.get(
            "https://api.bilibili.com/x/web-interface/view",
            params={"bvid": bvid},
            headers=headers,
            timeout=12.0,
        )
        if resp.status_code != 200:
            return None, [], None
        payload = resp.json()
        if payload.get("code") != 0:
            return None, [], None
        data = payload.get("data") or {}
        full_desc = clean_text(str(data.get("desc") or ""), max_len=2400) or None
        pages = data.get("pages") or []
        chapters = [
            f"P{idx}: {clean_text(str(p.get('part') or ''), max_len=120)}"
            for idx, p in enumerate(pages[:15], start=1)
            if p.get("part")
        ]
        likes_val = (data.get("stat") or {}).get("like")
        likes = int(likes_val) if isinstance(likes_val, int) else None
        return full_desc, chapters, likes
    except Exception as exc:
        logger.debug("Optional Bilibili detail fetch failed for %s: %s", bvid, exc)
        return None, [], None


# ---------------------------------------------------------------------------
# YouTube Data API v3 Fetcher (Primary when YOUTUBE_API_KEY is set)
# ---------------------------------------------------------------------------


def _extract_google_api_error(resp: httpx.Response, api_key: str) -> str:
    """Summarize Google API error response without ever leaking the API key."""
    reason = ""
    message = ""
    try:
        payload = resp.json()
        err = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(err, dict):
            message = str(err.get("message") or "").strip()
            errors_list = err.get("errors")
            if isinstance(errors_list, list) and errors_list and isinstance(errors_list[0], dict):
                reason = str(errors_list[0].get("reason") or "").strip()
    except Exception:
        pass

    parts = [f"HTTP {resp.status_code}"]
    if reason:
        parts.append(f"({reason})")
    if message:
        parts.append(f": {clean_text(message, max_len=200)}")
    return _redact_secret(" ".join(parts), api_key)


async def fetch_youtube_playlist_items_api(
    client: httpx.AsyncClient,
    source: VideoSourceConfig,
    defaults: VideoSourceDefaults,
    lookback_days: int,
    today: date,
    existing_dedup_keys: set[str],
    api_key: str,
) -> tuple[list[dict[str, Any]], str | None]:
    """Fetch recent uploads for one YouTube channel via Data API v3 playlistItems.list."""
    assert source.channel_id is not None
    min_duration = source.min_duration_sec if source.min_duration_sec is not None else defaults.min_duration_sec
    max_items = source.max_items if source.max_items is not None else defaults.max_items_per_source
    cutoff = today - timedelta(days=lookback_days)

    try:
        uploads_playlist_id = youtube_channel_id_to_uploads_playlist_id(source.channel_id)
        resp = await client.get(
            f"{YOUTUBE_DATA_API_BASE}/playlistItems",
            params={
                "part": "snippet,contentDetails",
                "playlistId": uploads_playlist_id,
                "maxResults": str(min(50, max(1, max_items))),
                "key": api_key,
            },
            headers={"Accept": "application/json"},
        )
        if resp.status_code != 200:
            err_summary = _extract_google_api_error(resp, api_key)
            warning = (
                f"YouTube API 源 [{source.name}] ({source.channel_id}) playlistItems 返回异常 {err_summary}，已跳过"
            )
            logger.warning(warning)
            return [], warning

        payload = resp.json()
        items = payload.get("items") or []
        preliminary: list[dict[str, Any]] = []

        for entry in items[:max_items]:
            if not isinstance(entry, dict):
                continue
            snippet = entry.get("snippet") or {}
            content_details = entry.get("contentDetails") or {}
            resource_id = snippet.get("resourceId") or {}

            raw_vid = str(content_details.get("videoId") or resource_id.get("videoId") or "").strip()
            video_id = normalize_youtube_video_id(raw_vid)
            if not video_id:
                continue

            title = clean_text(str(snippet.get("title") or ""), max_len=300)
            if title.lower() in {"private video", "deleted video"}:
                continue
            if "#shorts" in title.lower():
                continue

            published_at = parse_to_iso_date(
                content_details.get("videoPublishedAt") or snippet.get("publishedAt"),
                fallback_today=today,
            )
            if date.fromisoformat(published_at) < cutoff:
                continue

            dedup_key = compute_video_dedup_key("youtube", video_id)
            if dedup_key in existing_dedup_keys:
                continue

            preliminary.append(
                {
                    "video_id": video_id,
                    "dedup_key": dedup_key,
                    "creator": source.name,
                    "channel_id": source.channel_id,
                    "min_duration": min_duration,
                    "title": title,
                    "description": clean_multiline_text(str(snippet.get("description") or ""), max_len=3000),
                    "published_at": published_at,
                }
            )

        return preliminary, None
    except Exception as exc:
        safe_err = _redact_secret(str(exc), api_key)
        warning = f"YouTube API 源 [{source.name}] ({source.channel_id}) 抓取失败并跳过: {safe_err}"
        logger.warning(warning)
        return [], warning


async def fetch_youtube_videos_details_api(
    client: httpx.AsyncClient,
    video_ids: list[str],
    api_key: str,
    batch_size: int = YOUTUBE_API_VIDEOS_BATCH_SIZE,
) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """Batch-fetch duration, full description, and statistics via Data API v3 videos.list (<=50 IDs/call)."""
    unique_ids: list[str] = []
    seen: set[str] = set()
    for vid in video_ids:
        if vid and vid not in seen:
            seen.add(vid)
            unique_ids.append(vid)

    if not unique_ids:
        return {}, []

    effective_batch = max(1, min(YOUTUBE_API_VIDEOS_BATCH_SIZE, batch_size))
    details_by_id: dict[str, dict[str, Any]] = {}
    warnings: list[str] = []

    for start in range(0, len(unique_ids), effective_batch):
        batch = unique_ids[start : start + effective_batch]
        try:
            resp = await client.get(
                f"{YOUTUBE_DATA_API_BASE}/videos",
                params={
                    "part": "snippet,contentDetails,statistics",
                    "id": ",".join(batch),
                    "key": api_key,
                },
                headers={"Accept": "application/json"},
            )
            if resp.status_code != 200:
                err_summary = _extract_google_api_error(resp, api_key)
                warn = f"YouTube API videos.list 批次({len(batch)} 条)返回异常 {err_summary}，已跳过该批次"
                logger.warning(warn)
                warnings.append(warn)
                continue

            payload = resp.json()
            for item in payload.get("items") or []:
                if not isinstance(item, dict):
                    continue
                vid = normalize_youtube_video_id(str(item.get("id") or ""))
                if vid:
                    details_by_id[vid] = item
        except Exception as exc:
            safe_err = _redact_secret(str(exc), api_key)
            warn = f"YouTube API videos.list 批次({len(batch)} 条)请求失败并跳过: {safe_err}"
            logger.warning(warn)
            warnings.append(warn)

    return details_by_id, warnings


async def fetch_youtube_channels_via_api(
    client: httpx.AsyncClient,
    sources: list[VideoSourceConfig],
    defaults: VideoSourceDefaults,
    lookback_days: int,
    today: date,
    existing_dedup_keys: set[str],
    api_key: str,
) -> tuple[list[RawVideoCandidate], int, int, list[str]]:
    """Fetch all YouTube channels via Data API v3 (playlistItems + batched videos.list, no HTML scraping)."""
    cutoff = today - timedelta(days=lookback_days)
    playlist_tasks = [
        fetch_youtube_playlist_items_api(
            client=client,
            source=src,
            defaults=defaults,
            lookback_days=lookback_days,
            today=today,
            existing_dedup_keys=existing_dedup_keys,
            api_key=api_key,
        )
        for src in sources
    ]
    playlist_results = await asyncio.gather(*playlist_tasks)

    succeeded = 0
    failed = 0
    warnings: list[str] = []
    preliminary_all: list[dict[str, Any]] = []
    seen_video_ids: set[str] = set()
    succeeded_source_names: list[str] = []

    for src, (rows, warn) in zip(sources, playlist_results):
        if warn:
            failed += 1
            warnings.append(warn)
        else:
            succeeded += 1
            succeeded_source_names.append(src.name)
            for row in rows:
                vid = row["video_id"]
                if vid not in seen_video_ids:
                    seen_video_ids.add(vid)
                    preliminary_all.append(row)

    if not preliminary_all:
        for name in succeeded_source_names:
            logger.info("Fetched 0 YouTube candidate(s) from [%s] via Data API v3", name)
        return [], succeeded, failed, warnings

    details_by_id, detail_warnings = await fetch_youtube_videos_details_api(
        client=client,
        video_ids=[item["video_id"] for item in preliminary_all],
        api_key=api_key,
    )
    warnings.extend(detail_warnings)

    candidates: list[RawVideoCandidate] = []
    counts_by_creator: dict[str, int] = {name: 0 for name in succeeded_source_names}

    for prelim in preliminary_all:
        video_id = prelim["video_id"]
        detail = details_by_id.get(video_id)
        if detail is None:
            continue

        snippet = detail.get("snippet") or {}
        content_details = detail.get("contentDetails") or {}
        statistics = detail.get("statistics") or {}

        title = clean_text(str(snippet.get("title") or prelim["title"]), max_len=300)
        if not title:
            continue

        raw_desc = str(snippet.get("description") or prelim["description"] or "")
        if "#shorts" in title.lower() or "#shorts" in raw_desc.lower():
            continue

        duration_sec = parse_iso8601_duration(content_details.get("duration"))
        if duration_sec is not None and duration_sec < prelim["min_duration"]:
            continue

        published_at = parse_to_iso_date(
            snippet.get("publishedAt") or prelim["published_at"],
            fallback_today=today,
        )
        if date.fromisoformat(published_at) < cutoff:
            continue

        description = clean_multiline_text(raw_desc, max_len=3000)
        views = _parse_optional_non_negative_int(statistics.get("viewCount"))
        likes = _parse_optional_non_negative_int(statistics.get("likeCount"))
        dedup_key = prelim["dedup_key"]

        candidates.append(
            RawVideoCandidate(
                id=make_skill_item_id(dedup_key),
                dedup_key=dedup_key,
                platform="youtube",
                video_id=video_id,
                creator=prelim["creator"],
                title_orig=title,
                description=description,
                url=f"https://www.youtube.com/watch?v={video_id}",
                published_at=published_at,
                duration_sec=duration_sec,
                duration_str=format_duration(duration_sec),
                views=views,
                likes=likes,
            )
        )
        counts_by_creator[prelim["creator"]] = counts_by_creator.get(prelim["creator"], 0) + 1

    for name in succeeded_source_names:
        logger.info("Fetched %d YouTube candidate(s) from [%s] via Data API v3", counts_by_creator.get(name, 0), name)

    return candidates, succeeded, failed, warnings


# ---------------------------------------------------------------------------
# YouTube Official RSS Fetcher (Fallback when YOUTUBE_API_KEY is unset)
# ---------------------------------------------------------------------------


async def probe_youtube_watch_metadata(
    client: httpx.AsyncClient,
    video_id: str,
    semaphore: asyncio.Semaphore,
) -> tuple[int | None, bool, str | None]:
    """Best-effort lightweight watch page probe to extract lengthSeconds and detect Shorts."""
    url = f"https://www.youtube.com/watch?v={video_id}"
    headers = {
        "User-Agent": BROWSER_USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
    }
    async with semaphore:
        try:
            resp = await client.get(url, headers=headers, timeout=10.0)
            if resp.status_code != 200:
                return None, False, None
            body = resp.text
            is_short = "/shorts/" in str(resp.url) or f'"canonicalUrl":"https://www.youtube.com/shorts/{video_id}"' in body
            dur_match = YT_LENGTH_SECONDS_RE.search(body)
            duration_sec = int(dur_match.group(1)) if dur_match else None
            extra_desc: str | None = None
            desc_match = YT_SHORT_DESC_RE.search(body)
            if desc_match:
                try:
                    decoded = json.loads(f'"{desc_match.group(1)}"')
                    extra_desc = clean_text(decoded, max_len=2000)
                except Exception:
                    extra_desc = None
            return duration_sec, is_short, extra_desc
        except Exception as exc:
            logger.debug("YouTube watch metadata probe skipped for %s: %s", video_id, exc)
            return None, False, None


async def fetch_youtube_channel(
    client: httpx.AsyncClient,
    source: VideoSourceConfig,
    defaults: VideoSourceDefaults,
    lookback_days: int,
    today: date,
    probe_semaphore: asyncio.Semaphore,
    existing_dedup_keys: set[str],
) -> tuple[list[RawVideoCandidate], str | None]:
    """Fetch recent videos for one YouTube channel via official public Atom RSS."""
    assert source.channel_id is not None
    min_duration = source.min_duration_sec if source.min_duration_sec is not None else defaults.min_duration_sec
    max_items = source.max_items if source.max_items is not None else defaults.max_items_per_source
    cutoff = today - timedelta(days=lookback_days)
    rss_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={source.channel_id}"

    try:
        resp = await client.get(rss_url, headers={"User-Agent": RSS_USER_AGENT})
        resp.raise_for_status()
        parsed = feedparser.parse(resp.text)
        entries = getattr(parsed, "entries", []) or []

        preliminary: list[dict[str, Any]] = []
        for entry in entries[:max_items]:
            link = str(entry.get("link") or "").strip()
            title = clean_text(str(entry.get("title") or ""), max_len=300)
            if not link or not title:
                continue
            if "/shorts/" in link.lower() or "#shorts" in title.lower():
                continue

            raw_vid = str(entry.get("yt_videoid") or "").strip() or link
            video_id = normalize_youtube_video_id(raw_vid)
            if not video_id:
                continue

            published_at = parse_to_iso_date(
                entry.get("published_parsed")
                or entry.get("published")
                or entry.get("updated_parsed")
                or entry.get("updated"),
                fallback_today=today,
            )
            if date.fromisoformat(published_at) < cutoff:
                continue

            dedup_key = compute_video_dedup_key("youtube", video_id)
            if dedup_key in existing_dedup_keys:
                continue

            raw_desc = str(entry.get("summary") or entry.get("media_description") or "")
            desc = clean_text(raw_desc, max_len=2000)

            views: int | None = None
            media_stats = entry.get("media_statistics")
            if isinstance(media_stats, dict) and str(media_stats.get("views", "")).isdigit():
                views = int(media_stats["views"])

            preliminary.append(
                {
                    "video_id": video_id,
                    "dedup_key": dedup_key,
                    "title": title,
                    "description": desc,
                    "url": f"https://www.youtube.com/watch?v={video_id}",
                    "published_at": published_at,
                    "views": views,
                }
            )

        # Lightweight watch-page probe to obtain duration_sec & filter Shorts accurately
        probe_tasks = [
            probe_youtube_watch_metadata(client, item["video_id"], probe_semaphore)
            for item in preliminary
        ]
        probe_results = await asyncio.gather(*probe_tasks) if probe_tasks else []

        candidates: list[RawVideoCandidate] = []
        for item, (duration_sec, is_short, extra_desc) in zip(preliminary, probe_results):
            if is_short:
                continue
            if duration_sec is not None and duration_sec < min_duration:
                continue
            description = item["description"] or extra_desc or ""
            dedup_key = item["dedup_key"]
            candidates.append(
                RawVideoCandidate(
                    id=make_skill_item_id(dedup_key),
                    dedup_key=dedup_key,
                    platform="youtube",
                    video_id=item["video_id"],
                    creator=source.name,
                    title_orig=item["title"],
                    description=description,
                    url=item["url"],
                    published_at=item["published_at"],
                    duration_sec=duration_sec,
                    duration_str=format_duration(duration_sec),
                    views=item["views"],
                )
            )

        logger.info("Fetched %d YouTube candidate(s) from [%s]", len(candidates), source.name)
        return candidates, None
    except Exception as exc:
        warning = f"YouTube 源 [{source.name}] ({source.channel_id}) 抓取失败并跳过: {exc}"
        logger.warning(warning)
        return [], warning


def fetch_youtube_transcript_text(video_id: str, max_chars: int = 16000) -> str | None:
    """Attempt to retrieve YouTube transcript via youtube-transcript-api with full fault tolerance."""
    try:
        from youtube_transcript_api import YouTubeTranscriptApi
    except ImportError:
        logger.warning("youtube-transcript-api is not installed; falling back to metadata_only.")
        return None

    preferred_langs = ["zh-Hans", "zh-CN", "zh-Hant", "zh", "en", "en-US", "en-GB"]
    try:
        segments: list[str] = []
        api = YouTubeTranscriptApi()
        if hasattr(api, "fetch"):
            # youtube-transcript-api >= 1.0.0
            fetched = api.fetch(video_id, languages=preferred_langs)
            for snippet in fetched:
                text = getattr(snippet, "text", None)
                if text is None and isinstance(snippet, dict):
                    text = snippet.get("text")
                if text:
                    segments.append(str(text).strip())
        elif hasattr(YouTubeTranscriptApi, "get_transcript"):
            # Legacy youtube-transcript-api 0.6.x fallback
            raw_list = YouTubeTranscriptApi.get_transcript(video_id, languages=preferred_langs)
            for entry in raw_list:
                text = entry.get("text")
                if text:
                    segments.append(str(text).strip())

        combined = WHITESPACE_RE.sub(" ", " ".join(segments)).strip()
        if len(combined) < 120:
            return None
        if len(combined) > max_chars:
            head_len = int(max_chars * 0.7)
            tail_len = max_chars - head_len
            combined = combined[:head_len].rstrip() + " ... [中间部分已节选] ... " + combined[-tail_len:].lstrip()
        return combined
    except Exception as exc:
        logger.warning("YouTube transcript unavailable for %s (%s); degrading to metadata_only.", video_id, exc)
        return None


# ---------------------------------------------------------------------------
# Concurrent Fetch Orchestration & Deduplication
# ---------------------------------------------------------------------------


async def fetch_all_video_sources(
    sources: list[VideoSourceConfig],
    defaults: VideoSourceDefaults,
    lookback_days: int,
    existing_dedup_keys: set[str],
    today: date | None = None,
    youtube_api_key: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> tuple[list[RawVideoCandidate], int, int, list[str]]:
    """Fetch all enabled YouTube & Bilibili sources with strict per-source fault isolation."""
    ref_today = today or today_beijing_date()
    timeout = httpx.Timeout(20.0, connect=10.0)
    probe_semaphore = asyncio.Semaphore(3)

    resolved_yt_api_key = (
        os.getenv("YOUTUBE_API_KEY", "") if youtube_api_key is None else youtube_api_key
    ).strip()

    all_candidates: list[RawVideoCandidate] = []
    warnings: list[str] = []
    succeeded = 0
    failed = 0

    yt_sources = [s for s in sources if s.type == "youtube_channel"]
    bili_sources = [s for s in sources if s.type == "bilibili_up"]

    async def _run_with_client(active_client: httpx.AsyncClient) -> None:
        nonlocal succeeded, failed

        # 1. Fetch YouTube sources (Data API v3 when YOUTUBE_API_KEY is set, else Atom RSS fallback)
        if yt_sources:
            if resolved_yt_api_key:
                logger.info(
                    "YouTube fetch mode: Official YouTube Data API v3 (YOUTUBE_API_KEY configured; skipping watch-page HTML probe)."
                )
                yt_rows, yt_ok, yt_fail, yt_warns = await fetch_youtube_channels_via_api(
                    client=active_client,
                    sources=yt_sources,
                    defaults=defaults,
                    lookback_days=lookback_days,
                    today=ref_today,
                    existing_dedup_keys=existing_dedup_keys,
                    api_key=resolved_yt_api_key,
                )
                all_candidates.extend(yt_rows)
                succeeded += yt_ok
                failed += yt_fail
                warnings.extend(yt_warns)
            else:
                logger.info(
                    "YouTube fetch mode: Atom RSS fallback (YOUTUBE_API_KEY not set; tip: configure YOUTUBE_API_KEY in scripts/.env or CI Secrets)."
                )
                yt_tasks = [
                    fetch_youtube_channel(
                        active_client,
                        src,
                        defaults,
                        lookback_days,
                        ref_today,
                        probe_semaphore,
                        existing_dedup_keys,
                    )
                    for src in yt_sources
                ]
                yt_results = await asyncio.gather(*yt_tasks)
                for rows, warn in yt_results:
                    if warn:
                        failed += 1
                        warnings.append(warn)
                    else:
                        succeeded += 1
                        all_candidates.extend(rows)

        # 2. Fetch Bilibili sources sequentially with polite spacing & shared WBI keys
        if bili_sources:
            wbi_keys: tuple[str, str] | None = None
            try:
                wbi_keys = await bootstrap_bilibili_wbi(active_client)
            except Exception as exc:
                logger.warning("Initial Bilibili WBI bootstrap failed (%s); each source will retry safely.", exc)

            for idx, src in enumerate(bili_sources):
                rows, warn = await fetch_bilibili_up(
                    active_client,
                    src,
                    defaults,
                    lookback_days,
                    ref_today,
                    wbi_keys=wbi_keys,
                )
                if warn:
                    failed += 1
                    warnings.append(warn)
                else:
                    succeeded += 1
                    all_candidates.extend(rows)
                if idx + 1 < len(bili_sources):
                    await asyncio.sleep(1.0)

    if client is not None:
        await _run_with_client(client)
    else:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as managed_client:
            await _run_with_client(managed_client)

    return all_candidates, succeeded, failed, warnings


def deduplicate_video_candidates(
    candidates: list[RawVideoCandidate],
    existing_dedup_keys: set[str],
    lookback_days: int,
    today: date | None = None,
) -> list[RawVideoCandidate]:
    """Remove previously recommended videos, cross-source duplicates, and out-of-window entries."""
    ref_today = today or today_beijing_date()
    cutoff = ref_today - timedelta(days=lookback_days)

    seen_keys = set(existing_dedup_keys)
    seen_ids = {make_skill_item_id(k) for k in existing_dedup_keys}

    unique: list[RawVideoCandidate] = []
    for cand in candidates:
        if date.fromisoformat(cand.published_at) < cutoff:
            continue
        if cand.dedup_key in seen_keys or cand.id in seen_ids:
            continue
        seen_keys.add(cand.dedup_key)
        seen_ids.add(cand.id)
        unique.append(cand)

    unique.sort(key=lambda c: (c.published_at, c.views or 0, c.id), reverse=True)
    return unique


# ---------------------------------------------------------------------------
# Stage 1 (Gemini Screening) & Stage 2 (A+B Synthesis)
# ---------------------------------------------------------------------------


def select_winners(
    candidates: list[RawVideoCandidate],
    scores: list[CandidateScore],
    min_score: int,
    max_daily_picks: int,
) -> tuple[list[tuple[RawVideoCandidate, CandidateScore]], int | None]:
    """Filter scored candidates by `min_score` and select top `0..max_daily_picks`."""
    cand_by_id = {c.id: c for c in candidates}
    valid_pairs: list[tuple[RawVideoCandidate, CandidateScore]] = []
    seen_ids: set[str] = set()

    for sc in scores:
        if sc.candidate_id in seen_ids or sc.candidate_id not in cand_by_id:
            continue
        seen_ids.add(sc.candidate_id)
        valid_pairs.append((cand_by_id[sc.candidate_id], sc))

    if not valid_pairs:
        return [], None

    top_score = max(sc.score for _, sc in valid_pairs)
    qualified = [(cand, sc) for cand, sc in valid_pairs if sc.score >= min_score]
    qualified.sort(key=lambda pair: (pair[1].score, pair[0].published_at, pair[0].id), reverse=True)
    return qualified[: max(0, max_daily_picks)], top_score


def _format_profile_for_prompt(profile: UserProfile) -> str:
    return (
        f"当前技术栈：{', '.join(profile.current_stack) or '未指定'}\n"
        f"近期重点深挖方向：\n"
        + "\n".join(f"- {topic}" for topic in profile.focus_topics)
        + "\n已掌握或明确屏蔽的内容：\n"
        + "\n".join(f"- {item}" for item in profile.mastered_or_ignore)
        + f"\n推荐及格线：{profile.min_score} / 100 分（宁缺毋滥）"
    )


def resolve_thinking_level(env_var: str, default: ThinkingLevel) -> ThinkingLevel:
    """Read and validate a thinking_level env var (case-insensitive), falling back to default."""
    raw = os.getenv(env_var)
    if raw is None:
        return default
    normalized = raw.strip().lower()
    if not normalized:
        return default
    if normalized in VALID_THINKING_LEVELS:
        return normalized  # type: ignore[return-value]
    logger.warning(
        "Invalid %s=%r (expected one of %s); falling back to %r.",
        env_var,
        raw,
        ", ".join(VALID_THINKING_LEVELS),
        default,
    )
    return default


def get_stage1_thinking_level() -> ThinkingLevel:
    return resolve_thinking_level(STAGE1_THINKING_LEVEL_ENV, DEFAULT_STAGE1_THINKING_LEVEL)


def get_stage2_thinking_level() -> ThinkingLevel:
    return resolve_thinking_level(STAGE2_THINKING_LEVEL_ENV, DEFAULT_STAGE2_THINKING_LEVEL)


def _call_gemini_structured(
    client: genai.Client,
    model_name: str,
    system_instruction: str,
    user_prompt: str | list[dict[str, Any]],
    schema: dict[str, Any],
    max_retries: int = 2,
    thinking_level: Literal["minimal", "low", "medium", "high"] | None = None,
) -> str:
    """Invoke google-genai Interactions API with structured JSON output and retry logic."""
    request_kwargs: dict[str, Any] = {
        "model": model_name,
        "input": user_prompt,
        "system_instruction": system_instruction,
        "store": False,
        "response_format": {
            "type": "text",
            "mime_type": "application/json",
            "schema": schema,
        },
    }
    if thinking_level:
        request_kwargs["generation_config"] = {"thinking_level": thinking_level}

    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            interaction = client.interactions.create(**request_kwargs)
            return strip_json_fence(interaction.output_text or "")
        except Exception as exc:
            last_exc = exc
            err_msg = str(exc)
            is_retryable = any(
                code in err_msg for code in ("429", "500", "502", "503", "504", "RESOURCE_EXHAUSTED")
            )
            if is_retryable and attempt < max_retries:
                backoff = (attempt + 1) * 5.0
                logger.warning(
                    "Gemini transient error (attempt %d/%d): %s; retrying in %.1fs",
                    attempt + 1,
                    max_retries + 1,
                    err_msg,
                    backoff,
                )
                time.sleep(backoff)
                continue
            raise
    assert last_exc is not None
    raise last_exc


def build_native_video_input(
    video_url: str,
    user_prompt: str,
    *,
    use_agentic: bool = True,
) -> list[dict[str, Any]]:
    """Construct Interactions API multimodal input payload with video first and text second."""
    video_part: dict[str, Any] = {
        "type": "video",
        "uri": video_url,
    }
    if use_agentic:
        video_part["processing"] = "agentic"
    return [
        video_part,
        {"type": "text", "text": user_prompt},
    ]


def _is_processing_bad_request_400(exc: Exception) -> bool:
    """Detect HTTP 400 / parameter-incompatibility errors when passing processing='agentic'."""
    code = getattr(exc, "code", None)
    if code is None:
        code = getattr(exc, "status_code", None)
    if code == 400:
        return True
    upper = str(exc).upper()
    return any(
        marker in upper
        for marker in (
            "400",
            "INVALID_ARGUMENT",
            "INVALID ARGUMENT",
            "BAD_REQUEST",
            "BAD REQUEST",
            "UNKNOWN NAME",
            "UNRECOGNIZED FIELD",
        )
    )


def classify_native_video_fallback_reason(exc: Exception) -> str:
    """Map native video understanding exceptions to user-facing Chinese fallback reasons."""
    code = getattr(exc, "code", None)
    if code is None:
        code = getattr(exc, "status_code", None)
    msg = str(exc)
    upper = msg.upper()
    if (
        code == 429
        or "429" in upper
        or "RESOURCE_EXHAUSTED" in upper
        or "QUOTA" in upper
        or "RATE LIMIT" in upper
        or "RATE_LIMIT" in upper
        or "TOO MANY REQUESTS" in upper
        or "8 HOURS" in upper
        or "DAILY LIMIT" in upper
        or "额度" in msg
        or "配额" in msg
    ):
        return FALLBACK_REASON_QUOTA
    return FALLBACK_REASON_UNAVAILABLE


def _build_stage2_user_prompt(
    profile: UserProfile,
    candidate: RawVideoCandidate,
    score_info: CandidateScore,
    actual_basis: ContentBasis,
    transcript_text: str | None = None,
) -> str:
    """Build Stage 2 text instructions for gemini_video, transcript, or metadata_only."""
    profile_text = _format_profile_for_prompt(profile)
    prompt_parts = [
        "=== 个人学习画像 ===",
        profile_text,
        "",
        "=== 胜出视频元数据 ===",
        f"平台：{candidate.platform}",
        f"创作者：{candidate.creator}",
        f"原始标题：{candidate.title_orig}",
        f"发布日期：{candidate.published_at}",
        f"时长：{candidate.duration_str}",
        f"阶段一评分：{score_info.score}/100（命中方向：{score_info.matched_goal}）",
        f"原视频链接：{candidate.url}",
        f"视频简介：\n{candidate.description or '(无简介)'}",
    ]
    if candidate.chapters:
        prompt_parts.append("分 P / 章节目录：\n" + "\n".join(f"- {ch}" for ch in candidate.chapters))

    prompt_parts.append("")
    prompt_parts.append(f'=== 强制提炼依据标记：content_basis = "{actual_basis}" ===')
    if actual_basis == "gemini_video":
        prompt_parts.append(
            "你已直接接收上方附带的完整 YouTube 视频。请结合视频中的真实语音讲解、屏幕演示画面、关键代码/Prompt 与工作流，"
            "提炼 A 区导览与 B 区 3 分钟实战拆解（core_workflow、key_takeaways、prerequisites），"
            "并在关键实操步骤或要点中适度标注原视频关键时间点（格式为 `MM:SS`，超过 1 小时用 `H:MM:SS`，如 `04:20`、`1:02:15`）。"
        )
    elif actual_basis == "transcript" and transcript_text:
        prompt_parts.append("以下为视频真实字幕文本，请基于字幕提炼 B 区 3 分钟实战拆解：")
        prompt_parts.append(transcript_text)
    else:
        prompt_parts.append(
            "注意：本次无视频直连也无字幕，只能严格基于上方标题、简介与分 P 信息整理。"
            "严禁脑补未提及的具体操作步骤！请在 basis_notice 明确标注："
            f"“{METADATA_ONLY_FALLBACK_NOTICE}”。"
        )
    return "\n".join(prompt_parts)


def _assemble_daily_skill_item(
    candidate: RawVideoCandidate,
    score_info: CandidateScore,
    recommended_date: str,
    synth: SkillSynthesisOutput,
    actual_basis: ContentBasis,
    fallback_reason: str | None = None,
    added_at: str | None = None,
) -> DailySkillItem:
    """Assemble DailySkillItem with deterministic content_basis, anti-hallucination, and fallback metadata."""
    enforced_notice: str | None
    if actual_basis == "metadata_only":
        enforced_notice = (
            synth.basis_notice.strip()
            if synth.basis_notice and synth.basis_notice.strip()
            else METADATA_ONLY_FALLBACK_NOTICE
        )
        if "原视频" not in enforced_notice and "简介" not in enforced_notice:
            enforced_notice = METADATA_ONLY_FALLBACK_NOTICE
    else:
        enforced_notice = None

    enforced_fallback_reason = None if actual_basis == "gemini_video" else (fallback_reason or None)

    breakdown = SkillBreakdown(
        content_basis=actual_basis,
        basis_notice=enforced_notice,
        fallback_reason=enforced_fallback_reason,
        core_workflow=[s.strip() for s in synth.core_workflow if s.strip()],
        key_takeaways=[s.strip() for s in synth.key_takeaways if s.strip()],
        prerequisites=[s.strip() for s in synth.prerequisites if s.strip()],
    )

    return DailySkillItem(
        id=candidate.id,
        dedup_key=candidate.dedup_key,
        platform=candidate.platform,
        creator=candidate.creator,
        title_zh=synth.title_zh.strip(),
        title_orig=candidate.title_orig,
        why_for_you=synth.why_for_you.strip(),
        highlights=[h.strip() for h in synth.highlights],
        tags=[t.strip() for t in synth.tags if t.strip()][:5],
        duration_sec=candidate.duration_sec,
        duration_str=candidate.duration_str,
        published_at=candidate.published_at,
        recommended_date=recommended_date,
        added_at=added_at or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        score=score_info.score,
        matched_goal=score_info.matched_goal.strip(),
        url=candidate.url,
        breakdown=breakdown,
    )


def screen_candidates_with_gemini(
    client: genai.Client,
    model_name: str,
    profile: UserProfile,
    candidates: list[RawVideoCandidate],
    batch_size: int = 20,
    delay_seconds: float = 2.0,
    thinking_level: ThinkingLevel | None = None,
) -> list[CandidateScore]:
    """Stage 1: Score all deduplicated candidates in batches against user profile."""
    if not candidates:
        return []

    effective_thinking_level = (
        thinking_level if thinking_level is not None else get_stage1_thinking_level()
    )
    profile_text = _format_profile_for_prompt(profile)
    schema = ScreeningResponse.model_json_schema()
    all_scores: list[CandidateScore] = []

    for start in range(0, len(candidates), batch_size):
        batch = candidates[start : start + batch_size]
        lines = [
            "=== 个人学习画像 ===",
            profile_text,
            "",
            f"=== 候选视频列表（共 {len(batch)} 条）===",
        ]
        for idx, cand in enumerate(batch, start=1):
            stats_parts = [f"时长: {cand.duration_str}", f"发布: {cand.published_at}"]
            if cand.views is not None:
                stats_parts.append(f"播放: {cand.views}")
            if cand.likes is not None:
                stats_parts.append(f"点赞: {cand.likes}")
            desc_snippet = clean_text(cand.description, max_len=450) or "(无简介)"
            lines.append(
                f"{idx}. [candidate_id={cand.id}] [{cand.platform}] 创作者: {cand.creator} | "
                f"{' | '.join(stats_parts)}\n"
                f"   标题: {cand.title_orig}\n"
                f"   简介: {desc_snippet}"
            )

        user_prompt = "\n".join(lines)
        try:
            raw_json = _call_gemini_structured(
                client=client,
                model_name=model_name,
                system_instruction=STAGE1_SYSTEM_INSTRUCTION,
                user_prompt=user_prompt,
                schema=schema,
                thinking_level=effective_thinking_level,
            )
            parsed = ScreeningResponse.model_validate_json(raw_json)
            all_scores.extend(parsed.evaluations)
        except Exception as exc:
            logger.error("Stage 1 Gemini screening failed for batch %d..%d: %s", start, start + len(batch), exc)

        if start + batch_size < len(candidates) and delay_seconds > 0:
            time.sleep(delay_seconds)

    return all_scores


def synthesize_skill_with_gemini(
    client: genai.Client,
    model_name: str,
    profile: UserProfile,
    candidate: RawVideoCandidate,
    score_info: CandidateScore,
    recommended_date: str,
    transcript_text: str | None = None,
    fallback_reason: str | None = None,
    thinking_level: ThinkingLevel | None = None,
) -> DailySkillItem | None:
    """Stage 2 (text-based): Generate Zone A + Zone B from transcript or metadata_only."""
    effective_thinking_level = (
        thinking_level if thinking_level is not None else get_stage2_thinking_level()
    )
    actual_basis: ContentBasis = "transcript" if transcript_text else "metadata_only"
    user_prompt = _build_stage2_user_prompt(
        profile=profile,
        candidate=candidate,
        score_info=score_info,
        actual_basis=actual_basis,
        transcript_text=transcript_text,
    )
    schema = SkillSynthesisOutput.model_json_schema()
    try:
        raw_json = _call_gemini_structured(
            client=client,
            model_name=model_name,
            system_instruction=STAGE2_SYSTEM_INSTRUCTION,
            user_prompt=user_prompt,
            schema=schema,
            thinking_level=effective_thinking_level,
        )
        synth = SkillSynthesisOutput.model_validate_json(raw_json)
        return _assemble_daily_skill_item(
            candidate=candidate,
            score_info=score_info,
            recommended_date=recommended_date,
            synth=synth,
            actual_basis=actual_basis,
            fallback_reason=fallback_reason,
        )
    except Exception as exc:
        logger.error("Stage 2 Gemini synthesis failed for '%s': %s", candidate.title_orig[:60], exc)
        return None


def _synthesize_youtube_native_video(
    client: genai.Client,
    model_name: str,
    profile: UserProfile,
    candidate: RawVideoCandidate,
    score_info: CandidateScore,
    recommended_date: str,
    thinking_level: ThinkingLevel | None = None,
) -> tuple[DailySkillItem | None, str | None]:
    """Priority 1 (YouTube): Native Gemini YouTube URL video understanding with 400 agentic retry."""
    effective_thinking_level = (
        thinking_level if thinking_level is not None else get_stage2_thinking_level()
    )
    user_prompt = _build_stage2_user_prompt(
        profile=profile,
        candidate=candidate,
        score_info=score_info,
        actual_basis="gemini_video",
    )
    schema = SkillSynthesisOutput.model_json_schema()

    try:
        raw_json = _call_gemini_structured(
            client=client,
            model_name=model_name,
            system_instruction=STAGE2_SYSTEM_INSTRUCTION,
            user_prompt=build_native_video_input(candidate.url, user_prompt, use_agentic=True),
            schema=schema,
            max_retries=0,
            thinking_level=effective_thinking_level,
        )
        synth = SkillSynthesisOutput.model_validate_json(raw_json)
        item = _assemble_daily_skill_item(
            candidate=candidate,
            score_info=score_info,
            recommended_date=recommended_date,
            synth=synth,
            actual_basis="gemini_video",
            fallback_reason=None,
        )
        return item, None
    except Exception as first_exc:
        if _is_processing_bad_request_400(first_exc):
            logger.warning(
                "Gemini native video call with processing='agentic' failed with 400 for %s (%s); "
                "retrying once without 'processing' field.",
                candidate.video_id,
                first_exc,
            )
            try:
                raw_json = _call_gemini_structured(
                    client=client,
                    model_name=model_name,
                    system_instruction=STAGE2_SYSTEM_INSTRUCTION,
                    user_prompt=build_native_video_input(candidate.url, user_prompt, use_agentic=False),
                    schema=schema,
                    max_retries=0,
                    thinking_level=effective_thinking_level,
                )
                synth = SkillSynthesisOutput.model_validate_json(raw_json)
                item = _assemble_daily_skill_item(
                    candidate=candidate,
                    score_info=score_info,
                    recommended_date=recommended_date,
                    synth=synth,
                    actual_basis="gemini_video",
                    fallback_reason=None,
                )
                return item, None
            except Exception as retry_exc:
                reason = classify_native_video_fallback_reason(retry_exc)
                logger.warning(
                    "Gemini native video default-mode retry failed for %s (%s); degrading (%s).",
                    candidate.video_id,
                    retry_exc,
                    reason,
                )
                return None, reason

        reason = classify_native_video_fallback_reason(first_exc)
        logger.warning(
            "Gemini native video understanding failed for %s (%s); degrading (%s).",
            candidate.video_id,
            first_exc,
            reason,
        )
        return None, reason


def synthesize_youtube_skill_with_fallback(
    client: genai.Client,
    model_name: str,
    profile: UserProfile,
    candidate: RawVideoCandidate,
    score_info: CandidateScore,
    recommended_date: str,
    transcript_fetcher: Callable[[str], str | None] = fetch_youtube_transcript_text,
    thinking_level: ThinkingLevel | None = None,
) -> DailySkillItem | None:
    """Stage 2 (YouTube 3-tier priority): gemini_video -> transcript -> metadata_only."""
    effective_thinking_level = (
        thinking_level if thinking_level is not None else get_stage2_thinking_level()
    )
    fallback_reason: str | None = None

    # Priority 1: Gemini native YouTube URL video understanding
    if not profile.enable_native_video_understanding:
        logger.info(
            "  Priority 1 skipped for %s: enable_native_video_understanding=false.",
            candidate.video_id,
        )
    elif (
        candidate.duration_sec is not None
        and candidate.duration_sec > profile.max_native_video_minutes * 60
    ):
        fallback_reason = FALLBACK_REASON_DURATION
        logger.warning(
            "  Priority 1 skipped for %s: duration %ds exceeds max_native_video_minutes=%d (%ds); degrading.",
            candidate.video_id,
            candidate.duration_sec,
            profile.max_native_video_minutes,
            profile.max_native_video_minutes * 60,
        )
    else:
        logger.info("  Priority 1: Attempting Gemini native YouTube video understanding for %s...", candidate.video_id)
        item, fallback_reason = _synthesize_youtube_native_video(
            client=client,
            model_name=model_name,
            profile=profile,
            candidate=candidate,
            score_info=score_info,
            recommended_date=recommended_date,
            thinking_level=effective_thinking_level,
        )
        if item is not None:
            logger.info("  Content basis for %s: gemini_video", candidate.video_id)
            return item

    # Priority 2: youtube-transcript-api fallback
    transcript = transcript_fetcher(candidate.video_id)
    if transcript:
        logger.info(
            "  Content basis for %s: transcript (%d chars, fallback_reason=%s)",
            candidate.video_id,
            len(transcript),
            fallback_reason or "-",
        )
        item = synthesize_skill_with_gemini(
            client=client,
            model_name=model_name,
            profile=profile,
            candidate=candidate,
            score_info=score_info,
            recommended_date=recommended_date,
            transcript_text=transcript,
            fallback_reason=fallback_reason,
            thinking_level=effective_thinking_level,
        )
        if item is not None:
            return item

    # Priority 3: metadata_only final fallback
    logger.info(
        "  Content basis for %s: metadata_only (fallback_reason=%s)",
        candidate.video_id,
        fallback_reason or "-",
    )
    return synthesize_skill_with_gemini(
        client=client,
        model_name=model_name,
        profile=profile,
        candidate=candidate,
        score_info=score_info,
        recommended_date=recommended_date,
        transcript_text=None,
        fallback_reason=fallback_reason,
        thinking_level=effective_thinking_level,
    )


# ---------------------------------------------------------------------------
# Persistence, Merging & Atomic Write
# ---------------------------------------------------------------------------


def load_profile(path: Path) -> UserProfile:
    with path.open("r", encoding="utf-8") as fh:
        raw = yaml.safe_load(fh) or {}
    return UserProfile.model_validate(raw)


def load_video_sources(path: Path) -> tuple[VideoSourceDefaults, list[VideoSourceConfig]]:
    with path.open("r", encoding="utf-8") as fh:
        raw = yaml.safe_load(fh) or {}
    parsed = VideoSourcesFile.model_validate(raw)
    enabled_sources = [src for src in parsed.sources if src.enabled]
    return parsed.defaults, enabled_sources


def load_existing_skills_dataset(path: Path) -> DailySkillDataset | None:
    if not path.exists():
        return None
    try:
        return DailySkillDataset.model_validate_json(path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Existing daily_skills.json at %s could not be parsed (%s); starting fresh.", path, exc)
        return None


def extract_existing_dedup_keys(dataset: DailySkillDataset | None) -> set[str]:
    if dataset is None:
        return set()
    keys = set(dataset.recommended_dedup_keys)
    for item in dataset.items:
        keys.add(item.dedup_key)
    return keys


def merge_daily_skills_dataset(
    existing: DailySkillDataset | None,
    new_items: list[DailySkillItem],
    run_log: DailyRunLog,
    profile: UserProfile,
    updated_at: str | None = None,
) -> DailySkillDataset:
    """Merge new picks, permanent dedup keys, and daily run logs into a validated dataset."""
    existing_items = list(existing.items) if existing else []
    by_dedup_key: dict[str, DailySkillItem] = {}

    for item in [*new_items, *existing_items]:
        if item.dedup_key not in by_dedup_key:
            by_dedup_key[item.dedup_key] = item

    merged_items = list(by_dedup_key.values())
    merged_items.sort(
        key=lambda it: (it.recommended_date, it.added_at or "", it.score, it.published_at, it.id),
        reverse=True,
    )

    # Permanent historical dedup keys (never drop recommended keys)
    dedup_keys = extract_existing_dedup_keys(existing)
    for item in merged_items:
        dedup_keys.add(item.dedup_key)

    # Merge daily_logs by date (preserving same-day picks if re-run finds 0 additional items)
    logs_by_date: dict[str, DailyRunLog] = {
        log.date: log for log in (existing.daily_logs if existing else [])
    }
    prev_today_log = logs_by_date.get(run_log.date)
    if prev_today_log is not None and prev_today_log.picked_count > 0 and run_log.picked_count == 0:
        # Keep existing picks for today while refreshing warnings/screened counts
        today_ids = [it.id for it in merged_items if it.recommended_date == run_log.date]
        logs_by_date[run_log.date] = DailyRunLog(
            date=run_log.date,
            status="picked",
            picked_count=len(today_ids),
            picked_ids=today_ids,
            candidates_fetched=max(prev_today_log.candidates_fetched, run_log.candidates_fetched),
            candidates_screened=max(prev_today_log.candidates_screened, run_log.candidates_screened),
            top_score=max(
                [s for s in (prev_today_log.top_score, run_log.top_score) if s is not None],
                default=None,
            ),
            note=prev_today_log.note,
            source_warnings=run_log.source_warnings or prev_today_log.source_warnings,
        )
    elif prev_today_log is not None and prev_today_log.picked_count > 0 and run_log.picked_count > 0:
        today_ids = [it.id for it in merged_items if it.recommended_date == run_log.date]
        logs_by_date[run_log.date] = DailyRunLog(
            date=run_log.date,
            status="picked",
            picked_count=len(today_ids),
            picked_ids=today_ids,
            candidates_fetched=prev_today_log.candidates_fetched + run_log.candidates_fetched,
            candidates_screened=prev_today_log.candidates_screened + run_log.candidates_screened,
            top_score=max(
                [s for s in (prev_today_log.top_score, run_log.top_score) if s is not None],
                default=None,
            ),
            note=f"今日精选 {len(today_ids)} 个高含金量 AI 实战视频",
            source_warnings=run_log.source_warnings,
        )
    else:
        logs_by_date[run_log.date] = run_log

    sorted_logs = sorted(logs_by_date.values(), key=lambda lg: lg.date, reverse=True)

    return DailySkillDataset(
        updated_at=updated_at or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        min_score=profile.min_score,
        max_daily_picks=profile.max_daily_picks,
        lookback_days=profile.lookback_days,
        total_items=len(merged_items),
        items=merged_items,
        daily_logs=sorted_logs,
        recommended_dedup_keys=sorted(dedup_keys),
    )


def write_skills_dataset_atomic(dataset: DailySkillDataset, output_path: Path) -> None:
    """Write daily_skills.json.tmp, fsync, re-validate, and atomically rename."""
    sorted_items = sorted(
        dataset.items,
        key=lambda it: (it.recommended_date, it.added_at or "", it.score, it.published_at, it.id),
        reverse=True,
    )
    sorted_logs = sorted(dataset.daily_logs, key=lambda lg: lg.date, reverse=True)
    normalized_dataset = dataset.model_copy(
        update={
            "items": sorted_items,
            "total_items": len(sorted_items),
            "daily_logs": sorted_logs,
        }
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_name(f"{output_path.name}.tmp")
    serialized = json.dumps(normalized_dataset.model_dump(mode="json"), ensure_ascii=False, indent=2) + "\n"

    with tmp_path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(serialized)
        fh.flush()
        os.fsync(fh.fileno())

    DailySkillDataset.model_validate_json(tmp_path.read_text(encoding="utf-8"))
    os.replace(tmp_path, output_path)
    logger.info("Atomically wrote %d skill item(s) and %d daily log(s) to %s", normalized_dataset.total_items, len(normalized_dataset.daily_logs), output_path)


# ---------------------------------------------------------------------------
# Main Entrypoint
# ---------------------------------------------------------------------------


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch whitelisted AI skill videos and synthesize daily_skills.json via Gemini."
    )
    parser.add_argument(
        "--profile",
        type=Path,
        default=DEFAULT_PROFILE_PATH,
        help="Path to personal profile YAML (default: scripts/profile.yaml).",
    )
    parser.add_argument(
        "--sources",
        type=Path,
        default=DEFAULT_SOURCES_PATH,
        help="Path to creator whitelist YAML (default: scripts/video_sources.yaml).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_PATH,
        help="Output path for daily_skills.json (default: web/public/data/daily_skills.json).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Run full fetch + Gemini two-stage funnel and print preview without writing daily_skills.json.",
    )
    parser.add_argument(
        "--skip-gemini",
        action="store_true",
        help="Only test source fetching and deduplication without calling Gemini or writing output.",
    )
    return parser.parse_args(argv)


async def _enrich_winner_context(candidate: RawVideoCandidate) -> tuple[RawVideoCandidate, str | None]:
    """Retrieve YouTube transcript or Bilibili video detail/chapters for a Stage 2 winner."""
    if candidate.platform == "youtube":
        transcript = await asyncio.to_thread(fetch_youtube_transcript_text, candidate.video_id)
        return candidate, transcript

    async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=8.0), follow_redirects=True) as client:
        full_desc, chapters, likes = await fetch_bilibili_video_detail(client, candidate.video_id)
    updated = candidate.model_copy(
        update={
            "description": full_desc or candidate.description,
            "chapters": chapters or candidate.chapters,
            "likes": likes if likes is not None else candidate.likes,
        }
    )
    return updated, None


def build_daily_run_log(
    run_date: str,
    picked_items: list[DailySkillItem],
    candidates_fetched: int,
    candidates_screened: int,
    top_score: int | None,
    min_score: int,
    succeeded_sources: int,
    source_warnings: list[str],
) -> DailyRunLog:
    """Construct an explicit DailyRunLog entry, including 0-pick '宁缺毋滥' days."""
    status: DailyRunStatus
    if picked_items:
        status = "picked"
        note = f"今日精选 {len(picked_items)} 个高含金量 AI 实战视频（最高分 {max(i.score for i in picked_items)}）"
    elif succeeded_sources == 0 and candidates_fetched == 0:
        status = "fetch_error"
        note = "今日所有视频源抓取受限或暂时不可达，已跳过等待下次更新"
    elif candidates_screened == 0:
        status = "no_candidates"
        note = "今日白名单创作者暂无未推荐的新增候选视频 · 宁缺毋滥"
    else:
        status = "no_match"
        top_str = f"最高分 {top_score}" if top_score is not None else "无有效评分"
        note = f"今日共筛选 {candidates_screened} 个候选视频，{top_str} 未达及格线 {min_score} · 宁缺毋滥"

    return DailyRunLog(
        date=run_date,
        status=status,
        picked_count=len(picked_items),
        picked_ids=[it.id for it in picked_items],
        candidates_fetched=candidates_fetched,
        candidates_screened=candidates_screened,
        top_score=top_score,
        note=note,
        source_warnings=source_warnings,
    )


def main(argv: list[str] | None = None) -> int:
    load_dotenv(SCRIPTS_DIR / ".env")
    args = parse_args(argv)

    output_path = args.output.resolve()
    profile = load_profile(args.profile)
    defaults, sources = load_video_sources(args.sources)
    today = today_beijing_date()
    run_date = today.isoformat()

    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    delay_seconds = float(os.getenv("REQUEST_DELAY_SECONDS", "3.0"))
    stage1_thinking_level = get_stage1_thinking_level()
    stage2_thinking_level = get_stage2_thinking_level()

    logger.info(
        "Loaded profile (min_score=%d, max_daily_picks=%d, lookback_days=%d, "
        "enable_native_video_understanding=%s, max_native_video_minutes=%d) and %d enabled video source(s).",
        profile.min_score,
        profile.max_daily_picks,
        profile.lookback_days,
        profile.enable_native_video_understanding,
        profile.max_native_video_minutes,
        len(sources),
    )

    existing_dataset = load_existing_skills_dataset(output_path)
    existing_dedup_keys = extract_existing_dedup_keys(existing_dataset)

    raw_candidates, succeeded, failed, warnings = asyncio.run(
        fetch_all_video_sources(
            sources=sources,
            defaults=defaults,
            lookback_days=profile.lookback_days,
            existing_dedup_keys=existing_dedup_keys,
            today=today,
        )
    )
    deduped = deduplicate_video_candidates(
        candidates=raw_candidates,
        existing_dedup_keys=existing_dedup_keys,
        lookback_days=profile.lookback_days,
        today=today,
    )

    logger.info(
        "Fetch & dedup complete: %d source(s) succeeded, %d warning(s), %d raw -> %d unique candidate(s).",
        succeeded,
        failed,
        len(raw_candidates),
        len(deduped),
    )
    for warn in warnings:
        logger.warning("Source warning: %s", warn)

    if args.skip_gemini:
        for idx, cand in enumerate(deduped, start=1):
            logger.info(
                "[SKIP-GEMINI %d/%d] [%s] %s | %s | %s | %s -> %s",
                idx,
                len(deduped),
                cand.platform,
                cand.creator,
                cand.published_at,
                cand.duration_str,
                cand.title_orig[:70],
                cand.url,
            )
        return 0

    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key or api_key.startswith("your_") or "placeholder" in api_key.lower():
        logger.error(
            "GEMINI_API_KEY is missing or still a placeholder. Configure scripts/.env or pass --skip-gemini."
        )
        return 2

    genai_client = genai.Client(api_key=api_key)

    # Stage 1: Gemini Screening
    scores: list[CandidateScore] = []
    if deduped:
        logger.info(
            "Stage 1: Screening %d candidate(s) via %s (thinking_level=%s)...",
            len(deduped),
            model_name,
            stage1_thinking_level,
        )
        scores = screen_candidates_with_gemini(
            client=genai_client,
            model_name=model_name,
            profile=profile,
            candidates=deduped,
            delay_seconds=delay_seconds,
            thinking_level=stage1_thinking_level,
        )

    winners, top_score = select_winners(
        candidates=deduped,
        scores=scores,
        min_score=profile.min_score,
        max_daily_picks=profile.max_daily_picks,
    )

    logger.info(
        "Stage 1 result: %d evaluated, top_score=%s, %d winner(s) passed min_score=%d.",
        len(scores),
        top_score,
        len(winners),
        profile.min_score,
    )
    for sc in sorted(scores, key=lambda s: s.score, reverse=True)[:8]:
        logger.info(
            "  Score %3d | id=%s | goal=%s | reject=%s",
            sc.score,
            sc.candidate_id,
            sc.matched_goal,
            sc.reject_reason or "-",
        )

    # Stage 2: A + B Synthesis ONLY for winners (0..max_daily_picks)
    picked_items: list[DailySkillItem] = []
    for idx, (cand, sc) in enumerate(winners, start=1):
        logger.info(
            "Stage 2 [%d/%d]: Enriching & synthesizing [%s] %s (score=%d, thinking_level=%s)...",
            idx,
            len(winners),
            cand.platform,
            cand.title_orig[:65],
            sc.score,
            stage2_thinking_level,
        )
        if cand.platform == "youtube":
            item = synthesize_youtube_skill_with_fallback(
                client=genai_client,
                model_name=model_name,
                profile=profile,
                candidate=cand,
                score_info=sc,
                recommended_date=run_date,
                thinking_level=stage2_thinking_level,
            )
        else:
            enriched_cand, transcript = asyncio.run(_enrich_winner_context(cand))
            logger.info(
                "  Content basis for %s: %s",
                cand.video_id,
                f"transcript ({len(transcript)} chars)" if transcript else "metadata_only",
            )
            item = synthesize_skill_with_gemini(
                client=genai_client,
                model_name=model_name,
                profile=profile,
                candidate=enriched_cand,
                score_info=sc,
                recommended_date=run_date,
                transcript_text=transcript,
                thinking_level=stage2_thinking_level,
            )
        if item is not None:
            picked_items.append(item)
        if idx < len(winners) and delay_seconds > 0:
            time.sleep(delay_seconds)

    run_log = build_daily_run_log(
        run_date=run_date,
        picked_items=picked_items,
        candidates_fetched=len(raw_candidates),
        candidates_screened=len(deduped),
        top_score=top_score,
        min_score=profile.min_score,
        succeeded_sources=succeeded,
        source_warnings=warnings,
    )

    if args.dry_run:
        logger.info("[DRY-RUN] DailyRunLog: %s", run_log.model_dump(mode="json"))
        for idx, item in enumerate(picked_items, start=1):
            logger.info(
                "[DRY-RUN PICK %d/%d]\n%s",
                idx,
                len(picked_items),
                json.dumps(item.model_dump(mode="json"), ensure_ascii=False, indent=2),
            )
        logger.info("[DRY-RUN] Finished cleanly without writing %s.", output_path)
        return 0

    dataset = merge_daily_skills_dataset(
        existing=existing_dataset,
        new_items=picked_items,
        run_log=run_log,
        profile=profile,
    )
    write_skills_dataset_atomic(dataset, output_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
