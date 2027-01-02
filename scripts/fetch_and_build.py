#!/usr/bin/env python3
"""Scheduled AI Frontier Hub data fetcher & Gemini digest pipeline.

Features:
- Async fetching of public RSS feeds & official open APIs via httpx (no headless browsers)
- Per-source fault isolation (single source timeout/error never aborts the pipeline)
- Canonical URL & ArXiv ID deduplication to prevent redundant Gemini API calls
- Structured Chinese digest refinement via google-genai Interactions API (gemini-3.5-flash-lite)
- 30-day rolling retention window & atomic .tmp -> os.replace() JSON write
"""

from __future__ import annotations

import argparse
import asyncio
from collections import defaultdict, deque
import hashlib
import html
import json
import logging
import os
import re
import time
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import feedparser
import httpx
import yaml
from dotenv import load_dotenv
from google import genai

from models import FeedDataset, FeedItem, RawCandidate, RefinedDigest, SourceConfig, SourcesFile

SCRIPTS_DIR = Path(__file__).resolve().parent
DEFAULT_SOURCES_PATH = SCRIPTS_DIR / "sources.yaml"
DEFAULT_OUTPUT_PATH = SCRIPTS_DIR.parent / "web" / "public" / "data" / "data.json"

USER_AGENT = "ai-frontier-hub-fetcher/1.0 (+https://node.lfly520.top)"
TRACKING_QUERY_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "ref",
    "source",
    "fbclid",
    "gclid",
}

ARXIV_ID_RE = re.compile(
    r"(?:arxiv\.org/(?:abs|pdf|html)/|huggingface\.co/papers/)(\d{4}\.\d{4,5})(?:v\d+)?",
    re.IGNORECASE,
)
HTML_TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")

DEFAULT_GITHUB_TRENDING_QUERY = "topic:llm stars:>=50"
DEFAULT_GITHUB_TRENDING_WINDOW_DAYS = 30

# Priority & soft quota ratios used when a single publication day exceeds MAX_ITEMS_PER_RUN.
# High-signal lab releases & engineering blogs are protected from being crowded out by ArXiv floods.
CATEGORY_PRIORITY: tuple[str, ...] = ("release", "engineering", "opensource", "paper")
CATEGORY_QUOTA_RATIOS: dict[str, float] = {
    "release": 0.30,
    "engineering": 0.20,
    "opensource": 0.20,
    "paper": 0.30,
}
OVERFLOW_CATEGORY_ORDER: tuple[str, ...] = ("release", "engineering", "paper", "opensource")

SYSTEM_INSTRUCTION = """你是一位资深的 AI 工程与前沿研究编辑，正在为个人 AI 技术观察站（面向计算机专业与 AI 工程方向读者）提炼每日高信息密度技术速览。
请严格遵守以下规则：
1. 忠实于输入的标题与摘要，不编造未提及的数据或实验结论。
2. 输出严格符合给定 JSON Schema 的合法 JSON。
3. title_zh 应准确、凝练、专业自然，保留必要的英文核心专有名词（如 MoE、KV Cache、RLVR、Agent）。
4. tldr 必须恰好 3 条，分别聚焦：(1) 解决的核心问题或背景；(2) 核心技术方法、架构或特性；(3) 关键结果、性能提升或实际工程落地意义。每条精炼在 25~70 字左右。
5. why_it_matters 用一句高信息密度的中文说明值得关注与学习的理由。
6. tags 给出 2~5 个简短精准的技术关键词（如 ["Transformer", "Inference", "vLLM"]）。
7. category 只能是 paper / release / opensource / engineering 之一。"""

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("ai-frontier-hub")


def clean_text(raw: str, max_len: int = 1800) -> str:
    """Strip HTML tags, unescape entities, collapse whitespace, and truncate safely."""
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    no_tags = HTML_TAG_RE.sub(" ", unescaped)
    collapsed = WHITESPACE_RE.sub(" ", no_tags).strip()
    if len(collapsed) > max_len:
        return collapsed[:max_len].rstrip() + "..."
    return collapsed


def canonicalize_url(url: str) -> str:
    """Normalize URL for stable deduplication (drop tracking params and trailing slash)."""
    parts = urlsplit(url.strip())
    scheme = parts.scheme.lower() or "https"
    netloc = parts.netloc.lower()
    path = parts.path.rstrip("/") or "/"
    filtered_query = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=False)
        if k.lower() not in TRACKING_QUERY_PARAMS
    ]
    filtered_query.sort()
    return urlunsplit((scheme, netloc, path, urlencode(filtered_query), ""))


def compute_dedup_key(url: str) -> str:
    """Compute canonical deduplication key, unifying ArXiv and HuggingFace Daily Papers IDs."""
    arxiv_match = ARXIV_ID_RE.search(url)
    if arxiv_match:
        return f"arxiv:{arxiv_match.group(1)}"
    return canonicalize_url(url)


def make_item_id(dedup_key: str) -> str:
    """Return deterministic 12-char SHA-256 hex digest."""
    return hashlib.sha256(dedup_key.encode("utf-8")).hexdigest()[:12]


def parse_to_iso_date(raw_value: Any, fallback_today: date | None = None) -> str:
    """Convert ISO strings, RFC-2822 dates, or feedparser struct_time to YYYY-MM-DD."""
    fallback = fallback_today or datetime.now(UTC).date()
    if raw_value is None:
        return fallback.isoformat()

    if isinstance(raw_value, time.struct_time):
        return date(raw_value.tm_year, raw_value.tm_mon, raw_value.tm_mday).isoformat()

    if isinstance(raw_value, str):
        text = raw_value.strip()
        if not text:
            return fallback.isoformat()
        # Try ISO-8601 prefix first
        iso_prefix = text[:10]
        try:
            return date.fromisoformat(iso_prefix).isoformat()
        except ValueError:
            pass
        # Try full ISO datetime
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
            return dt.date().isoformat()
        except ValueError:
            pass
        # Try RFC-2822 (common in RSS)
        try:
            dt = parsedate_to_datetime(text)
            return dt.date().isoformat()
        except (TypeError, ValueError):
            pass

    return fallback.isoformat()


def load_sources(path: Path) -> list[SourceConfig]:
    with path.open("r", encoding="utf-8") as fh:
        raw = yaml.safe_load(fh)
    parsed = SourcesFile.model_validate(raw)
    return [src for src in parsed.sources if src.enabled]


async def fetch_hf_papers(client: httpx.AsyncClient, source: SourceConfig) -> list[RawCandidate]:
    resp = await client.get(source.url)
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, list):
        return []

    candidates: list[RawCandidate] = []
    for entry in payload[: source.max_items]:
        paper = entry.get("paper") or {}
        paper_id = str(paper.get("id") or entry.get("id") or "").strip()
        title = clean_text(str(entry.get("title") or paper.get("title") or ""), max_len=300)
        summary = clean_text(str(entry.get("summary") or paper.get("summary") or ""))
        if not title:
            continue
        url = f"https://huggingface.co/papers/{paper_id}" if paper_id else str(entry.get("url") or "").strip()
        if not url.startswith("http"):
            continue
        published_at = parse_to_iso_date(entry.get("publishedAt") or paper.get("publishedAt"))
        dedup_key = compute_dedup_key(url)
        candidates.append(
            RawCandidate(
                id=make_item_id(dedup_key),
                dedup_key=dedup_key,
                title_orig=title,
                url=url,
                source=source.name,
                default_category=source.default_category,
                published_at=published_at,
                raw_summary=summary,
            )
        )
    return candidates


async def fetch_rss_source(client: httpx.AsyncClient, source: SourceConfig) -> list[RawCandidate]:
    resp = await client.get(source.url)
    resp.raise_for_status()
    parsed = feedparser.parse(resp.text)
    entries = getattr(parsed, "entries", []) or []

    candidates: list[RawCandidate] = []
    for entry in entries[: source.max_items]:
        title = clean_text(str(entry.get("title") or ""), max_len=300)
        url = str(entry.get("link") or "").strip()
        if not title or not url.startswith("http"):
            continue
        raw_desc = (
            entry.get("summary")
            or entry.get("description")
            or (entry.get("content", [{}])[0].get("value") if entry.get("content") else "")
            or ""
        )
        summary = clean_text(str(raw_desc))
        published_at = parse_to_iso_date(
            entry.get("published_parsed")
            or entry.get("updated_parsed")
            or entry.get("published")
            or entry.get("updated")
        )
        dedup_key = compute_dedup_key(url)
        candidates.append(
            RawCandidate(
                id=make_item_id(dedup_key),
                dedup_key=dedup_key,
                title_orig=title,
                url=url,
                source=source.name,
                default_category=source.default_category,
                published_at=published_at,
                raw_summary=summary,
            )
        )
    return candidates


def build_github_search_query(
    base_query: str | None,
    today_utc: date | None = None,
    window_days: int = DEFAULT_GITHUB_TRENDING_WINDOW_DAYS,
) -> str:
    """Build a GitHub repository search query that surfaces rising recent repos instead of legacy giants."""
    today = today_utc or datetime.now(UTC).date()
    effective_window = max(1, window_days)
    since_date = (today - timedelta(days=effective_window)).isoformat()

    parts = [(base_query or DEFAULT_GITHUB_TRENDING_QUERY).strip() or DEFAULT_GITHUB_TRENDING_QUERY]
    lowered = parts[0].lower()
    if "created:" not in lowered and "pushed:" not in lowered:
        parts.append(f"created:>={since_date}")
    if "archived:" not in lowered:
        parts.append("archived:false")
    if "fork:" not in lowered:
        parts.append("fork:false")
    return " ".join(parts)


def build_github_api_headers(token: str | None = None) -> dict[str, str]:
    """Build GitHub REST API headers, attaching Bearer auth when GITHUB_TOKEN is configured."""
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    raw_token = (os.getenv("GITHUB_TOKEN") if token is None else token) or ""
    cleaned = raw_token.strip()
    if cleaned and not cleaned.startswith("your_") and "placeholder" not in cleaned.lower():
        headers["Authorization"] = f"Bearer {cleaned}"
    return headers


async def fetch_github_search(client: httpx.AsyncClient, source: SourceConfig) -> list[RawCandidate]:
    window_days = int(os.getenv("GITHUB_TRENDING_WINDOW_DAYS", str(DEFAULT_GITHUB_TRENDING_WINDOW_DAYS)))
    full_query = build_github_search_query(source.query, window_days=window_days)
    resp = await client.get(
        source.url,
        params={
            "q": full_query,
            "sort": "stars",
            "order": "desc",
            "per_page": str(source.max_items),
        },
        headers=build_github_api_headers(),
    )
    resp.raise_for_status()
    payload = resp.json()
    items = payload.get("items") or []

    candidates: list[RawCandidate] = []
    for repo in items[: source.max_items]:
        full_name = str(repo.get("full_name") or "").strip()
        url = str(repo.get("html_url") or "").strip()
        if not full_name or not url.startswith("http"):
            continue
        desc = clean_text(str(repo.get("description") or "No description provided."), max_len=800)
        stars = repo.get("stargazers_count", 0)
        language = repo.get("language") or "Unknown"
        topics = ", ".join((repo.get("topics") or [])[:6])
        created_at = parse_to_iso_date(repo.get("created_at"))
        summary = (
            f"Repository: {full_name} | Stars: {stars} | Created: {created_at} | "
            f"Language: {language} | Topics: {topics} | Description: {desc}"
        )
        published_at = parse_to_iso_date(repo.get("pushed_at") or repo.get("created_at") or repo.get("updated_at"))
        dedup_key = compute_dedup_key(url)
        candidates.append(
            RawCandidate(
                id=make_item_id(dedup_key),
                dedup_key=dedup_key,
                title_orig=f"{full_name}: {desc[:110]}",
                url=url,
                source=source.name,
                default_category=source.default_category,
                published_at=published_at,
                raw_summary=summary,
            )
        )
    return candidates


async def fetch_single_source(client: httpx.AsyncClient, source: SourceConfig) -> tuple[str, list[RawCandidate], str | None]:
    """Fetch one source safely; never raises so sibling sources remain unaffected."""
    try:
        if source.type == "hf_papers":
            rows = await fetch_hf_papers(client, source)
        elif source.type == "rss":
            rows = await fetch_rss_source(client, source)
        elif source.type == "github_search":
            rows = await fetch_github_search(client, source)
        else:
            return source.name, [], f"Unsupported source type: {source.type}"
        logger.info("Fetched %d candidate(s) from [%s]", len(rows), source.name)
        return source.name, rows, None
    except Exception as exc:
        logger.warning("Source [%s] failed and was skipped: %s", source.name, exc)
        return source.name, [], str(exc)


async def fetch_all_sources(sources: list[SourceConfig]) -> tuple[list[RawCandidate], int, int]:
    """Fetch all enabled sources concurrently with shared httpx AsyncClient."""
    timeout = httpx.Timeout(20.0, connect=10.0)
    headers = {"User-Agent": USER_AGENT}
    async with httpx.AsyncClient(timeout=timeout, headers=headers, follow_redirects=True) as client:
        tasks = [fetch_single_source(client, src) for src in sources]
        results = await asyncio.gather(*tasks)

    all_candidates: list[RawCandidate] = []
    succeeded = 0
    failed = 0
    for _name, rows, err in results:
        if err is None and rows:
            succeeded += 1
            all_candidates.extend(rows)
        elif err is None:
            succeeded += 1
        else:
            failed += 1
    return all_candidates, succeeded, failed


def load_existing_dataset(path: Path) -> list[FeedItem]:
    """Load existing items from data.json if present and valid."""
    if not path.exists():
        return []
    try:
        raw_text = path.read_text(encoding="utf-8")
        dataset = FeedDataset.model_validate_json(raw_text)
        return dataset.items
    except Exception as exc:
        logger.warning("Existing dataset at %s could not be parsed (%s); starting fresh.", path, exc)
        return []


def deduplicate_candidates(
    candidates: list[RawCandidate],
    existing_items: list[FeedItem],
    retention_days: int,
    today_utc: date | None = None,
) -> list[RawCandidate]:
    """Remove candidates already in existing_items, duplicates across sources, or older than retention window."""
    today = today_utc or datetime.now(UTC).date()
    cutoff = today - timedelta(days=retention_days)

    seen_ids: set[str] = set()
    seen_keys: set[str] = set()
    for item in existing_items:
        seen_ids.add(item.id)
        seen_keys.add(compute_dedup_key(item.url))
        seen_keys.add(canonicalize_url(item.url))

    unique_new: list[RawCandidate] = []
    for cand in candidates:
        cand_date = date.fromisoformat(cand.published_at)
        if cand_date < cutoff:
            continue
        canon_url = canonicalize_url(cand.url)
        if cand.id in seen_ids or cand.dedup_key in seen_keys or canon_url in seen_keys:
            continue
        seen_ids.add(cand.id)
        seen_keys.add(cand.dedup_key)
        seen_keys.add(canon_url)
        unique_new.append(cand)

    # Preserve upstream ranking / source order within each publication date (stable sort)
    unique_new.sort(key=lambda c: c.published_at, reverse=True)
    return unique_new


def _pop_round_robin(queues: list[deque[RawCandidate]], limit: int) -> list[RawCandidate]:
    """Pop up to `limit` items fairly across source queues in round-robin order."""
    picked: list[RawCandidate] = []
    while len(picked) < limit:
        progressed = False
        for queue in queues:
            if not queue:
                continue
            picked.append(queue.popleft())
            progressed = True
            if len(picked) >= limit:
                break
        if not progressed:
            break
    return picked


def select_candidates(
    candidates: list[RawCandidate],
    max_items: int,
) -> list[RawCandidate]:
    """Select up to `max_items` candidates newest-date-first with same-day category quotas & source round-robin.

    When a single publication date contains more candidates than the remaining budget:
    1. Pass 1 enforces soft per-category quotas in priority order (release -> engineering -> opensource -> paper)
       and round-robins across sources within each category so ArXiv floods never crowd out lab announcements.
    2. Pass 2 distributes any unused budget fairly across remaining source queues (prioritizing release/engineering
       overflow, then round-robin across remaining paper/opensource sources).
    """
    if max_items <= 0 or not candidates:
        return []

    by_date: dict[str, list[RawCandidate]] = defaultdict(list)
    for cand in candidates:
        by_date[cand.published_at].append(cand)

    selected: list[RawCandidate] = []

    for pub_date in sorted(by_date.keys(), reverse=True):
        remaining = max_items - len(selected)
        if remaining <= 0:
            break

        day_items = by_date[pub_date]

        # Group by category -> source while preserving each source's original ranking order
        by_cat_source: dict[str, dict[str, deque[RawCandidate]]] = {
            cat: {} for cat in CATEGORY_PRIORITY
        }
        for cand in day_items:
            cat_bucket = by_cat_source.setdefault(cand.default_category, {})
            if cand.source not in cat_bucket:
                cat_bucket[cand.source] = deque()
            cat_bucket[cand.source].append(cand)

        category_order = list(CATEGORY_PRIORITY) + [
            cat for cat in by_cat_source if cat not in CATEGORY_PRIORITY
        ]

        # If the entire day fits inside remaining budget, take all in priority + source round-robin order
        if len(day_items) <= remaining:
            for cat in category_order:
                queues = list(by_cat_source[cat].values())
                selected.extend(_pop_round_robin(queues, len(day_items)))
            continue

        day_picked: list[RawCandidate] = []

        # Pass 1: per-category quota reservation with intra-category source round-robin
        for cat in category_order:
            slots_left = remaining - len(day_picked)
            if slots_left <= 0:
                break
            queues = list(by_cat_source[cat].values())
            if not any(queues):
                continue
            ratio = CATEGORY_QUOTA_RATIOS.get(cat, 0.20)
            quota = min(slots_left, max(1, int(remaining * ratio + 0.5)))
            day_picked.extend(_pop_round_robin(queues, quota))

        # Pass 2: backfill any remaining same-day slots fairly across leftover source queues
        slots_left = remaining - len(day_picked)
        if slots_left > 0:
            overflow_order = list(OVERFLOW_CATEGORY_ORDER) + [
                cat for cat in category_order if cat not in OVERFLOW_CATEGORY_ORDER
            ]
            # Let high-signal lab releases/engineering overflow first, then round-robin paper/opensource sources
            for priority_cat in ("release", "engineering"):
                if slots_left <= 0:
                    break
                queues = [q for q in by_cat_source.get(priority_cat, {}).values() if q]
                if queues:
                    extra = _pop_round_robin(queues, slots_left)
                    day_picked.extend(extra)
                    slots_left = remaining - len(day_picked)

            if slots_left > 0:
                leftover_queues: list[deque[RawCandidate]] = []
                for cat in overflow_order:
                    if cat in ("release", "engineering"):
                        continue
                    leftover_queues.extend(q for q in by_cat_source.get(cat, {}).values() if q)
                day_picked.extend(_pop_round_robin(leftover_queues, slots_left))

        selected.extend(day_picked)

    return selected


def strip_json_fence(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def refine_candidate_with_gemini(
    client: genai.Client,
    model_name: str,
    candidate: RawCandidate,
    max_retries: int = 2,
) -> FeedItem | None:
    """Use google-genai Interactions API structured output to generate Chinese digest fields."""
    user_prompt = (
        f"来源：{candidate.source}\n"
        f"默认参考分类：{candidate.default_category}\n"
        f"发布日期：{candidate.published_at}\n"
        f"原文标题：{candidate.title_orig}\n"
        f"原文链接：{candidate.url}\n"
        f"原文摘要：\n{candidate.raw_summary or '(无额外摘要，请基于标题与来源提炼)'}"
    )

    schema = RefinedDigest.model_json_schema()

    for attempt in range(max_retries + 1):
        try:
            interaction = client.interactions.create(
                model=model_name,
                input=user_prompt,
                system_instruction=SYSTEM_INSTRUCTION,
                store=False,
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": schema,
                },
            )
            raw_output = strip_json_fence(interaction.output_text or "")
            digest = RefinedDigest.model_validate_json(raw_output)
            return FeedItem(
                id=candidate.id,
                title_zh=digest.title_zh.strip(),
                title_orig=candidate.title_orig,
                url=candidate.url,
                source=candidate.source,
                category=digest.category,
                published_at=candidate.published_at,
                fetched_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                tldr=[point.strip() for point in digest.tldr],
                why_it_matters=digest.why_it_matters.strip(),
                tags=[tag.strip() for tag in digest.tags if tag.strip()],
            )
        except Exception as exc:
            err_msg = str(exc)
            is_retryable = any(code in err_msg for code in ("429", "500", "502", "503", "504", "RESOURCE_EXHAUSTED"))
            if is_retryable and attempt < max_retries:
                backoff = (attempt + 1) * 5.0
                logger.warning(
                    "Gemini transient error for '%s' (attempt %d/%d): %s; retrying in %.1fs",
                    candidate.title_orig[:50],
                    attempt + 1,
                    max_retries + 1,
                    err_msg,
                    backoff,
                )
                time.sleep(backoff)
                continue
            logger.error("Gemini refinement failed for '%s': %s", candidate.title_orig[:60], exc)
            return None
    return None


def prune_and_sort_items(
    existing_items: list[FeedItem],
    new_items: list[FeedItem],
    retention_days: int = 30,
    today_utc: date | None = None,
) -> list[FeedItem]:
    """Merge existing + new items, enforce rolling retention window, deduplicate, and sort descending."""
    today = today_utc or datetime.now(UTC).date()
    cutoff = today - timedelta(days=retention_days)

    by_id: dict[str, FeedItem] = {}
    seen_keys: set[str] = set()

    for item in [*new_items, *existing_items]:
        item_date = date.fromisoformat(item.published_at)
        if item_date < cutoff:
            continue
        key = compute_dedup_key(item.url)
        if item.id in by_id or key in seen_keys:
            continue
        by_id[item.id] = item
        seen_keys.add(key)

    merged = list(by_id.values())
    merged.sort(key=lambda it: (it.published_at, it.fetched_at or "", it.id), reverse=True)
    return merged


def write_dataset_atomic(dataset: FeedDataset, output_path: Path) -> None:
    """Write data.json.tmp, fsync, re-validate JSON, and atomically rename to data.json."""
    sorted_items = sorted(
        dataset.items,
        key=lambda it: (it.published_at, it.fetched_at or "", it.id),
        reverse=True,
    )
    normalized_dataset = dataset.model_copy(
        update={"items": sorted_items, "total_count": len(sorted_items)}
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_name(f"{output_path.name}.tmp")
    serialized = json.dumps(normalized_dataset.model_dump(mode="json"), ensure_ascii=False, indent=2) + "\n"

    with tmp_path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(serialized)
        fh.flush()
        os.fsync(fh.fileno())

    # Verify serialized file parses cleanly back into FeedDataset before atomic swap
    FeedDataset.model_validate_json(tmp_path.read_text(encoding="utf-8"))
    os.replace(tmp_path, output_path)
    logger.info("Atomically wrote %d item(s) to %s", normalized_dataset.total_count, output_path)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Fetch AI frontier feeds and build static data.json.")
    parser.add_argument(
        "--sources",
        type=Path,
        default=DEFAULT_SOURCES_PATH,
        help="Path to sources.yaml (default: scripts/sources.yaml).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Output path for data.json (overrides OUTPUT_JSON_PATH in .env).",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Maximum new items to refine in this run (overrides MAX_ITEMS_PER_RUN).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Fetch real sources and run deduplication without calling Gemini or writing data.json.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    load_dotenv(SCRIPTS_DIR / ".env")
    args = parse_args(argv)

    env_output = os.getenv("OUTPUT_JSON_PATH")
    if args.output is not None:
        output_path = args.output.resolve()
    elif env_output:
        raw_out = Path(env_output)
        output_path = raw_out if raw_out.is_absolute() else (SCRIPTS_DIR / raw_out).resolve()
    else:
        output_path = DEFAULT_OUTPUT_PATH.resolve()

    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    delay_seconds = float(os.getenv("REQUEST_DELAY_SECONDS", "4.0"))
    max_items = args.limit if args.limit is not None else int(os.getenv("MAX_ITEMS_PER_RUN", "15"))
    retention_days = int(os.getenv("RETENTION_DAYS", "30"))

    sources = load_sources(args.sources)
    logger.info("Loaded %d enabled source(s) from %s", len(sources), args.sources)

    candidates, succeeded, failed = asyncio.run(fetch_all_sources(sources))
    logger.info(
        "Fetch complete: %d source(s) succeeded, %d failed, %d raw candidate(s).",
        succeeded,
        failed,
        len(candidates),
    )

    existing_items = load_existing_dataset(output_path)
    new_candidates = deduplicate_candidates(candidates, existing_items, retention_days=retention_days)
    selected = select_candidates(new_candidates, max_items=max(0, max_items))

    logger.info(
        "Deduplication complete: %d existing item(s), %d unique new candidate(s), %d selected (limit=%d).",
        len(existing_items),
        len(new_candidates),
        len(selected),
        max_items,
    )

    if args.dry_run:
        for idx, cand in enumerate(selected, start=1):
            logger.info("[DRY-RUN %d/%d] (%s | %s) %s -> %s", idx, len(selected), cand.source, cand.published_at, cand.title_orig[:70], cand.url)
        return 0 if succeeded > 0 else 1

    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key or api_key.startswith("your_") or "placeholder" in api_key.lower():
        logger.error(
            "GEMINI_API_KEY is missing or still a placeholder. Copy scripts/.env.example to scripts/.env and configure a valid key."
        )
        return 2

    genai_client = genai.Client(api_key=api_key)
    refined_items: list[FeedItem] = []

    for idx, cand in enumerate(selected, start=1):
        logger.info("[%d/%d] Refining via %s: %s", idx, len(selected), model_name, cand.title_orig[:70])
        refined = refine_candidate_with_gemini(genai_client, model_name, cand)
        if refined is not None:
            refined_items.append(refined)
        if idx < len(selected) and delay_seconds > 0:
            time.sleep(delay_seconds)

    merged_items = prune_and_sort_items(existing_items, refined_items, retention_days=retention_days)
    dataset = FeedDataset(
        updated_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        total_count=len(merged_items),
        items=merged_items,
    )
    write_dataset_atomic(dataset, output_path)
    logger.info(
        "Pipeline finished: added %d refined item(s); dataset now holds %d item(s).",
        len(refined_items),
        dataset.total_count,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
