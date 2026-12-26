---
title: 现代 Python AI 工程化实战要点
date: 2026-12-23
category: AI 工程实践
tags: [Python, uv, Pydantic, AsyncIO, Engineering]
summary: 总结构建低资源、高可靠 AI 数据管线的核心工程实践：uv 环境管理、Pydantic v2 强类型校验、httpx 异步限流并发与原子文件写入。
---

## 1. 使用 `uv` 统一依赖与锁文件

在轻量级自动化脚本与 VPS 定时任务场景下，`uv` 以极低内存开销和毫秒级依赖解析替代了传统的 `pip + venv + poetry` 组合：

```bash
# 初始化项目并固定 Python 版本
uv init --python 3.12

# 添加生产依赖与开发测试依赖
uv add httpx pydantic google-genai python-dotenv pyyaml
uv add --dev pytest

# 严格按照 uv.lock 同步并运行脚本
uv sync --frozen
uv run fetch_and_build.py --dry-run
```

---

## 2. Pydantic v2 数据边界校验与结构化输出

在对接外部 RSS/API 与大模型返回结果时，**绝不信任裸字典（`dict`）**。通过 Pydantic v2 同时完成两件事：
1. 生成标准 JSON Schema 传给大模型 `response_format`，在解码阶段约束输出结构；
2. 落盘前执行严格反序列化校验，阻断残缺字段流入静态前端。

```python
from typing import Literal
from pydantic import BaseModel, Field

Category = Literal["paper", "release", "opensource", "engineering"]


class RefinedDigest(BaseModel):
    title_zh: str = Field(..., min_length=4, max_length=120)
    tldr: list[str] = Field(..., min_length=3, max_length=3)
    why_it_matters: str = Field(..., min_length=8, max_length=240)
    tags: list[str] = Field(..., min_length=2, max_length=5)
    category: Category


# 导出标准 JSON Schema 供 Gemini Interactions API 使用
schema = RefinedDigest.model_json_schema()
```

---

## 3. `httpx` 异步抓取 + `Semaphore` 并发限流与单源隔离

当批量拉取多个公开数据源时，使用 `asyncio.Semaphore` 限制最大并发，并用独立 `try/except` 保证**单个源超时不影响整体管线**：

```python
import asyncio
import httpx


async def fetch_with_isolation(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    url: str,
) -> tuple[str, str | None]:
    async with sem:
        try:
            resp = await client.get(url)
            resp.raise_for_status()
            return url, resp.text
        except httpx.HTTPError as exc:
            print(f"[WARN] Failed {url}: {exc}")
            return url, None


async def batch_fetch(urls: list[str], concurrency: int = 5) -> dict[str, str]:
    sem = asyncio.Semaphore(concurrency)
    timeout = httpx.Timeout(20.0, connect=10.0)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        pairs = await asyncio.gather(*(fetch_with_isolation(client, sem, u) for u in urls))
    return {u: body for u, body in pairs if body is not None}
```

---

## 4. 原子写入（Atomic Write）防止前端白屏

如果定时脚本直接以 `"w"` 模式覆盖线上静态 `data.json`，一旦进程中途被中断（例如 OOM 或超时信号），文件会被截断为半截 JSON，导致所有访客前端解析报错白屏。

正确做法：**先写临时文件 -> `fsync` 落盘 -> 回读校验 -> `os.replace()` 原子替换**。在 POSIX 与现代 Windows 上，`os.replace` 同目录重命名具备原子性：

```python
import os
from pathlib import Path
from pydantic import BaseModel


def write_json_atomic(model: BaseModel, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f"{target.name}.tmp")
    payload = model.model_dump_json(indent=2) + "\n"

    with tmp_path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(payload)
        fh.flush()
        os.fsync(fh.fileno())

    # 回读确认 JSON 完整合法后再原子替换
    type(model).model_validate_json(tmp_path.read_text(encoding="utf-8"))
    os.replace(tmp_path, target)
```

---

## 5. 小结清单

| 工程维度 | 推荐实践 | 收益 |
| :--- | :--- | :--- |
| 依赖管理 | `uv` + `uv.lock` | 极速解析、跨 Windows/Linux 环境完全一致 |
| 数据契约 | Pydantic v2 边界校验 | 杜绝脏数据、直接驱动 LLM 结构化输出 |
| 网络抓取 | `httpx.AsyncClient` + 单源异常隔离 | 零浏览器开销、单源故障不影响整体更新 |
| 静态文件更新 | `.tmp` + `fsync` + `os.replace` | 彻底消除并发读取半截文件导致的白屏风险 |
