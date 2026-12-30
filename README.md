# AI Frontier Hub

极简、高信息密度的个人 **AI 技术主页与前沿观察站**（线上域名：`node.lfly520.top`）。

项目采用 **“纯静态前端 + GitHub Actions 定时 Python 抓取与 Gemini 提炼 + VPS 零依赖单向原子同步”** 的零后端常驻架构：既能每天自动汇聚前沿论文、大厂发布、开源项目与精选 AI 实战视频，又能一键导出标准化 Markdown 导入个人知识库或 Notebook RAG 深度复习。

---

## 核心功能

### 六大核心板块

| 路由 | 板块 | 功能亮点 |
| --- | --- | --- |
| `/` | **前沿动态 (Feed)** | 每日自动聚合 HuggingFace Daily Papers、ArXiv (`cs.AI` / `cs.CL` / `cs.LG`)、OpenAI、Anthropic、DeepMind、HuggingFace Blog 与 GitHub AI 热门项目；Gemini 提炼中文标题、3 条 TL;DR、学习价值与标签；支持分类/日期筛选、已读隐藏、待导出篮子及单篇/批量合并（带 TOC 目录）导出 `.md` |
| `/skills` | **每日实战 (Daily Skills)** | 基于个人技术画像（`scripts/profile.yaml`）的双阶段漏斗精选管线：白名单 YouTube 创作者与 B 站 UP 主抓取 → 严格评分筛选（宁缺毋滥，低于 `min_score` 可推 0 条）→ 深度实战拆解；YouTube 支持 **Gemini 原生视频理解 → 字幕 → 元数据** 三层自动降级；支持最新/高分排序切换、平台与创作者筛选、已学标记及 Markdown 一键复制 |
| `/notes` | **学习笔记 (Notes)** | 编译期通过 Vite `import.meta.glob` 自动加载 `web/src/content/notes/*.md`，支持 YAML Frontmatter、GFM 表格、KaTeX 数学公式渲染与代码块高亮一键复制 |
| `/projects` | **项目作品 (Projects)** | 读取 `web/src/data/projects.json`，以卡片网格展示个人全栈与 AI 工程项目、技术栈、架构亮点与仓库链接 |
| `/cheatsheet` | **开发速查表 (Cheatsheet)** | 读取 `web/src/content/cheatsheet.md`，分组展示高频开发/AI 工程命令与配置，所有代码块支持一键复制 |
| `/about` | **关于我 (About)** | 读取 `web/src/content/about.md`，极简排版展示个人背景、技术栈与主页入口 |

### 全局交互体验

- **统一搜索引擎**：顶部设置与页内搜索联动，支持 **模糊 / 精准 / 正则** 三种匹配模式、大小写敏感开关以及实时关键词高亮，配置持久化在 `localStorage`。
- **主题切换**：支持暗黑 / 浅色模式一键切换。
- **纯前端导出**：所有单篇复制与批量打包导出均通过浏览器 Blob 纯本地生成，零服务端交互。

---

## 系统架构与数据流

```mermaid
flowchart LR
    subgraph Sources["公开数据源 (RSS / 官方 API)"]
        S1["HF Daily Papers / ArXiv / Labs / GitHub"]
        S2["YouTube Data API v3 (RSS 降级) / Bilibili"]
    end

    subgraph CI["GitHub Actions (每日定时 / 手动触发)"]
        P1["scripts/fetch_and_build.py<br/>抓取 + 去重 + Gemini 提炼"]
        P2["scripts/fetch_daily_skills.py<br/>两阶段漏斗 + 三层视频理解"]
        SEC["scripts/check_secrets.py<br/>密钥安全门禁扫描"]
        P1 --> SEC
        P2 --> SEC
    end

    subgraph Repo["Git 仓库"]
        D1["web/public/data/data.json"]
        D2["web/public/data/daily_skills.json"]
    end

    subgraph VPS["VPS 静态托管 (零常驻后端)"]
        SYNC["scripts/vps_sync_data.sh<br/>curl 校验 + mv 原子替换"]
        STATIC["静态站点目录 (Caddy 托管)"]
        SYNC --> STATIC
    end

    subgraph Local["本地开发与构建 (Windows)"]
        BUILD["deploy.ps1<br/>npm run build → 安全扫描 → tar.gz SCP"]
    end

    S1 --> P1
    S2 --> P2
    SEC --> D1 & D2
    D1 & D2 -->|"单向 HTTPS Raw 拉取"| SYNC
    BUILD -->|"静态前端资产 (默认保护远端 data/)"| STATIC
```

### 设计原则

- **VPS 零常驻后端进程**：服务器仅通过现有静态 Web 服务（如 Caddy）托管打包产物与 JSON 数据，不在 VPS 上运行 Node.js、数据库或执行前端构建。
- **合规轻量抓取**：仅调用公开 RSS 与官方开放 API，不使用无头浏览器爬虫；单源故障自动隔离跳过，不阻断整体更新。
- **原子写入防白屏**：本地管线（`.tmp` + `fsync` + Pydantic 校验 + `os.replace`）与 VPS 同步脚本（非空 + 非 HTML + 关键字段校验 + `mv -f`）均采用原子替换，确保线上数据绝不损坏。
- **密钥绝对隔离**：所有 API Key 仅存在于 gitignored 的本地 `.env` 或 GitHub Actions Secrets 中，绝不进入前端代码与构建产物。

---

## 技术栈

- **前端 (`web/`)**：React 19、TypeScript 5.8、Vite 6、Tailwind CSS 4 (`@tailwindcss/typography`)、React Router 7 (`HashRouter`)、`react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`rehype-highlight`、Lucide Icons
- **数据管线 (`scripts/`)**：Python 3.11+、`uv`、`httpx`、`feedparser`、`pydantic` v2、`google-genai`、`youtube-transcript-api`、`pyyaml`、`python-dotenv`、`pytest`
- **自动化与安全**：GitHub Actions、Bash 原子同步脚本、PowerShell 本地打包部署脚本、零外部依赖 Python 密钥扫描硬门禁

---

## 目录结构

```text
ai-frontier-hub/
├── .github/workflows/
│   └── daily-fetch.yml          # GitHub Actions 每日定时抓取与提交工作流
├── .agents/hooks.json           # 工作区级 AI 工具调用前安全门禁配置
├── hooks.json                   # 根目录安全门禁配置
├── deploy.ps1                   # Windows 本地构建、密钥扫描、tar.gz SCP 静态部署脚本
├── docs/
│   ├── PRD.md                   # 项目需求与技术规范文档
│   └── AUTOMATION.md            # GitHub Actions + VPS cron 零成本自动化更新指南
├── scripts/
│   ├── pyproject.toml           # Python 依赖与 pytest 配置 (uv 管理)
│   ├── fetch_and_build.py       # 前沿动态抓取、去重、Gemini 提炼与原子写入管线
│   ├── fetch_daily_skills.py    # 每日 AI 实战视频双阶段漏斗与三层降级理解管线
│   ├── models.py                # 前沿动态 Pydantic v2 数据模型
│   ├── skill_models.py          # 每日实战 Pydantic v2 数据模型
│   ├── sources.yaml             # 前沿动态 RSS / API 数据源配置
│   ├── video_sources.yaml       # 每日实战 YouTube / B 站创作者白名单
│   ├── profile.yaml             # 个人技术画像、聚焦主题、屏蔽词与打分阈值配置
│   ├── check_secrets.py         # 零依赖密钥与敏感文件扫描脚本
│   ├── install_hooks.py         # 本地 Git pre-commit 安全钩子安装脚本
│   ├── vps_sync_data.sh         # VPS 零依赖单向原子同步 data.json & daily_skills.json
│   └── tests/                   # 管线单元测试 (test_pipeline.py, test_daily_skills.py)
└── web/
    ├── package.json
    ├── public/data/             # 生成的静态 JSON 数据集 (data.json, daily_skills.json)
    └── src/
        ├── pages/               # 六大页面 (Feed / DailySkill / Notes / Projects / Cheatsheet / About)
        ├── components/          # 导航栏、卡片、筛选栏、统一搜索栏、Markdown 渲染器、导出篮子
        ├── content/             # 本地 Markdown 内容 (notes/*.md, cheatsheet.md, about.md)
        ├── data/projects.json   # 作品集数据
        └── utils/               # 搜索匹配、Markdown 导出、Frontmatter 解析、本地存储
```

---

## 快速开始

### 环境要求

- **Node.js** 20+ 与 **npm**
- **Python** 3.11+ 与 **[uv](https://docs.astral.sh/uv/)**

### 1. 克隆仓库并安装安全钩子

```bash
git clone https://github.com/lfly2524695773/ai-frontier-hub.git
cd ai-frontier-hub

# 安装本地 Git pre-commit 密钥扫描门禁（强烈推荐）
python scripts/install_hooks.py
```

### 2. 启动前端开发服务

```bash
cd web
npm install
npm run dev
```

常用前端命令：

```bash
npm run typecheck   # TypeScript 类型检查
npm run build       # 生产构建至 web/dist/
npm run preview     # 本地预览打包产物
```

### 3. 本地运行 Python 抓取管线

```bash
cd scripts
uv sync
```

在 `scripts/` 目录下创建本地 `.env` 文件（已被 `.gitignore` 忽略，**切勿提交**）：

```env
GEMINI_API_KEY=your_gemini_api_key_here
# 可选：覆盖默认 Gemini 模型（默认 gemini-3.5-flash-lite）
GEMINI_MODEL=gemini-3.5-flash-lite
# 可选：配置后每日实战自动启用 YouTube Data API v3，未配置时自动降级 Atom RSS
YOUTUBE_API_KEY=your_youtube_api_key_here
# 可选：请求限流间隔（秒）
REQUEST_DELAY_SECONDS=4.0
# 可选：前沿动态单次最多提炼条数（默认 15）与滚动保留天数（默认 30）
MAX_ITEMS_PER_RUN=15
RETENTION_DAYS=30
```

运行管线与调试：

```bash
# 仅测试前沿动态抓取与去重（不调用 Gemini、不写入文件）
uv run fetch_and_build.py --dry-run

# 完整运行前沿动态抓取并更新 web/public/data/data.json
uv run fetch_and_build.py

# 仅测试每日实战视频源抓取与去重（不调用 Gemini）
uv run fetch_daily_skills.py --skip-gemini

# 试跑每日实战完整两阶段漏斗（打印预览，不写入文件）
uv run fetch_daily_skills.py --dry-run

# 完整运行每日实战精选并更新 web/public/data/daily_skills.json
uv run fetch_daily_skills.py
```

运行单元测试：

```bash
cd scripts
uv run pytest
```

---

## 内容与数据源定制

- **增删前沿信息源**：编辑 [`scripts/sources.yaml`](scripts/sources.yaml)（支持 `hf_papers`、`rss`、`github_search` 类型）。
- **增删实战视频创作者**：编辑 [`scripts/video_sources.yaml`](scripts/video_sources.yaml)（支持 `youtube_channel` 与 `bilibili_up`）。
- **调整个人筛选口味**：编辑 [`scripts/profile.yaml`](scripts/profile.yaml)，可自定义 `current_stack`、`focus_topics`、`mastered_or_ignore`、`min_score`、`max_daily_picks`、`lookback_days` 及原生视频理解时长上限。
- **新增学习笔记**：在 `web/src/content/notes/` 下新建 `.md` 文件并添加 YAML Frontmatter（`title`、`date`、`tags`、`summary`），构建或热更新时自动收录。
- **更新作品集 / 速查表 / 关于我**：分别修改 `web/src/data/projects.json`、`web/src/content/cheatsheet.md` 与 `web/src/content/about.md`。

---

## 部署与自动化运维

### 1. 本地构建与静态部署（Windows）

根目录提供 [`deploy.ps1`](deploy.ps1)，自动执行 **本地 `npm run build` → `check_secrets.py` 扫描 `web/dist/` → 打包单个 `.tar.gz` → SCP 上传并在远端清理旧 `assets/` 后解压**：

```powershell
# 常规 UI 更新（默认排除 data/，保护 VPS 定时拉取的最新 JSON 数据）
.\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/node.lfly520.top"

# 首次部署（包含初始 data.json 与 daily_skills.json）
.\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/node.lfly520.top" -IncludeData

# 同步更新 VPS 端数据拉取脚本（自动转 LF 并通过安全门禁）
.\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/node.lfly520.top" -UpdateSyncScript
```

也可在仓库根目录创建本地 `.env.deploy`（已被 `.gitignore` 忽略）保存默认部署参数（`DEPLOY_TARGET`、`DEPLOY_REMOTE_PATH`、`DEPLOY_SSH_PORT`、`DEPLOY_SSH_KEY`），之后直接运行 `.\deploy.ps1` 即可。

### 2. 云端每日自动更新

仓库内置 [`.github/workflows/daily-fetch.yml`](.github/workflows/daily-fetch.yml)（每日北京时间 00:00 自动运行，亦支持手动 `workflow_dispatch`）：

1. 在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中配置：
   - Secret：`GEMINI_API_KEY`（必填）、`YOUTUBE_API_KEY`（可选，推荐配置以避开机房 IP RSS 限流）
   - Variable：`GEMINI_MODEL`（可选）
2. 在 VPS 上配置 `scripts/vps_sync_data.sh` 与 `crontab` 定时任务单向拉取最新 JSON。

详细配置步骤（含 Public / Private 仓库 Token 权限配置与时区说明）请参阅 **[自动化更新上线指南 (`docs/AUTOMATION.md`)](docs/AUTOMATION.md)**。

---

## 安全门禁机制

项目内置零外部依赖的确定性扫描器 [`scripts/check_secrets.py`](scripts/check_secrets.py)，在以下节点自动阻断 `.env*`、私钥证书及常见 API Key（Google/Gemini、OpenAI/Anthropic `sk-*`、GitHub PAT 等）泄漏：

- **本地提交前**：`.git/hooks/pre-commit`（运行 `python scripts/check_secrets.py --staged`）
- **AI 编码钩子**：`.agents/hooks.json` 与 `hooks.json`（拦截敏感提交及 `--no-verify` 绕过）
- **CI 与部署前**：GitHub Actions 与 `deploy.ps1` 均会显式执行 `check_secrets.py --path ...`

---

## 相关文档

- [项目需求与技术规范 (`docs/PRD.md`)](docs/PRD.md)
- [零成本自动化更新上线指南 (`docs/AUTOMATION.md`)](docs/AUTOMATION.md)
