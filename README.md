# 圣托里尼 · 双人对弈

把知乎文章里的「圣托里尼 5×5 变体棋」做成了可直接游玩的网页游戏。支持本地同屏、账号注册登录、快速匹配大厅、异地联机房间、断线重连，以及基于 Elo 的天梯评分和排行榜。

## 两种玩法

### 1. 本地同屏（离线）

直接双击 `index.html`，或用任意静态服务器打开：

```powershell
python -m http.server 8765
# 浏览器访问 http://127.0.0.1:8765
```

两人共用一台设备，红方先行。此方式不需要后端，页面里的「联机」按钮会提示需要通过在线地址访问。

### 2. 异地联机（账号 + 天梯）

```powershell
pip install -r requirements.txt
python server.py
```

打开 <http://127.0.0.1:8765>：

1. 点击顶部「联机」，在弹窗里注册账号并登录（已有账号直接登录）。
2. **快速匹配**：点击「快速匹配」进入匹配大厅，系统按到达顺序寻找对手；匹配成功后自动分配红蓝并开局。
3. **邀请好友**：红方点击「创建房间」→「复制邀请链接」发给好友（或告诉对方 6 位房间号）；蓝方登录自己的账号，打开链接（房间号会自动填入）并点击「加入」，双方自动进入同一局。
4. 对局中服务端校验每一步，双方棋盘实时同步；对局结束后按 Elo 更新双方评分，并在结算界面显示分数变化。
5. 双方都点「再来一局」后重开；每一局都会单独计入天梯。

说明：联机入口必须通过 `server.py` 提供的网址访问，直接打开 `index.html` 只能本地对弈。

## 匹配大厅

- 已登录账号在「联机」弹窗点击「快速匹配」即可进入匹配大厅；顶部状态栏会显示已等待时间和大厅人数，点击「取消匹配」可退出排队。
- 匹配按进入大厅的先后顺序进行：先进入大厅的玩家执红，后进入的玩家执蓝，配对成功后双方自动进入同一房间并开局；匹配到的对局同样计入 Elo。
- 同一账号同时只保留一个排队项；在另一个窗口重新进入匹配时，旧窗口会自动退出大厅。
- 等待期间可以取消匹配，回到「联机」弹窗选择创建房间或输入房间号；处于匹配队列时，创建/加入房间的入口会暂时锁定。
- 关闭标签页或连接断开后，排队项会自动移除；如果此时另一名玩家正在排队，网络中断会让你退出等待，重新点击「快速匹配」即可。
- 匹配大厅和房间都在服务端进程内存中，服务端重启后会清空；账号、会话和 Elo 分数由数据库持久化。

## 账号与 Elo 天梯

- **注册登录**：用户名 3–16 位中文、字母、数字或下划线；密码 6–72 位。密码以 PBKDF2-HMAC-SHA256（加盐）保存，服务端只保存会话令牌的哈希。
- **初始评分**：每个新账号 1200 分，最低 100 分。
- **Elo 规则**：固定 K = 32。若红方评分 Ra、蓝方评分 Rb，则红方期望得分 Ea = 1 / (1 + 10^((Rb − Ra)/400))；对局结束后按实际胜负更新双方评分，再四舍五入为整数。
- **计分范围**：双方都是已登录账号且对局正常结束（登上第三层，或对方两枚棋子都无路可走）时结算一次。未完成的对局（中途退出房间等）不计分；同一局只结算一次。
- **再来一局**：属于新的一局，会再次按最新评分结算。
- **排行榜**：只列出至少完成过一局计分对局的账号，按评分从高到低排序；同分时依次比较总对局数、胜场数。
- **账号状态**：登录会话保存在浏览器 `localStorage`，刷新或重开浏览器后仍保持登录；房间重连令牌保存在 `sessionStorage`，只对当前标签页生效，且服务端会校验账号与座位一致。
- 同一浏览器多个标签页共享登录账号；在同一台电脑上测试双人联机时，请为第二位玩家使用另一个浏览器、无痕窗口或另一台设备。

## 联机细节

- 房间为 6 位大写字母数字，创建者执红先手，加入者执蓝；同一账号只可占据一个座位，自己的房间需由另一位玩家加入。
- **服务端权威**：移动、建造、胜负与 Elo 结算都由 `server.py` 校验并广播，浏览器端只负责渲染。
- **断线重连**：同一标签页刷新会自动凭账号登录状态和房间令牌恢复座位与棋局；网络断开时自动重连。登录状态失效时会弹出登录框，重新登录后会自动回到原来的房间。
- **再来一局**：结算界面点「再来一局」会向对方发起申请，对方点击「接受再战」后服务端重置棋盘。
- **退出房间**：任意一方退出即关闭房间；仅关闭标签页时座位会保留一段时间，等待同一标签页刷新重连。
- 联机模式下未开放悔棋和单方面重开，防止双方状态不一致。
- 房间数据保存在进程内存中：服务端进程重启后正在进行的房间会丢失；双方都离线超过 30 分钟的房间会自动清理。

## 数据存储

服务端根据环境变量选择数据库：

- 默认（未设置 `DATABASE_URL`）：使用本机 SQLite 文件 `santorini.db`，首次启动自动建表。**`santorini.db` 含账号与会话数据，请勿上传到 GitHub**（`.gitignore` 已包含它）。
- 设置 `DATABASE_URL`：使用 PostgreSQL（例如 Neon 免费套餐），适合 Render、Hugging Face Spaces 这类免费 Web 服务。账号、会话、评分、胜负记录都会持久化，服务重启或休眠后仍然保留。

Render 免费 Web Service 的文件系统是临时的：本地 SQLite 的改动会在重新部署、实例重启或空闲休眠后丢失。若要在 Render 上长期保留注册账号和 Elo 分数，请按下面步骤接入 Neon PostgreSQL。

### Hugging Face Spaces + Neon 免费部署（无需信用卡）

Zeabur 已公告将于 2026-12-31 停止运营，不再适合部署本项目。没有信用卡时，可以使用 Hugging Face Spaces 的免费 CPU 容器：它支持 Docker、HTTPS/WSS，创建 Space 与免费 CPU 硬件无需绑定银行卡；数据库继续使用 Neon 免费 PostgreSQL（同样无需信用卡）。

1. 项目根目录已经提供 `Dockerfile`。在 Space 中需要这几个文件：`Dockerfile`、`index.html`、`server.py`、`requirements.txt`。
2. 打开 <https://huggingface.co/new-space>，填写 Space 名称（例如 `santorini-online`），Space SDK 选 **Docker**，Hardware 选 **CPU basic**（免费），Visibility 选 **Public**，创建 Space。
3. 进入 Space 的 **Files → + Contribute → Upload files**，上传 `Dockerfile`、`index.html`、`server.py`、`requirements.txt`。Space 自带的 `README.md` 保留在根目录，项目的 GitHub 版 `README.md` 不用上传到 Space，避免覆盖它。
4. 确认 Space 根目录的 `README.md` 顶部有 Docker 配置；创建 Docker Space 时通常已经自动生成：

   ```yaml
   ---
   sdk: docker
   app_port: 7860
   ---
   ```

   如果缺少 `app_port: 7860`，在 README 顶部补上。`Dockerfile` 已让服务监听 7860 端口。
5. 进入 Space 的 **Settings → Variables and secrets**，点击 **New secret**：名称填 `DATABASE_URL`，值粘贴 Neon 的 PostgreSQL 连接串（在 <https://neon.com> 新建 Project 后复制）。保存后等待 Space 重新构建。
6. 等 Space 显示 **Running**，打开 **App** 标签，或直接访问 `https://<用户名>-<space名>.hf.space`。请把 `hf.space` 直达链接发给好友；Hugging Face 站内的嵌入式预览可能影响部分浏览器操作。
7. 免费 CPU Space 连续约 48 小时无访问会休眠，首次打开需要等待冷启动；休眠或重新构建会清空内存中的房间和匹配队列，账号、Elo 与排行榜由 Neon 保存。

> 说明：Hugging Face 网站与 `hf.space` 在国内部分网络环境下访问不稳定。如果页面或匹配连接打不开，可以把同一套 `Dockerfile` 与代码部署到魔搭创空间（ModelScope Studio，Docker SDK，端口同样使用 7860），或改用支持支付宝付款的国内轻量服务器。

### Render + Neon 免费部署（需通过银行卡验证）

1. 把最新的 `index.html`、`server.py`、`requirements.txt`、`README.md` 上传或覆盖到 GitHub 仓库。
2. 打开 <https://neon.com> 注册并新建一个 Project（区域尽量与 Render 服务一致），在 Connect 里复制 PostgreSQL 连接串，形如 `postgresql://user:password@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require`。
3. 回到 Render 的服务页面，进入 **Environment → Add Environment Variable**：Key 填 `DATABASE_URL`，Value 粘贴上一步的连接串，保存并等待服务重新部署。
4. Render 配置保持：Runtime 为 Python 3，Build Command 为 `pip install -r requirements.txt`，Start Command 为 `python server.py`，Instance Type 为 Free。
5. 部署显示 Live 后，打开 Render 网址注册账号即可。此时账号、Elo 与排行榜数据保存在 Neon 中，Render 休眠唤醒后仍然存在。

> 说明：Render 免费实例连续约 15 分钟无访问会休眠，第一次再打开需等待约 1 分钟。休眠只影响内存中的房间，账号与天梯数据由 PostgreSQL 保存。正在进行的房间在实例休眠后会失效，重新创建房间即可。

### 其他部署方式

任何能长期运行 Python 进程并支持 WebSocket 的平台都可以：

- **Railway / Fly.io / 自己的 VPS**：安装依赖后运行 `python server.py`；建议同样配置 `DATABASE_URL`，或者给实例挂载持久磁盘并备份 `santorini.db`。
- 服务端读取 `PORT`（默认 8765）与 `HOST`（默认 `0.0.0.0`），HTTPS 下前端会自动使用 `wss://`。
- 当前房间状态仍在单个进程内存中，适合小规模亲友局；大量并发或跨实例扩容时，需要把房间状态迁移到 Redis 并用 Pub/Sub 广播。

## 操作与规则

1. 点击一枚己方棋子，再点击高亮格移动。
2. 移动后点击高亮格建造；三层格会显示封顶标记。
3. 先登上第三层的一方获胜；轮到行动却两枚棋子都无路可走的一方判负。

规则细节：

- 棋盘为 5×5，初始全为第 0 层。
- 红方在 B2、D4；蓝方在 D2、B4。
- 每回合：选一枚己方棋子 → 移动到周围八格中的空格 → 在棋子的上下左右一格建造。
- 向上最多移动一层，向下不限；封顶格不可进入。
- 只能建在空格：0–2 层加一层，3 层可封顶；封顶格双方均不可再进入。
- 若某个落点移动后没有任何合法建造格，则该落点不可走。
- 移动后立即走上第三层则直接获胜，无需再建造。

原文：[圣托里尼(Santorini)简介及策略](https://zhuanlan.zhihu.com/p/665717462)。

## 文件一览

| 文件 | 作用 |
| --- | --- |
| `index.html` | 单文件前端：界面、样式、本地规则、账号面板、匹配大厅、天梯排行榜与联机客户端 |
| `server.py` | Tornado 服务器：页面托管、注册登录 API、PostgreSQL/SQLite、Elo、匹配队列、WebSocket 房间与权威规则校验 |
| `Dockerfile` | Hugging Face Spaces 等容器平台使用的部署文件，固定监听 7860 端口 |
| `requirements.txt` | Python 依赖（Tornado、psycopg） |
| `.gitignore` | 忽略本地数据库、缓存与环境变量文件 |
| `README.md` | 本说明 |
