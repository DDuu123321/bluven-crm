# Bluven CRM 部署与上线指南

版本：v1.7
日期：2026-12-17
读者：负责安装、上线和日常维护系统的人

---

## 1. 总览

### 地址

CRM 的地址是 **`https://crm.bluven.com.au`**。它和网站用同一个域名：

| 地址 | 是什么 | 跑在哪 |
|---|---|---|
| `bluven.com.au`、`www.bluven.com.au` | 网站 | Netlify |
| 待和网站一侧确认，见下 | 网站后台（Payload） | Railway |
| `crm.bluven.com.au` | CRM（本系统） | Railway，见第 2 节 |

2026-12-16 查了 `bluven.com.au` 公开的 DNS 记录：

- 域名服务器是 `ns1.crazydomains.com` 和 `ns2.crazydomains.com`，所以 DNS 在 Crazy Domains 管理。账号里有 Premium DNS 这项产品，记录在那里加。
- 根域名和 `www` 指向 Netlify，也就是网站。
- 邮件（MX）记录指向 Zoho（`mx.zoho.com.au` 等），也就是公司邮箱。
- `cms.bluven.com.au` 查不到，没有这个名字，虽然以前的版本把它写成了网站后台的地址。网站后台现在的地址，要在接网站线索（第 4 节）之前和网站一侧确认。

只需要在 Crazy Domains 加一条 `crm` 记录（做法见 2.6），不用买新域名，也不影响网站和公司邮箱。

CRM 不放在 `www.bluven.com.au/某个路径` 下面，原因有两个：网站在 Netlify 上，Netlify 转发不了几百 MB 的资料上传；内部系统和对外网站共用一个地址，网站上任何一处脚本漏洞都可能波及 CRM 的登录状态。

### 部署在 Railway

2026-12-16 定下来：CRM 部署在 Railway 上，和网站后台同一个平台。本指南从这一版起只按 Railway 写。代码仍然支持部署到自己的服务器，那一套现在不用，放在最后的附录里。

| 事项 | 在 Railway 上怎么做 | 在哪一节 |
|---|---|---|
| 部署 | 连接 GitHub 仓库，推送代码即自动构建和部署 | 2.1、2.8 |
| 数据库 | 项目里加一个 PostgreSQL 服务 | 2.2 |
| 资料存在哪 | 挂在 CRM 服务上的磁盘（Volume），可在线扩容 | 2.3 |
| 变量 | 服务的 Variables 页，改完要点 Deploy 才生效 | 2.4、3.1 |
| HTTPS 证书 | Railway 自动签发 | 2.6 |
| 备份 | 数据库和磁盘各开定时备份 | 2.7、3.4 |
| 外发邮件 | 通过网站的邮件中继发送 | 第 9 节 |
| 单个文件上传 | 须在 5 分钟内传完（Railway 的限制） | 2.9 |

**账号用哪个计划。** Railway 按计划收月费，再按用量计费。和 CRM 有关的差别如下，是 2026-12-17 在 Railway 的官网和文档上查的，以官网为准：

| | Hobby | Pro |
|---|---|---|
| 月费 | 5 美元，含 5 美元用量 | 20 美元，含 20 美元用量 |
| 磁盘最大 | 5 GB | 默认 50 GB，可以自己扩到 1 TB |
| 新建的数据库 | 定时备份默认不开，要自己开 | 每天、每周、每月三档备份默认开着 |
| 外发 SMTP | 屏蔽 | 可用 |
| 日志保留 | 7 天 | 30 天 |
| 能回滚到的旧版本 | 72 小时内的 | 120 小时内的 |
| 自定义域名 | 每个服务 2 个 | 每个服务 20 个 |
| 工作区成员（多人协作） | 没有 | 有 |

试运行用 Hobby 就够。正式启用前建议用 Pro，主要是因为磁盘：5 GB 装不下多少照片、合同和账单。先看账号现在是哪个计划。费用怎么算见 3.6。

**资料存在哪个国家。** Railway 没有澳大利亚的机房，可选的地区是美国西部（加利福尼亚）、美国东部（弗吉尼亚）、欧洲西部（阿姆斯特丹）和东南亚（新加坡）。**建议选新加坡**，离澳大利亚最近。数据库里的客户资料和磁盘上的文件都存在所选的地区，也就是澳大利亚境外。公司的隐私政策应当写明这一点，拿不准就问一下法律顾问。地区要在第一次部署时就选好：服务挂了磁盘之后再换地区，磁盘要整个迁过去，迁的时候 CRM 停机。做法见第 2 节开头和 2.1、2.2。

### 哪些实测过，哪些没有

- Railway 用的单容器镜像在本机的 Docker 里构建并运行过：数据库迁移、登录、接线索、上传与缩略图、从网站拉线索、命令行重置密码。也按 Railway 的条件跑过：平台指定端口、磁盘属主为 root、外部 Postgres。
- **没有在 Railway 平台本身部署过。** 第 2、3 节的页面步骤在 2026-12-17 对照 Railway 的官方文档核对过，按钮名称可能略有出入。Railway 的备份和恢复、回滚、`railway ssh` 都还没有实际用过。
- 附录里自己服务器的那一套（Compose、Caddy 的 HTTPS、备份和恢复脚本）在本机完整跑过。
- Pylon 已用真实账号只读验证过（见第 6 节）。正式域名的证书签发没有做过。客户邮件（第 7 节）是对着一个替身 Zoho 服务测的，没有连过真实的 Zoho 账号；限速、会话编号和撤销授权这几处是按 Zoho 2026 年 11 月的官方文档写的，Zoho 被要求慢一点时到底怎么回答，文档没有写，只能等真实使用时确认。AI 助手（第 8 节）是对着一个替身模型服务测的，没有用真实密钥调用过。从网站拉线索是对着一个按网站代码写的替身接口测的，没有连过真实的网站后台；邮件中继同样是对着替身测的。

### 先在自己电脑上看一看（演示数据）

正式部署之前，可以先在自己的电脑上把系统跑起来看一遍。它自带演示账号和演示订单，默认不连任何外部服务，数据只留在这台电脑上（AI 助手的例外见下）。

1. 安装 [Docker Desktop](https://www.docker.com/products/docker-desktop/)（Windows 和 Mac 都有），装好后打开它，等它显示正在运行。
2. 把代码下载到电脑：在 GitHub 仓库页面点 **Code → Download ZIP** 并解压，或者用 `git clone`。
3. 在代码所在的文件夹里打开终端（Windows：在文件夹空白处点右键，选"在终端中打开"；Mac：右键文件夹，选"新建位于文件夹位置的终端窗口"），运行：

   ```bash
   docker compose -f docker-compose.local.yml up --build
   ```

4. 第一次要构建程序，需要几分钟。终端里出现 `web` 开始运行的字样后，用浏览器打开 <http://localhost:3000>。

演示账号的密码都是 `Bluven-demo-1`：

| 登录邮箱 | 角色 | 登录后先看到 |
|---|---|---|
| `manager@bluven.demo` | 经理 | 报表、全部订单、未分配线索 |
| `sam@bluven.demo`、`alex@bluven.demo` | 销售 | 自己的订单、任务和提醒 |
| `finance@bluven.demo` | 财务 | 定金、应收尾款和已到账的尾款 |
| `ops@bluven.demo` | 运营 | 待接收的订单、安排中的工单、已安装待尾款的工单 |
| `admin@bluven.demo` | 管理员 | 用户、规则和各项接入设置 |

演示数据是 16 张处在不同阶段的订单：两条未分配线索、一条已分派还没开工的线索，以及跟进中、设计方案、方案已发（其中一张六天没动静，能看到闲置提醒）、已付定金（一张资料夹齐全可以推送，一张还差资料）、已推送待接收、运营处理中、已安装待尾款（合规证书已归档，已请销售要尾款，尾款已逾期）、已完成各一两张，另有丢单和暂缓各一张。已推送待接收的那张，订单页上能看到助手从报价单读出来的内容；运营处理中的那张，清单是从报价单写进来的，防撞柱从仓库出，面板和逆变器到了仓库，电池还没到，所以还不能选电工和安装日期；已完成的那张能看到每单成本。采购页里有两家虚构的供应商、几个虚构的型号（价格和重量也是编的）和两个仓库及其期初库存。演示里没有接客户邮件、Pylon 和通知邮件，对应页面会显示"未设置"；自动发给客户的邮件会写好留在订单上，注明没有发出。AI 助手默认也是关着的。终端里或代码文件夹的 `.env` 文件里设了 `GEMINI_API_KEY` 或 `ANTHROPIC_API_KEY` 时，它会打开，把演示订单的内容发给对应的服务，并按用量收费。

用完在终端里按 Ctrl+C 停止。想清空重来，运行 `docker compose -f docker-compose.local.yml down -v`，下次启动会重新生成演示数据。3000 端口被占用时，在命令前加 `CRM_PORT=3001`（PowerShell 里先执行一行 `$env:CRM_PORT=3001`）。

这只用来看和试，不能当正式系统用：没有 HTTPS，账号密码是公开的。演示配置在 Linux 上实测过，没有在 Windows 和 Mac 上跑过。

---

## 2. 部署到 Railway

全程在 Railway 的网页上操作，步骤和当初部署网站后台基本相同。

**开始之前准备好：**

- 能进 Railway 项目的账号，并且知道它是哪个计划（见第 1 节）。
- Crazy Domains 的登录，2.6 加 DNS 记录时用。
- 第一个管理员的邮箱。
- 在 Railway 的账号设置（Account Settings）里把首选地区（preferred region）改成 **Southeast Asia (Singapore)**。新建的服务默认建在首选地区，先改好，后面建的 CRM 服务和数据库就都在新加坡。这一项只影响以后新建的服务，已有的服务不动。找不到这一项的话先跳过，建好服务后在各自的 Settings 里改地区，见 2.1 和 2.2。

**在 Railway 上，改动要点 Deploy 才生效。** 在画布上加磁盘、改变量、改服务的设置，改动先攒着，画布上方出现一条提示，写着有几处改动。点 **Details** 可以看改了什么，点 **Deploy** 才真正生效，受影响的服务会重新部署。Networking 里的域名设置例外，改了立即生效。改了却没生效，多半是忘了点 Deploy。下面各步写明了在哪里点。

### 2.1 从 GitHub 创建服务

1. 打开 Railway，进入放网站后台的那个项目（放在同一个项目里最方便，也可以新建项目）。
2. 点画布右上角的 **+ New**（有的版本写作 **+ Create**，也可以按 Ctrl/Cmd + K）→ **GitHub Repo** → 选 `DDuu123321/bluven-crm`。如果列表里没有，按提示在 GitHub 授权页把这个仓库勾上。
3. 点开新建的服务，在 **Settings** 里确认三件事：
   - **Source** 里的分支是仓库的默认分支，现在仓库里也只有这一个分支。以后推送到这个分支，Railway 就自动构建并部署。
   - **Root Directory 留空**。仓库根目录有 `Dockerfile`，Railway 会自动用它构建，构建日志里会出现 "Using detected Dockerfile!"。
   - 地区（Region）是 **Southeast Asia (Singapore)**。不是的话现在就改。等加了磁盘再改，就要迁磁盘、停机。
4. 构建、启动命令都不用填。镜像启动时会自己完成三件事：升级数据库结构、写入基础数据和第一个管理员、同时启动网页服务和后台任务。

第一次部署会起不来，因为还没有数据库和变量，部署日志里写的是 `DATABASE_URL is not set`。继续往下做。

### 2.2 添加 PostgreSQL

点 **+ New → Database → Add PostgreSQL**，等它变绿。然后点开它，在 **Settings** 里核对地区也是 Southeast Asia (Singapore)，和 CRM 服务在同一个地区。

- CRM 用自己独立的数据库，**不要和网站后台共用同一个 Postgres**。
- 数据库默认只有项目内部连得上，CRM 走的就是内部网络。不要在它的 **Settings → Networking** 里打开 Public Access：CRM 用不着，打开之后数据库从公网也连得上，流量还要另外计费。

### 2.3 添加磁盘

资料（照片、合同、账单）存在磁盘上。不加磁盘的话，每次重新部署文件都会丢。

1. 在画布空白处点右键（或按 Ctrl/Cmd + K），选添加 **Volume**，按提示选 CRM 服务。
2. **Mount path 填 `/data`**。
3. 先不用点 Deploy，和 2.4 的变量一起点。

容量：Hobby 计划的磁盘最大 5 GB。Pro 默认 50 GB，不够时点开这块磁盘，在它的设置里点 **Live Resize** 扩容，不用停机，最大可以自己扩到 1 TB。只能扩大，不能缩小。磁盘按实际用掉的空间计费，每 GB 每月 0.15 美元。不要等到满了再扩：满了之后扩容，服务会重启一次。

一个服务只能挂一块磁盘。不需要设置 `RAILWAY_RUN_UID`，镜像启动时会自己把磁盘交给应用使用。

### 2.4 填变量

CRM 服务 → **Variables** → **RAW Editor**，粘贴下面整块，把三处 `<...>` 换成真实值。等号后面空着的几项现在不填，空着就是这项功能先不开：

```env
DATABASE_URL=${{Postgres.DATABASE_URL}}
APP_URL=https://crm.bluven.com.au
PORT=3000
APP_TIMEZONE=Australia/Sydney
MAX_UPLOAD_MB=200

SEED_ADMIN_EMAIL=<第一个管理员的邮箱>
SEED_ADMIN_NAME=<管理员姓名>
SEED_ADMIN_PASSWORD=<临时密码，至少 10 位，第一次登录会被要求改掉>

BLUVEN_LEADS_URL=
BLUVEN_LEADS_KEY=

MAIL_RELAY_URL=
MAIL_RELAY_KEY=

PYLON_API_TOKEN=
PYLON_WEBHOOK_SECRET=

ZOHO_CLIENT_ID=
ZOHO_CLIENT_SECRET=

GEMINI_API_KEY=
```

粘贴后点画布上方的 **Deploy**。2.3 的磁盘和这里的变量一起生效，Railway 重新部署 CRM。

要点：

- `DATABASE_URL=${{Postgres.DATABASE_URL}}` 原样粘贴。如果数据库服务的名字不是 `Postgres`，把花括号里的名字改成它的名字。
- `APP_URL` 填最终的正式地址，开头的 `https://` 要带上，后面什么都不加，比如 `https://crm.bluven.com.au`。不要从浏览器地址栏复制登录后的地址，那样会带上 `/login` 之类的路径。它用于通知邮件里的链接，链接是在它后面接上路径拼成的。填得不对，比如少了 `https://`，或者后面带了路径，CRM 不会启动，部署日志里写着是这一项、该怎么填。
- `PORT=3000` 要和下一步生成域名时选的端口一致。
- 空着的几项，各在后面的章节里说怎么填：
  - `BLUVEN_LEADS_URL` 和 `BLUVEN_LEADS_KEY`：网站线索，见第 4 节。要等网站后台的地址确认了再填。两项没填全时，CRM 不去取线索，别的部分照常。
  - `MAIL_RELAY_URL` 和 `MAIL_RELAY_KEY`：通知邮件，见第 9 节。
  - `PYLON_API_TOKEN` 和 `PYLON_WEBHOOK_SECRET`：Pylon，见第 6 节。
  - `ZOHO_CLIENT_ID` 和 `ZOHO_CLIENT_SECRET`：客户邮件，见第 7 节。
  - `GEMINI_API_KEY`：AI 助手，见第 8 节。默认用 Google Gemini。另一个选择是 Anthropic：填 `ANTHROPIC_API_KEY`，再加一行 `AI_PROVIDER=anthropic`，见 8.6。
- 以后填的时候，等号后面只写值本身，不要留说明文字或尖括号。一项填了任何东西，CRM 一般就当它已经设好，照着去用。AI 助手的密钥例外：密钥里有空格、换行或中文，或者整个在尖括号里，CRM 不用它，AI 助手保持关闭，原因写在 Administration → AI assistant 页面上。
- `BLUVEN_LEADS_URL` 和 `MAIL_RELAY_URL` 同样要填完整的地址，以 `https://` 开头。其中一项填错时，CRM 照常运行，只是对应的功能不工作：后台任务启动时的日志里，那一项的地址写成 an address that is not valid；网站线索的地址在 Administration → Intake channels 上也这样显示。
- 这些值只填在 Railway 的 Variables 里，不要写进代码或文档。
- 密钥这类值可以封存：在那个变量右边的 ⋮ 菜单里点 **Seal**。封存后值照常传给 CRM，但 Railway 的页面上和接口里再也看不到，也不能解封，要换只能重新填一遍。封存过的变量在 RAW Editor 里改不了。

### 2.5 生成临时域名并测试

1. 服务 → **Settings → Networking → Public Networking** → **Generate Domain**，得到 `xxxx.up.railway.app`。要求选端口时选 `3000`。
2. （推荐）在 **Settings** 里把 **Healthcheck Path** 填成 `/api/intake/health`，点 Deploy。以后每次部署，Railway 会等这个地址答出正常结果才算部署成功；5 分钟内答不出来，这次部署标为失败。它只在部署时检查，平时不替人盯着系统是否活着，日常检查见第 10 节。
3. 点开 **Deployments** 里最新的一次，看 Deploy Logs，成功的标志依次是：
   - `[start] database migrations`，后面是 `All migrations have been successfully applied.`
   - `[start] reference data`，后面是 `Created the first admin account: ...`
   - `[start] web server on port 3000, worker running; files in /data/storage`
   - `worker started (...)`
4. 浏览器打开 `https://xxxx.up.railway.app/api/intake/health`，应显示 `{"ok":true}`。
5. 打开 `https://xxxx.up.railway.app`，用变量里的管理员邮箱和临时密码登录，按提示设置自己的密码。
6. 随便建一条线索，在 Documents 页上传一张照片，确认能看到缩略图。然后在这次部署右边的 ⋮ 菜单里点 **Redeploy**，等它重新起来，回来看照片还在不在。在，说明文件确实存进了磁盘。

登录成功后，可以把 `SEED_ADMIN_PASSWORD` 这个变量删掉，删完同样要点 Deploy。它只在数据库里一个用户都没有时才起作用。

### 2.6 绑定 crm.bluven.com.au

`bluven.com.au` 的 DNS 在 Crazy Domains 管理（见第 1 节），这两条记录加在那里。

1. 服务 → **Settings → Networking → Public Networking** → **+ Custom Domain**，填 `crm.bluven.com.au`，端口选 `3000`。
2. Railway 会显示要添加的 DNS 记录，现在是**两条**：一条 `CNAME`，一条用于验证归属的 `TXT`。**两条都要加**，只加 CNAME 的话域名会一直 404。这一页先开着，下面要从这里复制。
3. 登录 Crazy Domains，进入 **My Products**，找到 `bluven.com.au`，在 **Premium DNS** 那一行点 **MANAGE**。
4. 加 `CNAME` 记录。名称一栏只填 `.bluven.com.au` 前面的部分，也就是 `crm`；填成整个 `crm.bluven.com.au` 的话，会变成 `crm.bluven.com.au.bluven.com.au`。值一栏从 Railway 页面原样复制，一个字都不改。
5. 加 `TXT` 记录。名称同样只填 `.bluven.com.au` 前面的部分：Railway 显示的名字去掉 `.bluven.com.au`，例如 `_railway-verify.crm`。值同样从 Railway 原样复制。
6. 已有的根域名、`www` 和 MX（邮件）记录都不要动。它们管着网站和公司邮箱。
7. Crazy Domains 的改动一般 15 分钟到几个小时生效，Railway 的文档说最长可能要 72 小时。生效之后 Railway 页面上的状态变绿，证书一般在一小时内自动签发。
8. 打开 `https://crm.bluven.com.au` 登录确认。

Crazy Domains 的菜单名称可能和这里写的略有出入，以页面为准。

### 2.7 开启备份

数据在两个地方：Postgres 服务的数据库和 CRM 服务的磁盘。两个都要备份。Railway 的备份是给磁盘拍快照，数据库的数据也在它自己的磁盘上，所以两边的做法一样。

1. 点开 Postgres 服务，打开 **Backups** 页，把 Daily、Weekly、Monthly 三档定时备份都打开。Pro 计划下新建的数据库默认已经开着，核对一下即可。
2. 点开 CRM 服务，同样在 **Backups** 页把三档都打开。它默认一档都没开。

| 档 | 多久备份一次 | 留多久 |
|---|---|---|
| Daily | 每 24 小时 | 6 天 |
| Weekly | 每 7 天 | 27 天 |
| Monthly | 每 30 天 | 89 天 |

三档都要开的原因：被误删的资料 30 天后才从磁盘上移除（见第 11 节）。只开每天那一档的话，文件移除 6 天之后就找不回来了。

要知道的几点：

- 备份留在 Railway 里，只能恢复到同一个项目的同一个环境，Railway 之外没有副本。清空（Wipe）一块磁盘会连它的备份一起删掉。想在 Railway 之外再留一份，现在没有现成的做法，需要时和开发者商量。
- 备份按磁盘的价格计费，只算每份备份独有的那部分数据。
- 同一页可以手动备份一次，升级前建议先做。手动备份的大小上限是磁盘容量的一半。

**正式启用之前至少演练一次恢复**，确认备份真的能用。做法见 3.4。

### 2.8 升级

把新代码推送到 Railway 跟踪的分支，Railway 会自动重新构建并部署。数据库结构的变更在新版本启动时自动执行。

- 升级前先在两个服务的 Backups 页各手动备份一次。
- 因为挂了磁盘，重新部署时会有几十秒的中断（Railway 不允许新旧两个版本同时挂同一块磁盘）。挑没人用的时间推送。
- 部署完看一眼 Deploy Logs 里那四行成功的标志（见 2.5）。新版本起不来时怎么办，见 3.3。

下面几条说的是从旧版本升级时，数据库迁移会自动做的换算。第一次部署的数据库是空的，用不到；带着旧数据升级时才相关。

从流程改版之前的版本升级时，数据库迁移会自动把已有订单换算到新的阶段：按订单上已经发生的事实重新计算，例如"已联系"变为"跟进中"，"已报价""已签约"变为"方案已发"，"定金待确认""定金已确认"变为"已付定金"，"运营已接收"变为"运营处理中"。不需要手工处理，升级前照常备份即可。

从 2026-12-14 之前的版本升级时，迁移还会给已有的记录补上"运营一侧"的标记：运营传的文件（合规证书除外）、运营邮箱收发的信、系统发给客户的三封信，以及运营改工单、写备注、记补贴留下的时间线条目。升级之后销售就看不到它们，主管和运营照常。同样不需要手工处理。

从 2026-12-15 之前的版本升级时，已有的工单保留原来手选的备货状态，不受"货到了才能选电工和安装日期"的约束；运营在工单清单上列了第一行之后，这张工单才按新规则走。同样不需要手工处理。

从 2026-12-15 只有订货和到货、还没有库存的那一版升级时，迁移会给已经标了到货的订货单行补上到货地点：工单已经完工或取消的，记为到了客户现场；其余的，连同工单写明从库存出的件数，记到新建的一个仓库，名叫 Warehouse（没有这类记录就不建）。还在办的工单从库存拿的件数，在这个仓库记成一条期初盘点，备注写的是 Opening stock: what jobs had taken from stock before stock was kept per warehouse。这个仓库可以在 Purchasing → Stock 里进去点 Rename or switch off 改名；架子上实际有多少，以运营盘的数为准。订货单行还多记一样：为工单订的货是在哪一刻改成库存的（日期和时间）；工单多记清单要不要对照报价单核对、为什么，以及运营核对清单时报价单读出来的是什么。已有的记录这些都空着，不需要手工处理：升级之前就改成了库存的货，和一开始就给库存的一样，按到货那天算进库存的平均运费；已有的清单都不标要核对，要不要核对、为什么，从升级之后才开始记；核对时报价单读出来的是什么，从升级之后第一次核对才开始记，在那之前，重读出来的只和它替换的那一次比，一样的不再标。

### 2.9 在 Railway 上要知道的几件事

- **上传。** Railway 要求一个请求的上传部分在 5 分钟内完成。照片和 PDF 没问题，几百 MB 的视频在慢网络下可能失败，所以上面把 `MAX_UPLOAD_MB` 设成了 200。
- **邮件。** Railway 在 Hobby 及以下的计划上屏蔽外发 SMTP（网站后台已经踩过这个坑），Pro 及以上才放开。CRM 的通知邮件通过网站的邮件中继发送，哪个计划都能用，见第 9 节。客户邮件（第 7 节）走的是 Zoho 的网页接口，不受这个限制。系统内的通知不受影响。
- **只能跑一个副本。** 挂了磁盘的服务不能开多副本，CRM 也不需要。
- **进程。** 网页服务和后台任务在同一个容器里。任何一个意外退出，容器都会退出并由 Railway 重启。Railway 默认最多连续重启 10 次，还起不来就停在那里，要人去看日志（见 3.2）。
- **不要打开 Serverless。** 服务 Settings 里的 Serverless（以前叫 App Sleeping）会让闲着的服务休眠。CRM 的后台任务要一直跑，这一项保持关闭。

---

## 3. 在 Railway 上的日常操作

部署之后会反复用到的几样操作。这一节是按 Railway 2026-12-17 的官方文档写的，还没有在 Railway 上实际做过，按钮名称以页面为准。

### 3.1 改变量

1. 点开 CRM 服务 → **Variables**，新增或修改。
2. 点画布上方的 **Deploy**。不点的话改动只是攒着，CRM 还在用旧的值。
3. CRM 会重新部署，中断几十秒，和升级时一样。所以几项变量尽量一次改完再点 Deploy，并且挑没人用的时间。

后面各节说"填进 Railway 的 Variables"，指的都是这三步。

### 3.2 看日志和用量

- **部署日志。** 点开 CRM 服务 → **Deployments** → 点最新的一次。**Deploy Logs** 是程序运行时写的，CRM 的启动过程（`[start]` 开头的几行）和后台任务的日志都在这里。**Build Logs** 是构建镜像时的。**Network Logs** 里有每个网页请求。
- **跨服务搜索。** 项目顶部的 **Observability** 可以在所有服务的日志里搜。
- **保留多久。** Hobby 7 天，Pro 30 天。要留着的日志及时复制出来。
- **用量。** 服务的 **Metrics** 页有 CPU、内存、公网流量和磁盘用量（Volume Usage）。Railway 的文档里没有提到磁盘快满时会提醒，要自己看，见第 10 节。

### 3.3 重新部署和回滚

在服务的 **Deployments** 页，每一次部署右边有 ⋮ 菜单：

- **Redeploy**：用同一份代码和设置再部署一次。
- **Rollback**：在以前的某一次部署上点，换回那一次的镜像和当时的变量。

推送了代码但 Railway 没有自动部署时，按 Ctrl/Cmd + K，输入 Deploy Latest Commit。

新版本起不来时：

1. 先看这次部署的 Deploy Logs。`[start]` 开头的行会写明卡在哪一步，比如某个变量没填、`APP_URL` 填得不对、数据库迁移失败。
2. 是变量的问题，改对后点 Deploy。
3. 是新代码的问题，一时修不好，在上一次成功的部署上点 Rollback，先让大家能用。

回滚要知道的两点：

- **回滚换回的是镜像和变量，数据库不会跟着退回去。** 数据库是另一个服务。新版本已经做过的数据库结构变更还在，旧代码不一定能在新结构上正常工作。所以回滚只当应急用，回滚后把情况告诉开发者，尽快修好再部署。
- 只能回滚到镜像还留着的版本：Hobby 是 72 小时内的，Pro 是 120 小时内的。更早的版本菜单里没有 Rollback，只能 Redeploy，那会按当时的代码和变量重新构建。

### 3.4 恢复备份

恢复会把磁盘换成备份那一刻的内容，那之后新增的数据就不在了。恢复数据库和恢复资料是分开的两次操作，一般两边都要做。演练放在正式启用之前，系统里还只有测试数据的时候做。

1. 点开要恢复的服务（Postgres 或 CRM）→ **Backups**。
2. 按日期找到要用的那份备份，点 **Restore**。
3. 等几秒到几分钟。画布上方出现待生效的改动，点 **Details** 看一眼，再点 **Deploy**。
4. 服务带着恢复出来的磁盘重新启动。恢复出来的是一块新磁盘，名字带着备份的日期，挂在原来的位置。原来那块还留着，只是没有挂载。
5. 另一个服务照做一遍。
6. 登录 CRM，打开一张有资料的订单，确认数据和文件都对。

要知道的几点：

- **两边选时间最接近的一对备份。** 差几个小时的话，磁盘选晚的那一份：磁盘上多出几个文件没有影响，少了文件，订单里对应的资料会打不开。
- 恢复之后，新磁盘上只带着到这份备份为止的备份，更新的那些备份留在原来那块磁盘上。所以原来那块磁盘先别删，确认恢复无误、也用不着更新的备份之后再删。
- 删掉的磁盘 48 小时内还能找回，Railway 会发一封带恢复链接的邮件。过了就没有了。
- 只能恢复到同一个项目的同一个环境。

### 3.5 连进容器执行命令

少数操作要在 CRM 的容器里执行命令，比如唯一的管理员忘了密码（见第 11 节）。用 Railway 的命令行工具：

1. 在自己电脑上安装：`npm i -g @railway/cli`（要先装 Node.js）。Mac 上也可以用 `brew install railway`。
2. 执行 `railway login`，按提示在浏览器里登录。
3. 在任意一个文件夹里执行 `railway link`，按提示选工作区、项目、环境和 CRM 服务。
4. 执行 `railway ssh`，进到 CRM 的容器里。第一次用时，它会提示登记一把本机的 SSH 密钥，照着做。
5. 执行要跑的命令，完了输入 `exit` 退出。

只跑一条命令的话，可以写成 `railway ssh -- 命令`。这条路还没有实际走过，命令报错的话把提示发给开发者。

### 3.6 费用和花费上限

Railway 的账单是月费加用量，月费里含同样金额的用量（Hobby 5 美元，Pro 20 美元）。用量的单价（2026-12-17）：

| 项目 | 单价 |
|---|---|
| 内存 | 每 GB 每月 10 美元 |
| CPU | 每核每月 20 美元 |
| 磁盘 | 每 GB 每月 0.15 美元，按实际用掉的空间算；备份同价，只算每份独有的数据 |
| 公网流出的流量 | 每 GB 0.05 美元 |

CRM 和它的数据库实际用多少内存和 CPU，没有在 Railway 上量过。部署后在两个服务的 Metrics 页看，当月的花费在工作区的 Usage 页看。

Usage 页的 **Set Usage Limits** 可以设两种上限，要工作区的管理员才能设：

- **Custom email alert**：到了金额发邮件提醒，服务不受影响。建议设一个。
- **Hard limit**：到了金额，**工作区里所有服务全部下线**，网站后台如果在同一个工作区也会一起停，要调高或取消上限才恢复。不建议设。要设的话留足余量，最低 10 美元。

---

## 4. 接通网站线索

网站后台已经准备好了一个给 CRM 取线索的接口，地址是网站后台的地址加 `/api/crm/leads`。CRM 每分钟去取一次。**网站的代码一行都不用改**，两边填同一把密钥即可。

**先确认网站后台的地址。** 以前的版本写的是 `cms.bluven.com.au`，但 2026-12-16 查 DNS 没有这个名字。接通之前，先和网站一侧确认网站后台现在的地址。它在 Railway 上的话，网站后台服务的 **Settings → Networking** 里列着它的域名。下面第 3 步要用这个地址。

1. 生成一把密钥。在自己电脑上运行：

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

2. **网站后台这边**：Railway → 网站后台（CMS）服务 → Variables，把 `CRM_SYNC_KEY` 设成这把密钥，点 Deploy，它会重新部署。
3. **CRM 这边**：把 `BLUVEN_LEADS_KEY` 设成同一把密钥，`BLUVEN_LEADS_URL` 设成确认过的网站后台地址加 `/api/crm/leads`，也就是 `https://<网站后台的地址>/api/crm/leads`。两项填在 CRM 服务的 Variables 里，点 Deploy（见 3.1）。
4. 登录 CRM，打开 Administration → Intake channels。最上面的 "Bluven website" 应显示绿色的 **Connected** 和最近一次检查的时间。显示红色 Failing 时，旁边会写明原因，例如密钥不一致。
5. 在网站上提交一条测试询价，一两分钟内它会出现在 CRM 的 Unassigned leads 里。

要知道的几点：

- **从接通那一刻开始取。** 接通之前网站上已有的线索不会进来。如果想把一段时间以来的旧线索也带进来，在第一次启动前设置 `BLUVEN_LEADS_SINCE`，例如 `2026-07-01T00:00:00+10:00`。这些旧线索作为"历史"进入：不进未分派池，不发通知，在 Unassigned leads 页的 Imported history 里查看。其中某个人之后再次询价时，会自动转入未分派池。
- **不会丢，也不会重复。** 网站自己保存着每条线索。CRM 停机期间的线索，恢复后下一分钟就会补上。同一条线索只会进来一次。
- **连续失败会提醒。** 连续 5 次取不到时，管理员会收到一条通知。
- **目前带过来的信息比较少。** 网站这个接口现在只给联系方式、地址和感兴趣的产品，不带电费、时间计划、备注等。想带全，需要在网站后台改十几行，写法见 `docs/bluven-lead-forwarding-spec.md`。改不改都不影响上线。

---

## 5. 上线前在系统里要做的设置

用管理员账号登录后，按顺序做：

1. **建用户。** Administration → Users → Add user。每个人一个账号，勾选角色：
   - Sales：销售，只看到自己的订单。订单推送给运营之后，看不到运营一侧的进度。同时勾了 Manager、Admin 或 Operations 的账号看得到，所以只做销售的人只勾 Sales。
   - Manager：经理，看到全部订单，包括运营一侧的内容，负责分派。
   - Finance：财务，查看定金和尾款，确认尾款到账，处理退款。
   - Operations：运营，接受或拒绝推送来的订单，接受时核对并标记定金到账，安排工单，维护电工名单，标记完工，上传合规证书后请销售要尾款，关闭工单。
   - Admin：管理员，管用户、接入渠道、规则和客户邮件模板。

   一个人可以有多个角色。你给每个人设一个临时密码，当面或电话告诉对方，对方第一次登录时会被要求改密码。

2. **确认网站线索已接通。** Administration → Intake channels，见第 4 节。

   **补全线索来源。** Administration → Lead sources（经理也能改）。这是销售开工时必选的"客户从哪里来"，合作方按它结算。默认七项：Bluven website、Partner、Purchased lead、Referral from a customer、Advertising、Called or walked in、Other / not known。可以把每家合作方单独列一项，也可以只留一个 Partner、让销售在旁边的备注里写是哪家。

3. **检查交接清单。** Administration → Handoff checklist。默认必填：电费账单、安装位置照片、电表箱照片。地址完整、客户接受的方案、定金付款凭证这三项是内置的，始终必填；签字合同不是必填。可以按需要增减资料类型。

4. **检查丢单原因。** Administration → Lost reasons。默认给了十个，可以增删改。

5. **检查规则。** Administration → Rules。默认 5 天提醒销售、8 天提醒经理、10 天回池，定金建议比例 10%。
   同一页还有资料保留的设置：默认订单结束后保留 2 年，到期前 30 天提醒销售和经理，**不自动删除**。要不要打开"到期自动删除"由你们决定；不打开的话，过期的资料每周提醒经理一次，直到有人处理。

   **检查运营的提醒和客户邮件。** Administration → Operations and customer e-mails。默认完工后 2 个工作日提醒运营申请补贴；尾款是 5 个工作日：完工后这么久还没要尾款、要过之后这么久还没到账，各提醒运营一次，客户的付款期限也是它，从要尾款那天算起。同一页是自动发给客户的三封邮件（欢迎、安装日期、完工感谢）的英文文字，请负责人过目；感谢信不提尾款，尾款由销售在合规证书归档后向客户要。每封可以单独关掉。欢迎信可以给某个州另写一套：在 Welcome 下面展开那个州，标题和正文都填上；不填的州用通用的。从哪个邮箱发也在这一页选，见 7.5。

6. **录入供应商、目录和仓库，盘期初库存。** 用运营的账号，Operations → Purchasing，右上角的 Suppliers、Equipment 和 Stock。供应商连同账期天数一起录，最晚付款日按它算；目录按具体型号录，分面板、逆变器、电池、其他四类，每个型号填单价（不含 GST）和单件重量，成本按它们算，缺了的地方成本页会提示；Stock 里点 Add a warehouse 把仓库一个个加上，再点每个仓库的 Open and count，在 Count the shelves 里填架子上的件数，备注写 Opening stock，点 Save the count，这就是期初库存。录好之后运营才能对上清单里的型号、录入订货单、从仓库出货。清单没核对、货没到齐的工单不能选电工和安装日期，所以这一步要在第一张工单排期之前做完。已经在办的工单不受影响，需要时补列清单即可。

7. **接 Pylon（可选）。** 见第 6 节。不接也能用，报价版本由销售手动录入。

8. **接客户邮件（可选）。** 见第 7 节。不接也能用，只是和客户的邮件往来不会出现在订单里。

9. **开启 AI 助手（可选）。** 见第 8 节。不开也能用，只是没有总结、回信草稿、附件识别、账单读取和交接简报。

10. **看一眼邮件模板（接了客户邮件才用得上）。** Administration → Email templates。系统自带四个英文模板：首次联系、索要账单和照片、报价跟进、确认成交后的定金与下一步。经理可以改写、增加、隐藏或删除。

---

## 6. 接入 Pylon

Pylon 那边，进入 Settings → Integrations & API → API settings：

1. 点 Create API token，权限选 Read。把得到的 token 填进 `PYLON_API_TOKEN`。**只做这一步，Pylon 对接就能用了**：CRM 每分钟去 Pylon 读一次新事件。
   **token 只在创建成功的那一刻显示一次**，是一长串字符，当场复制下来。关掉之后页面上只剩名称，再也看不到，Pylon 发来的通知邮件里也没有。没来得及复制的话，再建一个新的，然后在旧的那一行点右侧的 ⋮ 把它删掉。
2. 可选，想让事件几秒内到达再做：点 Add a destination，URL 填 `https://crm.bluven.com.au/api/webhooks/pylon`，勾选这六类事件：
   `solar_projects.created`、`solar_projects.updated`、`solar_designs.created`、`solar_designs.updated`、`web_proposals.signed`、`gateway_payments.created`。
   Pylon 会显示一次 secret，把它填进 `PYLON_WEBHOOK_SECRET`，同样只显示一次，当场复制。这一步要等 CRM 已经部署在上面那个地址之后才能做。不做也不影响功能，事件会在一分钟内到达。

两个变量填在 Railway 上 CRM 服务的 Variables 里，点 Deploy 后生效（见 3.1）。

回到 CRM 的 Administration → Pylon，"Connection" 一栏的 API token 应显示 Configured，"Reading Pylon’s events" 应显示最近一次读取的时间。这个页面也列出与订单有关的事件和处理结果，失败的可以点 Try again。

接好之后的效果：

- 销售在订单的 "Proposal & deposit" 页点 Design in Pylon，Pylon 会带着客户信息和 CRM 订单号打开。**订单号就是两边对账的依据，不要在 Pylon 里改项目的 reference number。**
- 项目已经在 Pylon 里、当初没带订单号的：在同一页点 Link Pylon project，粘贴这个项目在 Pylon 里的地址（浏览器地址栏里 `https://app.getpylon.com/library/...` 那一串），先点 Check 核对客户和地址，再点 Link project。它已有的设计会立刻变成报价版本；客户已经签过字的，签字 PDF 直接存进订单，那一版标为客户接受。
- Pylon 里每做一版设计，CRM 自动出现一个报价版本，订单进入 Design。
- 客户在 Pylon 网页上签字，CRM 自动把签字 PDF 存进订单，把那一版标为客户接受，并提醒销售记录定金。订单阶段不因签字改变。
- 客户通过 Pylon 支付网关付定金，CRM 自动生成定金记录，订单变为 Deposit paid；运营接收订单时确认到账。

说明：读取 Pylon 的事件、项目和设计，关联项目生成报价，以及已签字项目的签字文件存档，都已经用 Bluven 的真实 Pylon 账号验证过（只读，没有改动 Pylon 里的任何东西）。Webhook 投递和支付网关付款这两条还没有在真实账号上见过，第一次出现时请在 Administration → Pylon 页面确认事件是 Done；如果出现 Failed，把页面上的错误信息发给开发者。

---

## 7. 接入客户邮件（Zoho Mail）

接好之后，每个销售把自己的 Zoho 邮箱连到 CRM。销售和客户的邮件自动出现在对应的订单里，也可以直接在订单里写信和回信，信从销售自己的邮箱发出，Zoho 的已发送里照常有一份。

这里说的是**销售和客户之间的邮件**，和第 9 节的系统通知邮件是两回事，互不影响。

### 7.1 在 Zoho 里登记一次

整个公司只做一次，由管理 Zoho 的人来做：

1. 打开 `https://api-console.zoho.com.au`，用公司的 Zoho 账号登录。Bluven 的邮箱在澳大利亚数据中心，所以是 `.com.au` 这个地址。
2. 点 Add Client，类型选 **Server-based Applications**。
3. 填三项：
   - Client Name：`Bluven CRM`
   - Homepage URL：`https://crm.bluven.com.au`
   - Authorized Redirect URIs：`https://crm.bluven.com.au/api/zoho/callback`
4. 点 Create。页面给出 Client ID 和 Client Secret。
5. 把这两个值填进 `ZOHO_CLIENT_ID` 和 `ZOHO_CLIENT_SECRET`：Railway 上 CRM 服务的 Variables，点 Deploy 后生效（见 3.1）。

回到 CRM 的 Administration → Email，"Client id and secret" 应显示 Entered。这只表示两个值已经填上，填得对不对要等第一个人连接邮箱时才知道。这个页面上也写着要填的回调地址，以它为准。

第 3 步的回调地址必须和 CRM 的正式地址一字不差，所以要等 CRM 已经在 `https://crm.bluven.com.au` 上能打开之后再做。

### 7.2 每个人连接自己的邮箱

销售、经理和运营都可以连接，每人做一次：

1. 登录 CRM，点右上角自己的名字，选 Mailbox。
2. 点 Connect Zoho Mail。浏览器会跳到 Zoho 的登录页，用**自己的**邮箱登录，点 Accept。
3. 跳回 CRM，页面显示 Connected。最近两周和自己客户的邮件会陆续出现在各自的订单里，邮件多的话要十几分钟。

同一页下面有一栏 **What is kept from this mailbox**，决定这个邮箱里哪些邮件会进 CRM，只有邮箱主人自己能改：

- **Customers I work with**（默认）：只保存和自己客户的往来。自己的客户是指订单现在或曾经分配给自己的客户，以及自己从 CRM 里写过信的客户。别的销售的客户写到这个邮箱里的信不保存。运营账号按运营的口径算：订单已被运营接收的客户，以及自己从 CRM 里写过信的客户。
- **Every customer in the CRM**：保存和所有客户的往来。只适合几个人共用的邮箱，例如 sales@。选了之后，任何一位客户资料上的地址和这个邮箱的往来，负责那张订单的人都能看到。

经理在 Administration → Email 能看到谁已经连接、各人选的保留范围、最近一次读取的时间和状态，也可以替别人断开，但不能替别人改保留范围。

### 7.3 它读什么，不读什么

- **只保存和客户往来的邮件。** 判断依据是客户资料上的邮箱地址，并且这位客户得是邮箱主人自己的客户（见 7.2 的保留范围）。此外只保存已经在跟进的会话里的后续来信，例如客户换了一个地址回信。邮箱里的其他邮件一概不保存，也不会被打开。
- 读取收件箱、已发送和自己建的文件夹。不删除、不移动、不标记已读。
- 各个邮箱轮流读，一轮接一轮。收件箱和已发送每一轮都读；自己建的文件夹每一轮读一个，轮着来，最多 20 个。邮箱不多时客户来信一两分钟内出现，邮箱多或者正在补读旧邮件时会慢一些。
- 新客户的邮箱地址录进 CRM、一张订单新分配给某位销售、或者运营新接收了一张订单之后，半小时内会回头把最近两周的往来补进来。每个文件夹最多往回看 5000 封。
- 客户来信进了销售的邮箱时，订单的负责销售会在 CRM 里收到一条通知。订单已被运营接受、还没关闭、也没有退回销售时，运营也收到一条，点开直接到运营订单页的邮件区。只进了运营邮箱的来信不通知销售。这类通知只在系统内显示，不另发邮件。
- 客户同时有几张进行中的订单时，系统不替人决定这封信属于哪一张：它出现在这位客户各张订单 Email 页的 **Not on an order yet** 里，负责销售会收到一条通知去认领。认领之前，这封信不进任何订单的时间线，AI 也不处理它的附件。
- **"是谁发的"不听邮件自己说的。** 只有已发送文件夹里的邮件，以及本人从那里挪到自建文件夹里的邮件，才算销售发出的；收件箱里一封自称是本人发的信不算。发件地址不在客户资料上，或者这个地址是随网站表单进来、还没有人确认过的，邮件上方会有黄色提示，回复时也不会默认发给这个地址。
- 邮件带的附件跟着邮件保存。销售在订单的 Email 页给附件选一个资料类型，点 File，它就进了订单的资料；客户签过字的文件可以直接存为签字版（Signed copy）。
- 销售从订单里发信时，可以勾选订单里已有的资料作为附件，单封合计不超过 20 MB。收件人里至少要有一个是客户资料上已确认的地址，防止把客户的资料发错人。
- 同一位客户一天之内发来的附件累计超过 250 MB 后，后面的附件不再保存，留在邮箱里看。一时取不到的附件，系统会在之后几个小时里再试三次。
- 运营能在自己的订单页上看这些邮件。订单推送之后到关闭之前，连接了邮箱的运营还可以在那里给客户写信和回信，信从运营自己连接的邮箱发出，在运营和主管那里标着 From operations。运营写的信和只进了运营邮箱的客户回信，销售在订单的 Email 页上看不到；客户同时写给销售的，销售看得到。退回销售期间和关闭之后，运营只能看。财务看不到。
- 邮箱主人随时可以自己断开。已经在订单里的邮件保留。

### 7.4 要知道的几件事

- **不要随意重新生成 Client Secret。** 各人邮箱的授权是用它加密保存的。换了之后原来的授权全部读不出来，所有人都要在 Mailbox 页重新点一次 Connect again。CRM 会在各人的 Mailbox 页和通知里提示。
- **Zoho 限制请求频率。** Zoho 公布的上限是每分钟 30 次接口请求，超过后会被锁一段时间，多久不公开。CRM 读邮箱时把请求均匀隔开，所有邮箱合计默认每分钟最多 24 次，可用 `ZOHO_REQUESTS_PER_MINUTE` 调整。如果 Zoho 仍然要求慢一点，CRM 会全部暂停 10 分钟，再被要求就 20、40、60 分钟，Administration → Email 顶部会写明暂停到几点。暂停期间不丢邮件，恢复后接着读；从 CRM 发信不受影响。
- 变量里的 Zoho 设置本身不对时（Client ID、Client Secret 或数据中心地址），CRM 不会让大家重新连接，只是暂停读取，并在 Administration → Email 里写明原因。改对之后自动恢复。
- 某个人不再有销售、经理或运营角色，或者账号被停用，这个人的邮箱会在一分钟内自动断开，授权同时撤销。已经在订单里的邮件保留。
- 断开邮箱时 CRM 会通知 Zoho 撤销授权。Zoho 没有确认时页面会提示：这时 CRM 手里已经没有授权了，想彻底放心可以到 Zoho 账号的 Connected Apps 里手动移除。
- 个别邮件读不了时不影响其他邮件。系统试三次后放弃，把它列在本人的 Mailbox 页和 Administration → Email 里，邮件本身还在邮箱里。
- 某个人改了 Zoho 密码、在 Zoho 里撤销了授权、或者账号被停用，这个人的邮箱会显示 Needs connecting again，本人重新连接一次即可。其他人不受影响。
- 一个邮箱只能被一个 CRM 用户连接。
- 如果公司的 Zoho 账号不在澳大利亚数据中心，另外设置 `ZOHO_ACCOUNTS_URL` 和 `ZOHO_MAIL_URL`，例如 `https://accounts.zoho.com` 和 `https://mail.zoho.com`，并到对应数据中心的 API console 登记。

### 7.5 运营自动发给客户的三封邮件

运营接受订单、发送安装日期、标记完工时，系统各自动给客户发一封邮件（欢迎、安装日期与到货、完工感谢）。它们也走 Zoho，所以要先完成 7.1。这三封信销售在订单上看不到，主管和运营看得到。

1. 决定从哪个邮箱发。建议用运营的公共邮箱（例如 `operations@...`），这样客户的回信都回到那里。
2. 用管这个邮箱的人的 CRM 账号登录，点右上角名字 → Mailbox → Connect Zoho Mail，登录的是那个公共邮箱。一个邮箱只能连到一个 CRM 账号上，一个账号也只能连一个邮箱：用自己的账号连了公共邮箱的那位运营，从订单上写给客户的信也从公共邮箱发出。
3. 管理员打开 Administration → Operations and customer e-mails，在 **Send from** 里选这个邮箱，保存。

要知道的几件事：

- **Send from** 不选时，每封邮件从执行那一步的运营自己连接的邮箱发出。那个人没有连接邮箱的话，邮件发不出去。
- 发不出去的邮件不会丢：它留在订单页的 E-mails to the customer 一栏，写着原因，执行那一步的人会收到通知。问题解决后点 Send again。
- 只发到已确认的客户邮箱。客户没有邮箱、或者邮箱是随网站表单进来还没人确认的，邮件不发并注明原因。
- 后台任务每分钟发送一次。发送失败按 5 分钟、30 分钟、3 小时重试。
- 完全没有接 Zoho 时，这三封邮件照样写好留在订单上，注明没有发出，由运营自己联系客户。其余流程不受影响。
- 邮件文字在同一页修改，每封可以单独关掉。改动只影响之后排队的邮件。

说明：这部分是按 Zoho 的官方接口文档写的，自动测试对着的是一个替身 Zoho 服务，**还没有连过真实的 Zoho 账号**。第一次连接时请先用一个人的邮箱试：连接、看最近的客户邮件是否出现、从订单里发一封信给自己。运营的三封自动邮件同样先用一张测试订单走一遍：接收、发送日期、完工，看三封邮件是否到达。如果连接失败或读取失败，把 Mailbox 页或 Administration → Email 页上显示的错误信息发给开发者。

---

## 8. 开启 AI 助手

AI 助手默认用 Google 的 Gemini 接口，这是 2026-12-16 定的。Anthropic 的接口保留着，改两个变量就能换过去，见 8.6。

开启之后 CRM 多出六样东西：

| 功能 | 在哪 | 什么时候做 |
|---|---|---|
| 订单总结 | 订单 Overview 页最上面 | 销售点 Write a summary；客户来信后也会自动重写 |
| 回信草稿 | 订单 Email 页写信和回信的窗口里 | 销售点 Write a draft 才生成，可以先写一句想说什么 |
| 附件识别 | 订单 Email 页，客户来信的附件旁 | 邮件进来后自动看一眼，建议放进哪个资料夹 |
| 账单读取 | 订单 Overview 页右侧的 Electricity bill | 文件进了 Electricity bill 资料夹后自动读 |
| 交接简报 | 运营的订单页最上面，销售的 Handoff 页 | 推送给运营后一两分钟内自动写好 |
| 读报价单 | 运营的订单页：接收前在 What the quote lists，接收后写进 What the customer bought | 推送给运营后一两分钟内自动读；运营可以点 Read the quote 或 Read it again 重读 |

所有 AI 写的或读的内容，页面上都标着 Written by AI 或 Read by AI。

### 8.1 拿到密钥

Gemini 接口按用量付费，需要一个密钥。密钥在 Google AI Studio 里建，属于一个 Google Cloud 项目。

**由负责人用公司的 Google 账号来做**，不用个人账号。密钥也由负责人自己填进 Railway，不交给别人转填：

1. 打开 `https://aistudio.google.com`，用公司的 Google 账号登录。第一次进入要同意 Google 的条款。条款要求使用的人年满 18 岁，并且用于业务。
2. 在 **API Keys**（或 **Get API key**）里新建一个 Google Cloud 项目，名称写 `bluven-crm`；也可以选公司已有的项目。
3. **给这个项目关联一个有效的结算账号（billing account）**，绑定公司的付款方式。在 AI Studio 的 Billing 里设置，或者在 Google Cloud 控制台的 Billing 里设置。这一步不能跳过，原因见下面。
4. **确认这个项目已经是付费等级。** 在 AI Studio 的 API Keys 页（或 Billing 页）看这个项目的等级（tier）：要显示 Tier 1 或更高，不能是 Free tier。还是 Free tier 的话，结算账号没有关联上或者还没生效，回到第 3 步，不要往下做。CRM 分不出密钥走的是免费服务还是付费服务，只能在这里看。
5. 在这个项目下新建密钥，名称写 `bluven-crm`，当场复制。
6. 负责人自己把密钥填进 Railway：CRM 服务 → **Variables**，变量名 `GEMINI_API_KEY`，填好后点画布上方的 **Deploy**，CRM 会重新部署（见 3.1）。不想让别人在 Railway 的页面上看到这把密钥的话，在这个变量右边的 ⋮ 菜单里点 **Seal** 封存，见 2.4；能连进容器执行命令的人仍然读得到。负责人还进不了这个 Railway 项目的话，先请开发者在 Railway 里把负责人邀请进这个项目：项目的 **Settings → Members**，用工作区的话是工作区设置里的 **People**（要 Pro 计划）。角色不要给 Viewer，Viewer 看不到变量。密钥不要发给开发者或别人，聊天、邮件、文档都不行。
7. 回到 CRM 的 Administration → AI assistant，Service 应显示 Google Gemini，Key 应显示 Configured。这只表示密钥已经填上，对不对要等第一次请求才知道。Key 显示 Not usable 时，填进去的不只是密钥，比如多了空格、换行或说明文字，页面上写着要改哪一项。

**为什么一定要关联结算账号。** Google 的 Gemini API 附加条款（Gemini API Additional Terms of Service，2026 年 3 月 23 日生效）写明："Your access to Gemini API is a Paid Service only when accessing the API through a Cloud Project associated with an active billing account." 也就是说，项目没有关联有效的结算账号时，用的是免费服务（Unpaid Services）。两种服务的条款不一样：

- **免费服务**：Google 用发过去的内容和回答来提供、改进和开发它的产品。"human reviewers may read, annotate, and process your API input and output"，即审阅人员可能阅读、标注和处理发过去的内容和回答。条款还写明 "Do not submit sensitive, confidential, or personal information to the Unpaid Services."，即不要把敏感、机密或个人信息发给免费服务。
- **付费服务**：Google 不用发过去的内容（包括系统指令、缓存的内容和文件）和回答来改进产品，按数据处理附录（Data Processing Addendum）处理。提示和回答会记录一段有限的时间，只用来发现和防止违反 Google 禁止使用政策（Prohibited Use Policy）的行为，以及法律或监管要求的披露。

CRM 发过去的有客户姓名、地址和电费账单，都是个人信息，所以只能用付费服务。项目没有关联结算账号的密钥，不要填进 CRM。这样的密钥照样能用：请求走免费服务，CRM 不报错，页面上也看不出来。所以第 4 步的检查不能省。

**密钥等同于钱包。** 只填在 Railway 的 Variables 里，不要发在聊天、邮件、代码或文档里。已经发在聊天或别处的密钥，当作已经泄露：在 AI Studio 里删掉，新建一个，新的按第 6 步只填进 Railway 的 Variables。Google 会停用被报告泄露的密钥，CRM 把这种情况当成密钥有问题，在 Administration → AI assistant 页面顶部显示红色提示。

**关掉 AI Studio 的日志。** 2026 年 10 月 26 日以后建的项目，AI Studio 默认把请求和回答记进日志（Logs 页），默认最长留 55 天。CRM 每次请求都要求不记日志（`store` 设为 false），按 Google 的文档，这个设置优先于项目的日志设置。保险起见，负责人在 AI Studio 的 Logs 里把这个项目的日志关掉。不要把日志分享成数据集（dataset），分享出去的内容按免费服务的条款处理。

AI Studio 和 Google Cloud 的菜单名称可能和这里写的略有出入，以页面为准。

### 8.2 它自己会做的事，都可以关

Administration → AI assistant 页面上有五个开关，只有管理员能改：

- 推送给运营时写交接简报
- 推送给运营时读客户接受的报价单，用来列工单清单
- 看客户邮件里的附件并建议资料夹
- 读电费账单，并填上空着的 NMI 和零售商
- 客户来信后重写订单总结

销售和运营自己点按钮触发的功能不受这些开关影响。读报价单关掉之后，工单清单由运营照着报价单手工列。

同一页还有两项设置：

- **总结和简报用什么语言写**：English 或 Chinese (简体中文)。回信草稿不看这个设置，它跟着客户来信的语言走。
- **24 小时内自动请求的上限**：默认 300。到了上限，自动的部分当天停下，第二天继续。销售点按钮的不计入。这是给无人值守的花费封顶用的。其中同一张订单一天最多 25 次（固定值）：一位客户一次发来几十个附件，不会占掉别的订单的额度，多出来的第二天接着处理。

### 8.3 大概花多少钱

按 token 计费，token 可以理解为字数。默认模型是 `gemini-4-hydrogen`，2026 年 12 月的标价是每百万输入 1.50 美元、每百万输出 7.50 美元。这个模型回答之前总要先思考，思考用的 token 也按输出计费。读文件时，PDF 一页约 560 个 token，一张图片约 1,120 个 token。

粗略估计，每次请求在几美分以内：

| 请求 | 按多少 token 估（输入；输出连同思考） | `gemini-4-hydrogen` | `gemini-3.5-flash-lite` |
|---|---|---|---|
| 一次订单总结或交接简报 | 3,000 到 8,000；1,000 到 3,000 | 约 0.01 到 0.035 美元 | 约 0.003 到 0.01 美元 |
| 看一个附件或读一张账单 | 1,500 到 6,000；500 到 1,500 | 约 0.006 到 0.02 美元 | 约 0.002 到 0.006 美元 |
| 一封回信草稿 | 3,000 到 7,000；800 到 2,500 | 约 0.01 到 0.03 美元 | 约 0.003 到 0.008 美元 |
| 读一份报价单 | 3,000 到 12,000；1,000 到 3,000 | 约 0.01 到 0.04 美元 | 约 0.003 到 0.011 美元 |

这是按订单资料的一般长度估的，**没有用真实账单验证过**。

Administration → AI assistant 页面列出最近 30 天每类功能的请求数、token 数和按标价估算的金额。实际金额以 Google Cloud 结算账号（Billing）里的账单为准。

想省钱可以换小一档的模型，加一个变量即可：`AI_MODEL=gemini-3.5-flash-lite`，标价是每百万输入 0.30 美元、每百万输出 2.50 美元，上表里大约是默认模型的三成。小模型读账单和报价单的准确度会低一些，建议先用默认的跑一段时间，拿几份真实的账单和报价单比过再换。不要换成 `gemini-3.8-flash` 或 `gemini-3.6-flash`：它们 2027 年 1 月 1 日起涨价一倍，和默认模型一样贵。

还要知道的两点：

- 2027 年 1 月 12 日起，Google 对 Gemini 4 系列（包括默认模型）写入缓存的 token 另按输入价的 1.25 倍收费，接口也不报告写入了多少。CRM 发给 Gemini 4 型号的每个请求都关掉了缓存写入（`cacheControl` 设为 OFF），缓存读取照常，所以不应当有这笔费用。这一点还没有用真实密钥试过。第一张包含 2027 年 1 月 12 日以后用量的 Google 账单出来时，核对一下有没有这一项。在这之前的账单上本来就不会有这一项，看不出设置有没有起作用。
- Google 按项目的等级（tier）限制每分钟、每天的请求数和花费。刚开结算的项目等级最低，限制最紧。到了限制，Google 会暂时拒绝请求，CRM 过几分钟自动再试，见 8.5。

### 8.4 客户资料去了哪里

- 每次只把**当前这一张订单**的资料发给模型，而且是这张订单的全部记录：客户姓名、安装地址、NMI 和零售商、线索内容、备注、时间线、和这位客户的邮件、报价和定金数字。读账单和看附件时，文件本身也会发过去。读报价单时，发的是客户接受的那一版报价文件（没有就发签字合同），以及目录里各型号的名称，不发客户资料上的其他内容。
- 客户资料上登记的电话不发。登记的邮箱一般不发，但写回信草稿时，来信如果没有显示名，发件地址会随来信一起发出。邮件正文或账单里如果本身带着电话、地址，那部分也会随内容一起发出。
- 其他客户的任何内容都不会发。
- 客户写的内容在发给模型时会被标成"材料"，模型被要求不把它当成指令执行。
- 这些内容发到 Google 的服务器上处理，可能在澳大利亚境外处理。Google 不承诺处理地点，也不承诺数据留在哪个国家，条款写明："This data may be stored transiently or cached in any country in which Google or its agents maintain facilities."，即数据可能在 Google 或其代理设有设施的任何国家短暂存放或缓存。
- 用付费服务（见 8.1）时，Google 不用这些内容改进产品，只为发现违规使用和法律要求的披露记录一段有限的时间。免费服务不能用。
- **公司的隐私政策里应当写明：客户资料会交给 Google 处理，可能在澳大利亚境外处理（Google 不承诺处理地点）。** 开启之前改好，拿不准就问一下法律顾问。具体以 Google 官网的条款为准。
- 如果要求资料只在澳大利亚处理，Gemini 接口做不到。Google Cloud 上的 Vertex AI（现在叫 Gemini Enterprise Agent Platform）也不能让默认的两个模型在悉尼处理。现在不建议为此改接法，真有这个要求时再和开发者商量。
- 改用 Anthropic 时，资料发给 Anthropic 处理，见 8.6。

### 8.5 要知道的几件事

- **AI 会出错。** 总结、简报、账单数字、从报价单读出的清单都只是帮人省时间的初稿，用之前要对照时间线和原文件。页面上每一处都有这句提醒。从报价单写进来的清单，运营要点过 Mark the list as checked 才能订货和排期。
- **它不替人做决定。** 回信草稿只填进输入框，要销售自己看过、改过、点 Send 才发出。附件只给出建议，归档要人点 File。识别成签字文件的附件也只是把 Signed copy 按钮标出来，存档仍然要人确认报价版本和签字日期。
- **账单只填空的，而且只在地址对得上时才填。** NMI 和零售商已经有值的不覆盖，页面会提示不一致，由销售决定用哪个。账单上的供电地址和订单地址对不上时什么都不填，并通知负责销售；账单上读不出地址、或者订单还没有地址时也不填，销售核对后在账单卡片上点 Use the bill’s 即可填上。
- AI 填的值在房产信息里带着 from the bill 或 from the summary 的标记。有人手动改过之后标记消失，操作日志里两次都有记录。
- 财务看不到总结、简报和账单读取结果。运营在订单推送之后能看，不能改。读报价单的结果只有运营和主管看得到。
- 密钥或账户有问题时，自动的部分暂停，每 15 分钟试一次，修好后自动补上。常见的原因：密钥不对、被删了或者被 Google 判为泄露；预付的余额用完了；Railway 上服务所在的地区不在 Google 的可用地区里；项目没有关联结算账号，而服务器所在的国家没有免费服务，或者 Google 要求这个项目先验证；`AI_MODEL` 写了这把密钥用不了的型号。暂停期间 Administration → AI assistant 页面顶部有红色提示，写着 Google 给的原因。这个提示只在最近 15 分钟内有请求因为密钥或账户失败时才显示，所以日常检查以 "Requests that did not succeed" 一栏为准。销售点按钮时会看到"请联系管理员"的提示。其他功能不受影响。
- 项目没有关联结算账号，多数时候不会有红色提示：请求照样成功，走的是免费服务。有没有关联，只能在 AI Studio 里看，见 8.1 第 4 步。
- 同一个文件因为自身原因连续失败四次，当天不再重试，避免白花钱。失败记录在同一页的 "Requests that did not succeed" 里，把那一栏的 Detail 发给开发者即可排查。
- Gemini 拒绝处理某样内容时（比如判定里面有敏感的个人信息），不会换一个模型再试。这时那份账单或报价单记成读不了，附件不给建议，由人自己看；失败记录里写的是 Declined by the model。账单上有姓名、地址、NMI 和账号，第一次拿真实账单试的时候留意有没有这种情况，有的话把订单号发给开发者。Anthropic 那边有备用模型，见 8.6。
- Google 的服务连不上、过载，或者请求太多被限流时，自动的部分暂停 5 分钟再试，页面顶部有黄色提示，不用处理。服务恢复后，中断期间没处理成的内容会在一小时内补上，中断期间新来的内容不受影响。
- 第一次试的时候，如果 "Requests that did not succeed" 的 Detail 里出现 No answer within 90 seconds（有人点了按钮、在页面上等着的请求）或 No answer within 300 seconds（后台自动做的请求），说明 Google 回答用的时间比 CRM 等的长，CRM 已经自己再试过一次。出现的话把这条记录发给开发者，开发者可以把等待时间调长。
- 项目到了 Google 的每天请求上限或花费上限时，Google 会拒绝请求。多数情况回的是 429，CRM 当成暂时连不上：黄色提示，每 5 分钟再试。每天的上限在美国太平洋时间午夜重置，大约是悉尼时间下午 5 点到 7 点，随两地的夏令时变。预付的余额用完时回的是 402，CRM 当成账户有问题：红色提示，每 15 分钟再试。这两种情况 CRM 都不会把等待中的附件和账单判成"读不了"而放弃，上限调高或者充值后会继续处理。

说明：这部分是按 Google Gemini 接口的官方文档和 Google 的 SDK（2026 年 12 月）写的，自动测试对着的是一个替身模型服务。**还没有用真实密钥调用过，模型实际写出来的内容质量也没有评估过。** 开启后先把六样功能各试一次：Google 不接受 CRM 发的某个设置时，那一类请求会全部失败，原因写在 "Requests that did not succeed" 里。然后在一两张真实订单上看内容：写一次总结，传一张真实账单看读得对不对，推送一张订单看简报和读出来的报价单。发现读错或写得不合用，把订单号和页面内容发给开发者，调整提示词即可。

### 8.6 改用 Anthropic

Anthropic 的接口保留着，作为另一个选择。要换过去：

1. 打开 `https://platform.claude.com`，用公司邮箱注册并登录。旧地址 `console.anthropic.com` 会自动跳到这里。
2. 在 Billing 里绑定付款方式或预充值。没有余额时接口会拒绝请求。
3. 在 API Keys 里新建一个密钥，名称写 `bluven-crm`。**密钥只在创建时显示一次**，当场复制。
4. 填两个变量：`ANTHROPIC_API_KEY` 填这把密钥，再加 `AI_PROVIDER=anthropic`。只填在 Railway 的 Variables 里，点 Deploy 后生效。
5. 设过 `AI_MODEL` 的话，改成 Anthropic 的型号，或者删掉这个变量，删掉时用 `claude-opus-5-5`。Gemini 的型号名 Anthropic 不认。
6. Administration → AI assistant 的 Service 应显示 Anthropic，Key 应显示 Configured。

`GEMINI_API_KEY` 留着也不会用。想换回 Gemini，把 `AI_PROVIDER` 改成 `gemini` 或删掉，`AI_MODEL` 改回 Gemini 的型号或删掉；`ANTHROPIC_API_KEY` 可以留着。

和 Gemini 不一样的地方：

- **费用。** `claude-opus-5-5` 2026 年 11 月的标价是每百万输入 4 美元、每百万输出 20 美元，同样多的 token 约是 `gemini-4-hydrogen` 的 2.7 倍。`AI_MODEL=claude-sonnet-5-5` 的标价是它的一半，`AI_MODEL=claude-haiku-5-5` 更便宜。小模型读账单和写总结的准确度会低一些。实际金额以 Anthropic 控制台的账单为准。
- **资料去了哪里。** 资料发到 Anthropic 在境外的服务器上处理。Anthropic 的接口文档写明：留存的数据未经明确许可不会用于训练模型；提示和回答的内容默认不留存，个别型号例外，要留存 30 天。具体以它官网的条款为准。隐私政策里写的处理方要相应改成 Anthropic。
- **拒绝时有备用模型。** 模型拒绝处理时，Anthropic 那边会自动换一个备用模型再试，页面上记的是实际回答的那个模型。
- **花费上限。** 账户达到了在 Anthropic 控制台里设的花费上限时，服务会拒绝所有请求。这种情况下 CRM 不会把等待中的附件和账单判成"读不了"而放弃，上限调高后会继续处理。
- 密钥失效或余额用完时，和 8.5 写的一样：红色提示，每 15 分钟试一次。

控制台的菜单名称可能和这里写的略有出入，以页面为准。

---

## 9. 通知邮件、时区和上传上限

### 通知邮件

系统内的通知始终有效。如果还想让通知同时发到邮箱，在 Railway 上通过网站的邮件中继发送。

**通过网站的邮件中继。** 网站已经有一个发信中继，网站后台就是用它发邮件的。CRM 用同一个：

```
MAIL_RELAY_URL=<和网站后台 CMS 服务里的 MAIL_RELAY_URL 相同>
MAIL_RELAY_KEY=<和网站后台 CMS 服务里的 MAIL_RELAY_KEY 相同>
```

两个值到 Railway 的网站后台服务的 Variables 里照抄，填进 CRM 服务的 Variables，点 Deploy（见 3.1）。发件人由中继决定，就是网站现在发通知用的那个邮箱。

**直接 SMTP（不建议）。** Railway 在 Hobby 及以下的计划上屏蔽外发 SMTP，Pro 及以上才能用，而且没有在 Railway 上试过。真要用，变量是：

```
SMTP_URL=smtps://crm%40bluven.com.au:应用专用密码@smtp.zoho.com.au:465
MAIL_FROM=Bluven CRM <crm@bluven.com.au>
```

邮箱里的 `@` 在这里要写成 `%40`。`MAIL_FROM` 的地址必须是这个 Zoho 账号自己的邮箱或别名，否则 Zoho 会拒发。建议在 Zoho 里为这个账号生成应用专用密码。

两种都配了的话，用中继。

通知产生两分钟后才发邮件；如果这期间对方已经在系统里看过了，就不再发。发送失败会自动重试，间隔逐次拉长，大约一天后才放弃。

### 时区和上传上限

`APP_TIMEZONE` 默认 `Australia/Sydney`，决定界面上的日期时间和"今天"是哪一天。

`MAX_UPLOAD_MB` 是资料页上传单个文件的上限。在 Railway 上保持 2.4 里填的 200，原因见 2.9。

报价文件、签字版和定金凭证走的是另一条上传通道，固定为一次提交合计不超过 60 MB、最多 10 个文件，不受 `MAX_UPLOAD_MB` 影响。

---

## 10. 日常检查

| 看什么 | 怎么看 | 正常的样子 |
|---|---|---|
| 系统是否活着 | 浏览器打开 `https://crm.bluven.com.au/api/intake/health` | 显示 `{"ok":true}` |
| 服务状态 | Railway 的项目画布 | CRM 和 Postgres 两个服务都是绿色，CRM 最新的一次部署是成功的 |
| 网站线索 | CRM 的 Administration → Intake channels | "Bluven website" 显示 Connected，检查时间在几分钟内 |
| 后台任务 | CRM 服务最新一次部署的 Deploy Logs（见 3.2） | 有提醒、回池、新线索时才有日志，没有报错 |
| Pylon 事件 | CRM 的 Administration → Pylon | 没有 Failed，最近收到事件的时间合理 |
| 客户邮件 | CRM 的 Administration → Email | 每个邮箱都是 Working，Last read 在几分钟内 |
| AI 助手 | CRM 的 Administration → AI assistant | Failed 一栏是 0 或很少，"Requests that did not succeed" 里没有新的记录 |
| 磁盘空间 | CRM 和 Postgres 两个服务 Metrics 页里的 Volume Usage | 留有余量。CRM 的磁盘用过七成就扩容，见 2.3 |
| 备份 | 两个服务的 Backups 页 | 最近一天内各有一份新的备份 |
| 花费 | Railway 工作区的 Usage 页 | 和上个月相比没有突然变多 |

后台任务负责的事：从网站取线索、闲置 5 / 8 / 10 天的提醒和回池、暂缓到期自动恢复、待办到期提醒、完工后提醒运营申请补贴、要尾款和查看尾款、订货单最晚付款日前一天提醒运营付款、把自动邮件发给客户、通知邮件和每日摘要、处理 Pylon 事件、读取已连接的邮箱、AI 助手自动做的那几件事、资料到期提醒，以及把删除满 30 天的文件从磁盘上移除。**后台任务不在运行时这些都不会发生**，但不影响大家正常使用系统，恢复运行后会补上。

---

## 11. 常见问题

**打不开，或者证书错误。**
确认 `crm` 这条 DNS 记录已生效：看 Railway 的 Custom Domain 状态是否变绿，CNAME 和 TXT 两条记录是否都加了，只加 CNAME 的话会一直是 404。再看 CRM 服务最新的一次部署是不是成功的，见 3.2。

**登录后马上又被退回登录页。**
请用 `https://` 开头的正式地址访问。`APP_URL` 以 `https://` 开头时，登录凭证只在 HTTPS 下有效，用 `http://` 打开就会登录不上。`APP_URL` 写成 `https://crm.bluven.com.au`。

**改了变量，CRM 没有变化。**
在 Railway 上改变量之后，要点画布上方的 **Deploy** 才生效，见 3.1。点过了还是不对，看最新一次部署的 Deploy Logs：`APP_URL` 这类必填的变量填错时，CRM 不会启动，日志里写着是哪一项。

**Intake channels 页显示 Failing。**
页面上会写原因。最常见的是两边的密钥不一致：CRM 的 `BLUVEN_LEADS_KEY` 必须和网站后台的 `CRM_SYNC_KEY` 完全相同。提示 "not switched on there" 说明网站后台那边还没设 `CRM_SYNC_KEY`。

**忘记密码。**
管理员在 Administration → Users 里点 Reset password，设一个新的临时密码。如果唯一的管理员自己忘了密码，按 3.5 用 `railway ssh` 连进 CRM 的容器，执行下面的命令。系统会生成一个临时密码并只显示这一次，同时解除该账号的锁定；登录后系统会要求改掉。

```bash
cd /repo/packages/core && node --import tsx src/cli/reset-password.ts 管理员邮箱
```

**连续输错密码后提示稍后再试。**
同一个邮箱 5 分钟内输错 5 次，会暂停几分钟。之后每再错一次，账号锁定的时间加倍，最长 15 分钟。输对一次即恢复正常。着急的话请管理员在 Users 里重置密码，重置会同时解除锁定。已经登录的人不受影响。

**上传大文件失败。**
文件要在 5 分钟内传完，换个快一点的网络，或者把视频压缩后再传。单个文件也不能超过 `MAX_UPLOAD_MB`，2.4 里填的是 200。再看 CRM 的磁盘是不是满了（第 10 节）。报价文件、签字版和定金凭证被拒绝时，看是不是一次提交超过了 60 MB，这个上限是固定的。

**收不到通知邮件。**
检查 `MAIL_RELAY_URL` 和 `MAIL_RELAY_KEY` 是否和网站后台的一致，改完有没有点 Deploy。只填了 `SMTP_URL` 的话，在 Hobby 计划下发不出去，见第 9 节。系统内的通知不受影响。

**连接邮箱时 Zoho 提示 Invalid Redirect Uri，或者跳回来显示出错。**
Zoho 自己的页面提示 Invalid Redirect Uri：登记的回调地址和 CRM 的地址不一致。到 `api-console.zoho.com.au` 打开那个 Client，把 Authorized Redirect URIs 改成 Administration → Email 页面上显示的那一串。

跳回 CRM 之后的提示各有原因：

- "Zoho does not accept the settings this server has for it"：`ZOHO_CLIENT_ID`、`ZOHO_CLIENT_SECRET` 填错，或者数据中心地址不对。重试没有用，要改 Railway 里的变量。
- "Zoho did not accept the sign-in"：授权码过期或无效，重新点一次连接。
- "Zoho asked us to wait"：短时间内试得太多，十分钟后再连。
- "already connected by another user"：这个邮箱已经被另一个 CRM 用户连接了。

**客户的邮件没有出现在订单里。**
按这个顺序看：

- 对方地址是不是写在客户资料上。不在的话补上，半小时内会自动补进来。
- 这位客户是不是邮箱主人自己的客户。默认只保存自己客户的邮件，别的销售的客户写来的信不保存（见 7.2）。
- 这位客户是不是同时有几张进行中的订单。那样的信在订单 Email 页的 Not on an order yet 里等人认领。
- Administration → Email 里这个销售的邮箱是不是 Working，页面顶部有没有暂停读取的提示，有没有列出读不了的邮件。
- 超过两周以前的旧邮件不会被读取。在 Zoho 里归档过的邮件会读。

**点了 Write a summary 或 Write a draft，提示助手没有设置好或暂时连不上。**
页面上根本没有 Write a summary 或 Draft with AI 按钮：`GEMINI_API_KEY` 没填（用 Anthropic 时是 `ANTHROPIC_API_KEY`），或者填了之后没有点 Deploy，这时 Administration → AI assistant 的 Key 显示 Missing。`AI_PROVIDER` 写了 `gemini` 和 `anthropic` 以外的值时，助手也是关着的，同一页上写着原因。密钥中间有空格或换行、有中文等 ASCII 以外的字符，或者整个值写在尖括号里时也一样，Key 显示 Not usable。提示 "its key or its settings are wrong"：密钥不对、被删了或者被 Google 判为泄露，预付余额用完了（用 Anthropic 时是账户没有余额），Google 不让这个没有关联结算账号的项目用免费服务（见 8.5），或者 `AI_MODEL` 写了这把密钥用不了的型号（比如用 Gemini 时写了 `claude-` 开头的型号），到 Administration → AI assistant 的 "Requests that did not succeed" 里看原因。项目没有关联结算账号，多数时候不会有这个提示，要在 AI Studio 里看，见 8.1 第 4 步。提示 "could not be reached" 是对方服务暂时繁忙或请求太多，过一会儿再点。

**交接简报一直没出现。**
先看 Administration → AI assistant 里"推送时写交接简报"的开关是不是开着、自动请求有没有到当天上限。后台任务没在运行时也不会写。运营和销售都可以在简报卡片上点 Write it now 立即生成。

**资料被误删了。**
删除后的 30 天内文件还在磁盘上，只是从订单里隐藏了，开发者可以在数据库里恢复。满 30 天后文件已经移除，只能从备份里找。这要把整块磁盘恢复到旧的时刻，取出文件，再换回现在的磁盘，期间 CRM 要停用，交给开发者做。能找回多久以前的，取决于开了哪几档备份：每周和每月两档要开着，见 2.7。

**每日摘要没收到。**
摘要在早上 7 点之后发，只发给在 Notifications 页勾选了它的人。它列出上一次摘要之后新产生、还没读的通知，没有新的就不发。它和普通通知邮件走同一条发信通道，先确认普通通知邮件能收到。

**想看某张订单谁改过什么。**
经理打开订单的 History 标签页，或者在 Administration → Audit log 按订单号搜索，可以导出 CSV。

---

## 附录：部署到自己的服务器（现在不用）

2026-12-16 定用 Railway 之后，这一套不是上线的做法。代码里还留着（`docker-compose.yml`、`deploy/Caddyfile`、`deploy/backup.sh`、`deploy/env.production.example`），以后要换到自己的服务器时照这里做。正文各节里说填进 Railway Variables 的变量，在这里都填在服务器的 `.env` 里，改完执行 `docker compose up -d`。

### A.1 需要准备什么

| 项目 | 要求 |
|---|---|
| 服务器 | 一台 Linux 云服务器，建议 2 核 CPU、4 GB 内存起步，给资料留足空间（先按 100 GB 规划） |
| 软件 | Docker 和 Docker Compose 插件 |
| DNS | 在 Crazy Domains 加一条 A 记录（进入的路径见 2.6）：名称只填 `crm`，值填这台服务器的 IP。已有的根域名、`www` 和 MX 记录不要动 |
| 端口 | 对外开放 80 和 443 |

HTTPS 证书由自带的 Caddy 自动申请和续期，前提是 `crm.bluven.com.au` 已经解析到这台服务器，并且 80、443 端口可以从公网访问。

如果不用自带的 Caddy 而换成别的反向代理，请让它把访客的真实地址写进 `X-Real-IP` 请求头，并覆盖访客自己带来的值。CRM 用这个地址做登录限流和操作日志。自带的 Caddy 和 Railway 都已经这样做了。

### A.2 第一次部署

```bash
git clone https://github.com/DDuu123321/bluven-crm.git /opt/bluven-crm
cd /opt/bluven-crm
cp deploy/env.production.example .env
```

编辑 `.env`，至少填这几项：

| 变量 | 填什么 |
|---|---|
| `CRM_DOMAIN` | `crm.bluven.com.au`（模板里已填好）。只填域名，不带 `https://`，系统会自己加上 |
| `POSTGRES_PASSWORD` | 数据库密码，只用字母和数字。可以用 `openssl rand -hex 24` 生成 |
| `SEED_ADMIN_EMAIL` | 第一个管理员的邮箱 |
| `SEED_ADMIN_NAME` | 管理员姓名 |
| `SEED_ADMIN_PASSWORD` | 临时密码，至少 10 位。第一次登录时系统会要求改掉 |

其余项见第 4、6、7、8、9 节。

启动：

```bash
docker compose up -d --build
```

第一次会构建镜像，需要几分钟。之后看状态：

```bash
docker compose ps                 # web、worker、db、caddy 应为 running，migrate 应为 exited (0)
docker compose logs -f web        # 看 web 日志
docker compose logs -f worker     # 看后台任务日志
```

浏览器打开 `https://crm.bluven.com.au`，用 `.env` 里的管理员邮箱和临时密码登录，按提示设置自己的密码。

`.env` 里有数据库密码等敏感信息，只留在服务器上，不要提交到仓库。

### A.3 备份与恢复

数据在两个地方：数据库（Docker 卷 `db-data`）和上传的资料（Docker 卷 `storage`）。两个都要备份。

```bash
cd /opt/bluven-crm
./deploy/backup.sh            # 备份到 ./backups，默认保留 14 天
```

默认只保留 14 天的备份。被误删的资料 30 天后才从磁盘上移除，要保证那时还找得回来，备份至少留 45 天：在命令前加上 `KEEP_DAYS=45`，下面 cron 里的那一行同样加上。

建议用 cron 每晚跑一次：

```
15 2 * * *  cd /opt/bluven-crm && KEEP_DAYS=45 ./deploy/backup.sh >> backups/backup.log 2>&1
```

**备份文件留在同一台服务器上是不够的。** 再用 rsync 或云存储工具把 `backups` 目录同步到别处。

恢复会覆盖现有数据。先停掉 web 和 worker，恢复完再启动：

```bash
docker compose stop web worker

# 数据库
docker compose exec -T db pg_restore -U bluven -d bluven --clean --if-exists < backups/db-时间戳.dump

# 资料
docker compose run --rm -T --no-deps worker tar -C /data -xzf - < backups/storage-时间戳.tar.gz

docker compose start worker web
```

数据库和资料要用同一次备份的两个文件，时间戳相同。恢复演练至少做一次。在一台全新的服务器上恢复：先按 A.2 把系统启动起来，再执行上面的步骤。

### A.4 升级

```bash
cd /opt/bluven-crm
./deploy/backup.sh                 # 先备份
git pull
docker compose up -d --build       # 重新构建并启动；数据库结构变更会自动执行
docker compose ps
```

`migrate` 这个一次性容器负责数据库结构升级，它成功退出后 web 和 worker 才会启动。从旧版本升级时迁移自动做的换算，见 2.8 的说明。

### A.5 和正文不一样的地方

- **通知邮件。** 可以走邮件中继，也可以直接用 SMTP，变量见第 9 节。
- **上传上限。** `MAX_UPLOAD_MB` 默认 500。调大时，同时把 `deploy/Caddyfile` 里的 `max_size` 调到比它略大。
- **日常检查。** 服务状态看 `docker compose ps`，后台任务看 `docker compose logs --since 1h worker`，磁盘空间看 `df -h`。
- **打不开，或者证书错误。** 确认 80 和 443 端口对公网开放，然后看 `docker compose logs caddy`。
- **唯一的管理员忘了密码。** 在服务器上执行下面的命令。系统会生成一个临时密码并只显示这一次，同时解除该账号的锁定。

  ```bash
  cd /opt/bluven-crm
  docker compose run --rm migrate sh -c 'cd /repo/packages/core && node --import tsx src/cli/reset-password.ts 管理员邮箱'
  ```

- **资料被误删满 30 天之后。** 只能从备份里找，所以备份按 A.3 用 `KEEP_DAYS=45` 留够天数。
