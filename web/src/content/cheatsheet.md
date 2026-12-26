---
title: 开发与 AI 工具速查表
---

高频 AI 工程、包管理、版本控制与通用 Linux 基础命令备忘。所有代码块均支持右上角一键复制。

## uv 现代 Python 包与环境管理

`uv` 是面向现代 Python 项目的高性能一体化工具，兼顾依赖锁定、虚拟环境隔离与脚本直接运行。

```bash
# 1. 创建/同步当前项目虚拟环境（根据 pyproject.toml 与 uv.lock）
uv sync

# 2. 添加或移除项目依赖
uv add httpx pydantic google-genai python-dotenv pyyaml
uv add --dev pytest ruff
uv remove <package-name>

# 3. 无需手动 activate，直接在项目环境中运行脚本或测试
uv run fetch_and_build.py --dry-run
uv run pytest -v

# 4. 升级锁文件中的所有依赖并查看依赖树
uv lock --upgrade
uv tree --depth 2
```

---

## Git 日常开发与安全提交

日常分支协作、暂存区审查与安全门禁配合习惯（严禁使用 `--no-verify` 绕过本地提交前安全扫描）。

```bash
# 查看简洁状态与暂存区差异（提交前必查）
git status -sb
git diff --cached --stat

# 常规安全提交流程（自动触发 .git/hooks/pre-commit 密钥扫描）
git add -p
git commit -m "feat: update frontier digest pipeline"
git push origin main

# 安全撤销上一次 commit（保留工作区与暂存区改动）
git reset --soft HEAD~1

# 清理已被 .gitignore 规则覆盖但曾经被误追踪的缓存文件（不删本地文件）
git rm --cached scripts/.env

# 查看紧凑提交历史图
git log --oneline --graph --decorate -n 15
```

---

## Gemini API (`google-genai`) 最新模型与接口速查

> **注意**：官方 Python SDK 请使用 `google-genai >= 3.8.0`（废弃旧版 `google-generativeai`）。从 `gemini-3.5-flash-lite` / `gemini-3.6-flash` 起，`temperature`、`top_p`、`top_k` 参数已废弃，请改用 `system_instruction` 与 `response_format` 控制输出确定性。

| 模型标识 | 定位与适用场景 | 上下文窗口 (入/出) | 免费层支持 |
| :--- | :--- | :--- | :--- |
| `gemini-3.5-flash-lite` | 高吞吐、低延迟批处理摘要与信息抽取（本站默认） | 1M / 65K | 支持 Free Tier |
| `gemini-helium` | 日常对话、编码与通用 Agent 默认平衡模型 | 1M / 65K | 支持 Free Tier |
| `gemini-4-neon` | 前沿推理与快速端到端复杂任务 | 1M / 65K | 视套餐额度 |
| `gemini-embedding-2` | 多模态向量检索与 RAG 语义索引 | 专用 Embedding | 支持 |

```python
from google import genai
from pydantic import BaseModel, Field


class SummaryOut(BaseModel):
    title_zh: str = Field(description="凝练的中文标题")
    bullets: list[str] = Field(min_length=3, max_length=3)


# 默认自动读取环境变量 GEMINI_API_KEY
client = genai.Client()

# 使用新版 Interactions API + 强约束 JSON Schema（批处理建议设 store=False）
interaction = client.interactions.create(
    model="gemini-3.5-flash-lite",
    system_instruction="你是严谨的 AI 技术编辑，严格按 JSON Schema 输出中文摘要。",
    input="请提炼这篇论文的核心贡献...",
    store=False,
    response_format={
        "type": "text",
        "mime_type": "application/json",
        "schema": SummaryOut.model_json_schema(),
    },
)

result = SummaryOut.model_validate_json(interaction.output_text)
print(result)
```

---

## Ubuntu / Linux 通用基础与定时任务命令

轻量级 Ubuntu 服务器日常巡检、磁盘与内存观测、日志检索以及 `cron` 定时抓取任务管理。

```bash
# 查看磁盘空间与内存使用概况
df -h
free -h

# 查看目录体积排名前 10
du -sh * | sort -hr | head -n 10

# 编辑当前用户的定时任务（例如每日 UTC 04:00 运行数据抓取）
crontab -e
# 示例条目（路径按实际部署目录调整）：
# 0 4 * * * cd /opt/ai-frontier-hub/scripts && /usr/local/bin/uv run fetch_and_build.py >> /var/log/ai-frontier-cron.log 2>&1

# 查看最近定时任务执行日志
tail -n 80 /var/log/ai-frontier-cron.log

# 文本检索与文件打包解压
grep -rn "ERROR" /var/log/ai-frontier-cron.log
tar -czf backup_$(date +%F).tar.gz ./data/
```
