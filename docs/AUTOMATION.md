# 零成本自动化更新上线指南

本方案采用 **GitHub Actions 云端定时抓取 + DMIT VPS 单向 `curl` 定时拉取**，VPS 端零 Python/Node 依赖、不暴露 SSH 密钥给 GitHub，且通过 `.tmp` 校验 + `mv -f` 原子替换保证线上 `data.json` 绝不被损坏。

```text
07:00 CST (23:00 UTC)  GitHub Actions (.github/workflows/daily-fetch.yml)
                         └─ uv run fetch_and_build.py -> check_secrets.py -> push data.json
07:10 CST              DMIT VPS cron (scripts/vps_sync_data.sh)
                         └─ curl -> 校验非空且含 "items" -> mv -f 原子替换线上 data.json
```

---

## 1. GitHub 仓库配置

### 1.1 配置 Secrets 与可选 Variables

进入 GitHub 仓库 **Settings → Secrets and variables → Actions**：

1. **Repository secrets**（必填）：
   - `GEMINI_API_KEY`：填入你的 Gemini API Key。
2. **Repository variables**（可选）：
   - `GEMINI_MODEL`：如需覆盖默认模型（当前默认 `gemini-3.5-flash-lite`），在此添加；不设置则自动使用脚本默认值。

### 1.2 确认 Actions 写权限

进入 **Settings → Actions → General → Workflow permissions**：

- 确认工作流拥有写权限（`.github/workflows/daily-fetch.yml` 已声明 `permissions: contents: write`，通常无需额外改动；若仓库级策略限制为只读，可在此勾选 **Read and write permissions**）。

### 1.3 手动触发验证

1. 推送 `.github/workflows/daily-fetch.yml` 到 `main` 分支。
2. 打开仓库 **Actions → Daily AI Frontier Fetch → Run workflow** 手动触发一次。
3. 确认以下环节全部绿色通过：
   - `uv sync --frozen --no-dev` 与 `uv run fetch_and_build.py`
   - `python3 scripts/check_secrets.py --path web/public/data/data.json`
   - 仅有改动时以 `github-actions[bot]` 提交 `chore(data): daily AI frontier digest update [skip ci]`。

---

## 2. Public 与 Private 仓库拉取配置

脚本位于 [`scripts/vps_sync_data.sh`](../scripts/vps_sync_data.sh)，支持通过环境变量或直接修改脚本顶部默认值配置：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `RAW_URL` | GitHub Raw 文件地址 | `https://raw.githubusercontent.com/<owner>/<repo>/main/web/public/data/data.json`（已预填当前仓库） |
| `TARGET_FILE` | 线上静态数据文件路径 | `/var/www/node.lfly520.top/data/data.json` |
| `GITHUB_TOKEN_FILE` | 私有仓库 PAT 文件路径（权限必须为 `600`） | 留空（Public 仓库） |

### 场景 A：Public 仓库（推荐，最简）

- 无需 Token，`GITHUB_TOKEN_FILE` 保持为空。
- `RAW_URL` 格式：
  ```text
  https://raw.githubusercontent.com/<GITHUB_OWNER>/<REPO_NAME>/main/web/public/data/data.json
  ```

### 场景 B：Private 仓库（Fine-grained PAT）

1. 在 GitHub 右上角头像 → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**：
   - **Repository access**：仅选择 `ai-frontier-hub` 单个仓库（最小权限原则）。
   - **Repository permissions → Contents**：仅勾选 **Read-only**。
2. 在 VPS 上将 Token 写入受保护的本地文件（切勿提交进 Git）：
   ```bash
   sudo mkdir -p /etc/ai-frontier-hub
   sudo install -m 600 /dev/null /etc/ai-frontier-hub/github_raw_token
   # 将生成的 Fine-grained PAT 写入单行（不含多余空格）
   sudo nano /etc/ai-frontier-hub/github_raw_token
   ```
3. 运行或配置 cron 时传入 `GITHUB_TOKEN_FILE=/etc/ai-frontier-hub/github_raw_token`（脚本会校验权限为 `600`/`400`，并通过 `curl -K -` 标准输入传递 Header，避免在 `ps` 进程列表中暴露 Token）。

---

## 3. DMIT VPS 部署与 `crontab` 配置

### 3.1 上传并试跑拉取脚本

在本地将 `scripts/vps_sync_data.sh` 复制到 VPS（例如 `/usr/local/bin/vps_sync_data.sh`），或直接将脚本内容放到 VPS 后赋予执行权限：

```bash
# 在 VPS 上执行
sudo install -m 755 /path/to/vps_sync_data.sh /usr/local/bin/vps_sync_data.sh

# Public 仓库试跑
sudo /usr/local/bin/vps_sync_data.sh

# Private 仓库试跑
sudo GITHUB_TOKEN_FILE=/etc/ai-frontier-hub/github_raw_token /usr/local/bin/vps_sync_data.sh
```

确认输出类似：

```text
[2026-12-27 07:10:02] Downloading data.json from https://raw.githubusercontent.com/...
[2026-12-27 07:10:03] Successfully updated /var/www/node.lfly520.top/data/data.json (18420 bytes).
```

### 3.2 配置 `crontab`（每天北京时间 07:10）

先检查 VPS 当前系统时区：

```bash
timedatectl | grep "Time zone"
```

然后编辑定时任务（若 `/var/www/node.lfly520.top/data` 归 `root` 所有，用 `sudo crontab -e`；否则用对应目录所属用户的 `crontab -e`）：

- **若 VPS 时区为 `Asia/Shanghai` (CST, UTC+8)**：
  ```cron
  # Public 仓库：每天北京时间 07:10 拉取
  10 7 * * * /usr/local/bin/vps_sync_data.sh >> /var/log/ai-frontier-sync.log 2>&1

  # Private 仓库（二选一）：
  # 10 7 * * * GITHUB_TOKEN_FILE=/etc/ai-frontier-hub/github_raw_token /usr/local/bin/vps_sync_data.sh >> /var/log/ai-frontier-sync.log 2>&1
  ```

- **若 VPS 时区为 `UTC`（未改为东八区）**：
  北京时间 07:10 对应 UTC **23:10**：
  ```cron
  # Public 仓库：每天北京时间 07:10（UTC 23:10）拉取
  10 23 * * * /usr/local/bin/vps_sync_data.sh >> /var/log/ai-frontier-sync.log 2>&1

  # Private 仓库（二选一）：
  # 10 23 * * * GITHUB_TOKEN_FILE=/etc/ai-frontier-hub/github_raw_token /usr/local/bin/vps_sync_data.sh >> /var/log/ai-frontier-sync.log 2>&1
  ```

> [!TIP]
> 建议直接将 VPS 时区统一为东八区（`sudo timedatectl set-timezone Asia/Shanghai`），再使用 `10 7 * * *`，避免后续维护时区换算出错。

### 3.3 查看拉取日志

```bash
tail -n 20 /var/log/ai-frontier-sync.log
```
