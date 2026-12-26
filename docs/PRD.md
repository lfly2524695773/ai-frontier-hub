# 项目需求与技术规范文档：个人 AI 技术主页与前沿观察站

## 1. 项目概述
构建一个极简、现代、高信息密度的个人 **AI 技术主页与前沿观察站**（部署域名：`node.lfly520.top`）。
网站采用 **“纯静态前端 + 定时 Python 抓取生成 JSON + 前端一键导出 Markdown”** 的零后端常驻架构，集五大静态板块于一体：
1. **AI 前沿动态（Feed）**：每日自动抓取、提炼前沿论文与大厂动态，支持一键单篇/批量导出标准化 `.md` 导入 Notebook 深度 RAG 学习。
2. **AI 学习笔记（Notes）**：直接渲染本地 `.md` 笔记（支持 KaTeX 数学公式与代码高亮），方便随时复习课程与技术沉淀。
3. **项目作品集（Projects）**：展示个人全栈与 AI 工程项目，附技术栈、架构亮点与 GitHub 链接。
4. **开发速查表（Cheatsheet）**：高频 AI 工具、API 参数及通用 Linux/Python/Git 命令备忘，支持一键复制。
5. **关于我（About）**：个人计算机专业背景、AI 工程方向与技术栈简介。

---

## 2. 架构约束与安全红线（必须严格遵守）
1. **服务器零常驻进程**：VPS（1核 2G 内存，Ubuntu 24.04）上**严禁**部署常驻后端服务（如 Node.js、FastAPI、MySQL、Redis 等），也**严禁**在 VPS 上执行前端编译（`npm run build`）。
2. **本地构建、静态部署**：前端在本地 Windows 开发并打包生成纯静态 `dist/` 目录，通过 SFTP/SCP 上传至 VPS 现有 Caddy 静态目录。
3. **严禁触碰系统服务**：代码中不涉及任何 Nginx/Caddy 配置修改、端口占用（443/8443）或系统防火墙操作。
4. **API Key 绝对隔离 + 提交前硬门禁**：
   - 大模型 API Key 仅存在于 Python 抓取脚本的 `.env` 环境变量中（必须加入 `.gitignore`），**严禁**在前端代码或构建产物中出现任何 Key 或直接调用大模型接口。
   - **必须配置确定性安全门禁（`.agents/hooks.json` + 根目录 `hooks.json` + Git `pre-commit` 钩子）**：不依赖口头提示词约束，必须在每次 `git commit` / `git push` 前强制触发自动扫描，一旦命中密钥特征或敏感文件，直接阻断提交，AI 不得绕过（严禁使用 `--no-verify`）。
5. **公开内容合规约束**：本站定位为公开个人技术博客，笔记、速查表与示例数据中**严禁**出现任何代理、科学上网、网络分流或服务器敏感配置内容。
6. **合规抓取**：仅使用公开 RSS 源和官方开放 API，**严禁**使用 Playwright/Selenium 等无头浏览器爬虫，保护 VPS IP 信誉与内存安全。

---

## 3. 核心模块规范

### 模块一：Python 定时数据抓取与处理管线 (`scripts/`)
- **技术栈**：Python 3.11+、`uv` 包管理、`httpx`（异步请求）、`feedparser`（RSS 解析）、`pydantic` v2（数据校验）、`google-genai`（Gemini API 调用）、`python-dotenv`、`pyyaml`。
- **数据源清单（内置可配置 `sources.yaml`）**：
  - **论文前沿**：HuggingFace Daily Papers API、ArXiv RSS（`cs.AI` / `cs.CL` / `cs.LG`）。
  - **大厂动态**：OpenAI News RSS、Anthropic News/Engineering 公开 RSS 镜像、Google DeepMind Blog RSS、HuggingFace Blog RSS。
  - **开源项目**：GitHub 官方 Search Repositories REST API（近 7 天活跃的高星 AI/LLM/Agent 仓库）。
- **核心处理逻辑**：
  1. **拉取与去重**：按规范化 URL / ArXiv ID / 内容哈希去重，避免重复调用大模型消耗额度。
  2. **AI 结构化提炼**：调用 Gemini Interactions API（默认使用免费层轻量模型 `gemini-3.5-flash-lite`，支持在 `.env` 配置模型名与请求间隔 `REQUEST_DELAY_SECONDS`），将英文原文提炼为：
     - 准确的中文标题
     - 3 条核心要点（TL;DR）
     - 涉及的关键技术术语/模型名称（Tags）
     - 一句话“学习价值/推荐理由”
     - 自动分类（`paper` 论文 / `release` 大厂发布 / `opensource` 开源项目 / `engineering` 工程实践）
  3. **滚动窗口与原子写入**：
     - 仅保留最近 30 天的数据（防止 JSON 文件无限膨胀），单次运行受 `.env` 中 `MAX_ITEMS_PER_RUN` 限制。
     - 先写入临时文件 `data.json.tmp`，校验通过后再原子重命名为 `data.json`，防止脚本中断导致前端白屏。
  4. **容错机制**：单个数据源超时或失败时记录日志并跳过，不影响其余数据源更新。

### 模块二：纯静态前端展示与学习工作台 (`web/`)
- **技术栈**：Vite + React + TypeScript + Tailwind CSS + Lucide Icons + `react-router-dom`（`HashRouter`）+ `react-markdown` / `remark-gfm` / `remark-math` / `rehype-katex` / `rehype-highlight`。
- **顶部导航栏**：固定提供 5 个主入口（`前沿动态` / `学习笔记` / `项目作品` / `速查表` / `关于我`）以及暗黑/浅色模式切换。
- **五大页面功能规范**：
  1. **前沿动态 (`/`)**：`fetch('./data/data.json?t=...')` 加载，支持关键词实时搜索、分类 Tab、日期筛选、`localStorage` 已读标记（支持隐藏已读）、待导出篮子、纯前端 Blob 单篇复制/下载与批量合并带目录（TOC）导出（`AI_Frontier_Digest_YYYY-MM-DD.md`）。
  2. **AI 学习笔记 (`/notes`)**：编译期 `import.meta.glob` 自动扫描 `web/src/content/notes/*.md`（YAML Frontmatter + KaTeX 公式 + 代码高亮一键复制），预置 2 篇示例笔记。
  3. **项目作品集 (`/projects`)**：读取 `web/src/data/projects.json`，卡片网格展示 `course2notebook` 与 `tieba-fetcher`。
  4. **开发速查表 (`/cheatsheet`)**：读取 `web/src/content/cheatsheet.md`，按分组折叠与搜索展示，所有代码块一键复制。
  5. **关于我 (`/about`)**：读取 `web/src/content/about.md`，极简排版展示个人背景、技术栈标签与 GitHub 入口。

### 模块三：提交前安全硬门禁 (`.agents/hooks.json` + `hooks.json` + `scripts/check_secrets.py`)
- 跨平台零外部依赖 Python 扫描脚本 `scripts/check_secrets.py`，扫描 Git 暂存区与构建产物。
- 在 `.agents/hooks.json`（Antigravity 工作区生效路径）及根目录 `hooks.json` 挂载 `PreToolUse` 钩子，同时在 `.git/hooks/pre-commit` 挂载提交前阻断钩子。

---

## 4. 数据结构与导出模板规范

### 4.1 `data.json` 数据结构
```json
{
  "updated_at": "2026-12-26T04:00:00Z",
  "total_count": 42,
  "items": [
    {
      "id": "sha256_short_hash",
      "title_zh": "中文提炼标题",
      "title_orig": "Original English Title",
      "url": "https://example.com/article",
      "source": "HuggingFace Daily Papers",
      "category": "paper",
      "published_at": "2026-12-25",
      "tldr": [
        "核心要点一：解决了什么问题",
        "核心要点二：核心方法或架构创新",
        "核心要点三：实验结果或实际落地意义"
      ],
      "why_it_matters": "一句话说明这篇内容为什么值得学",
      "tags": ["Transformer", "Agent", "Inference"]
    }
  ]
}
```

### 4.2 标准化 Markdown 导出模板（适配 Notebook RAG 引用）
```markdown
## [中文提炼标题]
- **原文标题**：Original English Title
- **信息来源**：HuggingFace Daily Papers
- **发布日期**：2026-12-25
- **技术分类**：paper
- **关键词标签**：`Transformer`, `Agent`, `Inference`
- **原文链接**：[https://example.com/article](https://example.com/article)

### 核心要点 (TL;DR)
1. 核心要点一...
2. 核心要点二...
3. 核心要点三...

### 学习价值
> 一句话说明这篇内容为什么值得学

---
```

---

## 5. 验收标准
1. **本地前端验收**：执行 `npm run dev` 后，5 个导航页面均可正常切换无 404；前沿动态支持筛选、已读与单篇/批量导出 `.md`；学习笔记能正确渲染 KaTeX 公式与代码高亮；作品集、速查表与关于我展示完整。
2. **抓取脚本验收**：配置 `.env` 后执行 `uv run fetch_and_build.py`，能成功抓取至少 3 个真实数据源并输出合法的 `data.json`，无报错且重复运行不产生重复条目。
3. **安全硬门禁验收**：在临时测试文件中写入 39 字符模拟 Google API Key（格式如 `AIzaSy<35-char-dummy-test-key>`）并尝试 `git commit`，硬门禁必须成功拦截并报错提示，删除测试文件后方可正常提交。
4. **构建产物验收**：执行 `npm run build` 生成的 `web/dist/` 目录，直接用任意静态文件服务器打开即可完整运行，无控制台报错、无硬编码 API Key。
