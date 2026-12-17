# 公司热线接入 CRM 的调研

日期：2026-12-17。当天业务方提了五条要求，第 2 节按这五条核对。

状态：调研。还没有决定做不做，没有开发。

业务方提出把公司热线接进 CRM。热线会分几条线，例如了解和购买产品按 1、售后按 2、技术支持按 3。这一页记下怎么做、各家电话服务商适不适合、CRM 里要做哪些事、动工前要先确认什么。

价格和功能取自各家 2026-12-17 的公开页面，地址在第 8 节。没有在任何一家的账号上试过。标"推断"的是按文档推出来的，要在试用账号上验证。

---

## 1. 结论

1. **能做，分成两层。** 按键菜单、分线、响铃、留言由电话服务商做，在它的后台配置，不用开发。CRM 做的是接收通话记录：谁打来的、进了哪条线、谁接的、有没有接到，再对到客户和订单上。
2. **不建议自己搭电话系统。** 用 Twilio 这类按分钟计费的平台，每一步都能控制，但菜单、响铃、留言、接听端都要自己写，CRM 停了热线也跟着停。
3. **1300 号码只能用来接听。** 行业规范 C661:2022 第 4.2.4 条规定，运营商不得接通主叫号码显示为 13、1300、1800 号码的通话，没有例外，哪一家都一样。呼出要另用一个本地号码或手机号码显示，客户回拨这个号码时也接进同一个菜单。见第 2.1 节。
4. **按五条要求比下来，进决选的是 Aircall 的 Professional 和 RingCentral 的 Premium。** Aircall 国内呼出不限量，接口最适合自己开发的 CRM，价格高一些，最少买 3 个用户。RingCentral 便宜一些，套餐里含 1300 的呼入分钟；呼出每人每月 1,500 分钟，不限量要加购；它的接口不提供客户按了哪个键，要用"每个键进一个队列，CRM 认队列"的办法分线。见第 2.3 节。
5. **菲律宾的同事能不能用，几家的页面都没有明说。** App 走网络，技术上不受地点限制，签约前要一个书面答复，试用时让菲律宾的同事实际接打。见第 2.2 节。
6. **要在澳大利亚的页面上买。** RingCentral 澳大利亚的套餐是 Essentials、Standard、Premium、Ultimate，和美国页面上的 Core、Advanced、Ultra 不是一套。
7. **CRM 里的开发量和 Pylon 的对接是一个量级，另加几个页面。** 分步见第 6.5 节。

## 2. 业务方的五条要求

2026-12-17 提出：

1. 公司的号码是 1300 号码，套餐对呼出的限制要尽量少。
2. 能分线，售前、售后、技术支持进不同的线。
3. 接口要支持自己的 CRM，支持得越多越好。
4. 最好自带 App，大家都能登录，都能接到电话。
5. 最好支持跨地区，例如菲律宾的同事也能接听，也能拨打澳大利亚的电话。

逐条核对：

| | RingCentral | Aircall | Dialpad | Zoom Phone |
|---|---|---|---|---|
| 1300 号码 | 有 1300 和 1800 号码；转入 10 到 16 周 | 1300 可以转入，最长 6 周；能不能新开没有写 | 页面说 1300 号码可以向它买；转入的说明没有点名 1300 | 页面只写免费电话号码，没有写 1300 |
| 1300 的呼入费 | 套餐含 1300 和 1800 的呼入分钟：Standard 1,000，Premium 2,500，Ultimate 10,000；另写每分钟 3.7 澳分 | 按分钟另收，不含在套餐里，价格要问 | 每分钟 A$0.04；号码每月 A$20，按年付 | 没有查到 |
| 呼出 | 每个用户每月含 Essentials 250、Standard 1,000、Premium 1,500、Ultimate 2,000 分钟；国内呼出不限量可加购，每个用户每月 $10 起 | Essentials 每个用户每月 1,000 分钟；Professional 国内座机和手机不限 | Connect 写 unlimited calls，没有写范围 | 澳新地区套餐含国内通话；价格没有公开 |
| 分线 | Standard 以上有多级菜单，每个键进一个队列 | 两个套餐都有菜单，每个键进一个团队；Essentials 最多 3 个团队，Professional 不限 | 有多级菜单和部门；哪个套餐带没有写 | 有菜单和队列 |
| App | 手机、电脑、浏览器，四个套餐都带 | Windows、macOS、网页、iOS、Android，各套餐都带 | PC、Mac、iPhone、Android | Windows、macOS、Linux、iOS、Android |
| 接口 | Premium 以上。通话事件、通话记录、队列、留言、点击拨号、可嵌入的拨号窗。没有按键；实时事件要申请权限；通话记录每分钟 10 次 | 两个套餐都带。通话事件含菜单选项、通话记录、点击拨号、来电时在 App 里显示 CRM 的资料。每分钟 120 次 | 通话事件带部门、通话记录、点击拨号。没有按键。每分钟 1,200 次。Connect 套餐带不带接口没有写 | 有接口、事件通知和可嵌入的电话窗；文档页打不开，细节没有核实 |
| 菲律宾的同事 | 没有明说。页面写有网络的地方都能接打 | 没有明说。帮助文章提到在号码所属国家之外使用时，可以按实际位置调整线路 | 没有明说 | 没有明说 |
| 每个用户每月，按年付 | Premium A$53.99，不含 GST | Essentials A$45，Professional A$75；最少 3 个用户；含不含 GST 没有写 | Connect 标 15 和 25，币种没有核实 | 澳大利亚的价格没有公开 |

### 2.1 1300 号码不能用来呼出

- **规定的原文。** 行业规范 C661:2022 Reducing Scam Calls and Scam SMs 第 4.2.4 条，在"国内发起的通话"一节下：

  > C/CSPs must not send calls to B-Parties on their own Telecommunications Network or XPOI to the Transit C/CSPs or Terminating C/CSPs where 13/1300/1800/1900 Australian Numbers are being used as A-Party CLI.

  意思是：主叫号码显示为 13、1300、1800、1900 号码的通话，运营商不得接通，自己网内的和转给别家的都一样。条款没有写例外，号码的持有人也不行。规范附录的报表里有一栏，专门统计按这一条拦截了多少通话。
- **所以没有哪家服务商能让 1300 号码显示为呼出号码。** 这样的通话到不了对方手机上。查到的澳大利亚服务商的说明都是同样的说法，没有一家提供例外的办法。通信管理局（ACMA）的两个页面也这样写，这两页没能直接打开，取自搜索结果里的摘要。
- **RingCentral 澳大利亚的博客说可以用免费电话号码作为呼出显示。** 这和第 4.2.4 条不符，以规范为准。
- **做法。** 在新电话系统里要一个本地号码，让它同时做三件事：
  1. 作为 1300 号码的接听号码，客户打 1300 进到这里。
  2. 作为所有人呼出时显示的号码，包括菲律宾的同事。
  3. 客户回拨这个号码，进同一个按键菜单。
- **让客户认得这个号码。** 网站、邮件签名、报价单上把它和 1300 号码并列写出；约好回电时在短信或邮件里写明会用哪个号码打过去；留言时报 1300 号码。所有人都经 App 呼出，不用个人手机，客户看到的始终是同一个号码。
- **也可以用手机号码（04 开头）作为呼出显示。** 几家服务商都有。本地号码还是手机号码更容易被接听，没有查到可靠的数据。
- **1300 号码不一定要转入。** 1300 号码本身不接电话，是转到一个接听号码上的。可以把它留在现在的服务商那里，只把接听号码改成新电话系统的本地号码，不用等转入。这是按 1300 号码通常的做法写的，要问现在的 1300 服务商能不能改、来电号码会不会原样传过来。

### 2.2 菲律宾的同事

- App 走网络，登录同一个账号就能接热线的来电。
- 通过 App 拨打澳大利亚的号码，是从澳大利亚的号码呼出的，按国内通话算。这是推断。
- 几家的页面都没有书面写明境外的用户可以这样用，签约前要问。
- 通话质量取决于菲律宾当地的网络。试用时让菲律宾的同事实际接打几通。
- RingCentral 的 Global RingEX 不含菲律宾。那是在当地开本地号码用的，这里用不着。
- 境外的同事会看到客户资料，公司的隐私政策要写明，由负责人定。

### 2.3 判断

- **五条都要、呼出量大：Aircall 的 Professional。** 国内座机和手机呼出不限，团队数不限，接口两个套餐都带，有"客户选了菜单哪一项"的事件。短处是价格高，最少 3 个用户，1300 的呼入按分钟另收而价格没有公开。
- **预算优先：RingCentral 的 Premium。** 含 2,500 分钟的 1300 呼入，每人每月 1,500 分钟呼出，不限量可以加购。短处是号码转入慢，接口不提供按键，实时事件的权限要申请。
- **Dialpad** 的接口不错，但套餐带不带接口和菜单、澳大利亚的价格、1300 的转入，公开资料都不全。想多一个报价可以问。
- **Zoom Phone** 的公开资料不足以判断。除非公司已经在用 Zoom，不建议。
- 举例，5 个用户按年付的月费：Aircall Professional A$375；RingCentral Premium 约 A$270，加购不限量呼出后约 A$320；Aircall Essentials A$225，每人 1,000 分钟、最多 3 个团队。

## 3. 整体怎么做

### 3.1 电话一侧：服务商做，在后台配置

| 环节 | 做什么 |
|---|---|
| 热线号码 | 现在的 1300 号码。转入新服务商，或者留在原处、把接听号码改过来，见第 2.1 节 |
| 呼出显示的号码 | 一个本地号码或手机号码，也接进菜单 |
| 按键菜单（IVR） | 播放问候语，按 1 进售前线，按 2 进售后线，按 3 进技术支持线。上班时间和下班时间可以各设一套 |
| 队列 | 每条线一个队列，队列里放接这条线的人。响铃可以选一起响、轮流响、按顺序响 |
| 接听 | 每个人用手机 App、电脑 App 或话机接，不必在办公室 |
| 没人接 | 等多久转留言或转到别的线，在后台设 |
| 录音 | 录不录、录之前怎么告知来电者，在后台设 |

### 3.2 CRM 一侧：要开发

1. 电话服务商在通话开始、接听、结束时通知 CRM。CRM 另外每隔几分钟取一次通话记录，补上通知漏掉的，以及通话结束后才有的数据，例如时长和录音。
2. CRM 把来电号码对到客户上。客户的电话在 CRM 里已经统一成国际格式，认客户时电话优先于邮箱，这一套直接用。
3. 认出是哪条线，按这条线的规则处理，见第 6.3 节。
4. 通话记在客户和订单的时间线上。没接到的来电和留言，通知该回电的人。

两层是分开的。CRM 停机时电话照常接，记录等 CRM 恢复后补进来。

## 4. RingCentral

### 4.1 产品页面上写明的

澳大利亚的价格，每个用户每月，不含 GST：

| 套餐 | 按年付 | 按月付 | 按键菜单 | 录音 | 开发者平台（接口） | 每个用户的呼出分钟 | 1300 和 1800 的呼入分钟 |
|---|---|---|---|---|---|---|---|
| Essentials | A$22.99 | A$25.99 | 格子没有填 | 手动开启 | 格子没有填 | 250 | 100 |
| Standard | A$45.99 | A$55.99 | 多级 | 手动开启 | 格子没有填 | 1,000 | 1,000 |
| Premium | A$53.99 | A$63.99 | 多级 | 自动 | 包含 | 1,500 | 2,500 |
| Ultimate | A$74.99 | A$84.99 | 多级 | 自动 | 包含 | 2,000 | 10,000 |

- "格子没有填"指页面上这一格显示的是 Feature availability is not configured，没有写包含，也没有写不包含。Premium 的卖点列表里有 Developer platform and custom integrations，Standard 的列表里没有。
- 每个接电话的人要一个用户。
- 呼入不限分钟，1300 和 1800 的呼入除外。1300 和 1800 的呼入页面另写每分钟 3.7 澳分。套餐里的 1300 呼入分钟是按用户算还是按账号算，页面没有写。
- 呼出超出后，页面写的是 AUD .05c per minute，应是每分钟 5 澳分，要确认。国内呼出不限量可以加购，每个用户每月 $10 起。亚太地区不限量的加购不卖给 20 个用户以下的账号。
- 留言转文字四个套餐都有。手机和电脑的 App 四个套餐都有。
- 队列有三种响铃方式：轮流、一起响（最多 10 个分机）、按顺序。
- 另有加购项 Call Queues Booster，每月 $55。澳大利亚页面没有写内容；美国页面列的是排队位置播报、预计等待时间播报、排队回拨、实时报表。
- 试用最多 5 个用户、2 部话机，每个用户 50 分钟国内通话。
- 号码转入：号码在原服务商那里必须是在用的；澳大利亚本地号码和免费电话号码都写的是 10 到 16 周。

页面上没有写的：最少买几个用户、合同最短多久、队列和菜单本身要不要占用户、澳大利亚能不能发短信、录音前有没有自动提示、录音和通话记录保留多久、数据存在哪个国家、打到菲律宾的费率、境外的用户能不能用。开发者文档里举过一个例子，说录音到 90 天或 10 万条开始清理，这只是例子，没有当作规定核实。

### 4.2 接口文档上写明的

| 要做的事 | 接口 | 权限 |
|---|---|---|
| 服务器登录 | JWT。凭据绑在一个用户上，读全公司的通话记录要用管理员用户建 | |
| 实时通话事件 | 订阅 `/restapi/v1.0/account/{accountId}/telephony/sessions`，通话建立、接听、挂断各发一次 | CallControl |
| 通话记录 | `GET /restapi/v1.0/account/~/call-log`，详细视图带每一段（legs）：谁接的、结果、时长、录音地址 | ReadCallLog；取录音另要 ReadCallRecording |
| 队列列表和成员 | `GET /restapi/v1.0/account/~/call-queues`，返回队列的编号、分机号、名称 | ReadAccounts |
| 分机列表 | `GET /restapi/v1.0/account/~/extension`，带姓名、邮箱、类型 | |
| 留言 | 按分机订阅 `/restapi/v1.0/account/{accountId}/extension/{extensionId}/voicemail`，附件有录音和转写 | ReadMessages |
| 点击拨号 | RingOut：先呼叫员工的电话，接起后再呼叫客户 | |

- 实时事件里有主叫号码、被叫号码、分机编号、状态（Setup、Proceeding、Answered、Disconnected、VoiceMail 等）、原因（NoAnswer、Voicemail、AgentAnswered、CallerInputRedirect 等）和是否未接。**没有字段写客户按了哪个键，也没有字段写队列名称。**
- 文档提到一个限制：通话被转接或进了会议后，后面的事件可能不再发来。所以实时事件只能当作提醒，以通话记录为准。
- CallControl 权限在文档里标着 requires permission，要向 RingCentral 的开发者支持申请。
- 通话记录接口限每分钟 10 次。每分钟取一次够用。
- 接收通知的地址要在 3 秒内回应，并原样返回 Validation-Token。订阅要定期续期。
- 队列在系统里是一种分机（Department），按键菜单也是一种分机（IvrMenu）。

### 4.3 判断，和要先确认的三件事

电话一侧没有问题：多级菜单、队列、手机和电脑接听、留言、录音都是现成的。

CRM 一侧能做。分线的办法是：菜单的每个键进一个单独的队列，CRM 把队列对到线路上。队列在事件和通话记录里表现为一个分机编号，这是按文档推断的。

动工前在试用账号上确认：

1. **事件和通话记录里看得到队列。** 建一个菜单和三个队列，打几通电话，看收到的数据里有没有队列的分机编号。这是整个方案的前提。
2. **CallControl 权限批不批。** 不批的话没有实时事件，只能靠每分钟取通话记录。记录通话和未接提醒不受影响，晚一两分钟；来电时在 CRM 里弹出客户资料就做不了。
3. **Standard 能不能用接口。** 页面只把 Premium 和 Ultimate 标为包含。两个套餐每个用户每月差 A$8，Premium 另有自动录音。问销售要一个书面答复。

## 5. 其他几家

### 5.1 Aircall

- 澳大利亚的价格，每个用户每月，按年付：Essentials A$45，Professional A$75。按年付比按月付便宜 25%。最少 3 个用户。含 1 个号码，加一个每月 A$9。
- 呼入不限，1300 和 1800 的呼入除外，按分钟另收，价格要问客户经理。
- Essentials 每个用户每月 1,000 分钟国内呼出，最多 3 个团队。Professional 国内座机和手机呼出不限，团队数不限。打到菲律宾不在任何套餐里，费率要问。
- 菜单的每个键可以进不同的团队。团队可以一起响。
- 1300 号码可以转入，属于简单转入，资料齐了以后最长 6 周。要一份 30 天内的授权书、原服务商 30 天内的账单、公司登记文件。自助转入的说明里没有列 1300，要问。
- 接口两个套餐都带，用 api_id 和 api_token 登录，每分钟 120 次。事件有 `call.created`、`call.answered`、`call.hungup`、`call.ended`、`call.voicemail_left`、`call.transferred`、`call.ivr_option_selected` 等。`call.ivr_option_selected` 的内容没有核实。没有单独的未接事件，未接看通话结束时的 `missed_call_reason`。
- 录音和留言的地址 1 小时失效，要及时下载。
- 还能在来电时把 CRM 里的资料显示在 App 上（insight cards），用接口发起呼出。Professional 另能按 CRM 里的资料决定来电转给谁，例如老客户直接转给负责的销售。
- 对接起来最省事，估计开发量比 RingCentral 少一成到两成。

### 5.2 Dialpad

- 页面说 1300 号码可以向 VoIP 服务商买，1300 的呼入每分钟 A$0.04，免费电话号码每月 A$20，按年付。转入写的是本地、免费电话和手机号码，5 到 15 个工作日，没有点名 1300。
- 页面说可以选呼出时显示哪个号码，包括免费电话号码，没有提澳大利亚的规定。以第 2.1 节的规定为准。
- Connect 套餐标 15 和 25，页面有币种切换，读到的是哪种币没有核实。Standard 写 unlimited calls，没有写范围。菜单和接口在哪个套餐里，页面没有写清楚。帮助中心打不开。
- 接口：通话事件有 ringing、connected、missed、voicemail、hangup 等状态，带来电号码、接听的对象（用户、部门、呼叫中心）、进线的部门、时长、录音和留言的地址。**没有客户按键的字段。** 有通话记录、部门、点击拨号的接口，多数限每分钟 1,200 次。

### 5.3 Zoom Phone

- 澳大利亚页面列的号码类型是本地、免费电话、手机。免费电话号码只能呼入，转入最长 10 个工作日。没有写 1300。
- 有澳新地区套餐，含国内通话，价格没有公开，公开的价格页只有美元的美国套餐。
- 菜单和队列都有。App 有 Windows、macOS、Linux、iOS、Android。
- 有接口、事件通知和可嵌入的电话窗（Smart Embed），要 Business 或 Enterprise 账号加 Zoom Phone 许可。事件和通话记录的文档页打不开，细节没有核实。

### 5.4 Zoho Voice 和 Twilio

| | Zoho Voice | Twilio |
|---|---|---|
| 是什么 | Zoho 的云电话，和公司在用的 Zoho 邮箱同一家 | 按分钟计费的通话平台，电话系统自己写 |
| 按键菜单和队列 | Team 或 Basic 以上有 | 自己写 |
| CRM 能不能知道按了哪个键 | 没有找到事件通知 | 能，按键直接发到 CRM |
| 接口 | 有通话记录接口，每分钟 30 次；返回内容文档没写 | 全部靠接口 |
| 价格 | 公开页面没有澳大利亚的价格，要问客服 | 本地号码每月 3.00，呼入每分钟 0.01，转到手机每分钟另加 0.075；页面没有写币种 |
| 澳大利亚号码 | 有澳大利亚数据中心；号码和转入没有公开说明 | 有本地、手机、免费电话号码；1300 和 1800 只能呼入；转入澳大利亚号码没有查到 |
| 短处 | 没有事件通知，只能定时取；开发者页面打不开 | 菜单、响铃、留言、上下班时间、接听端都要开发和维护；CRM 停了热线也停；留言转文字只支持美式英语 |

- **Zoho Voice** 在公开资料上看不出能实时通知 CRM，澳大利亚的号码和价格也要问客服。问清楚之前不建议。
- **Twilio** 的电话费最低，开发量最大，接听端要么转到每个人的手机，要么自己写网页电话。出了问题也要自己查。不建议。

## 6. CRM 里要做的

以 RingCentral 为例。换成 Aircall，结构一样，接口部分不同。

### 6.1 数据

- **线路。** 名称，属于售前、售后还是技术支持，对应电话系统里的哪个队列。
- **通话。** 电话系统里的通话编号、呼入还是呼出、主叫和被叫号码、哪条线、结果（接听、未接、留言）、开始时间、时长、谁接的、对到的客户和订单、录音和留言的位置。同一通电话的多次通知合并成一条。
- **分机和 CRM 用户的对应。** 用来知道是哪位员工接的。
- 凭据放在环境变量里，和 Pylon 的做法一样。

### 6.2 对接

1. 接口客户端：登录和换取令牌、限流、取通话记录、取队列和分机。
2. 接收通知的地址：校验来源，先存下原始内容，再交给后台任务处理。
3. 后台任务：处理通知，定时取通话记录补漏，给订阅续期。
4. 对号：把号码对到客户，再对到订单。

### 6.3 每条线怎么处理

线路的名称和规则可以配置。下面按售前、售后、技术支持三条线写，哪条线的记录销售看不到，由业务方定。

| 线 | 认得出客户 | 认不出 | 没接到 |
|---|---|---|---|
| 售前线 | 记在这位客户进行中的订单上 | 进来电列表。接电话的人点一下建线索，号码自动带上，来源填 Called or walked in | 认得出的通知负责的销售，认不出的通知销售主管安排回电 |
| 售后线 | 记在这位客户最近的一张订单上 | 进来电列表，手动对到客户 | 给处理售后的人建一条待办 |
| 技术支持线 | 记在这位客户最近的一张订单或工单上 | 进来电列表，手动对到客户 | 通知接这条线的人 |

- 不为陌生号码自动建线索。推销电话和打错的电话会把线索列表弄乱，由接电话的人决定建不建。
- CRM 现在没有售后模块。第一步只把售后和技术支持的来电记下来并建待办。要跟踪问题从报修到解决，得另做一个模块，单独设计。
- 记在工单上的通话按 12 月 14 日定的规则处理：交接后销售看不到运营的进度。

### 6.4 页面

- **来电列表。** 按线路、结果、日期筛选。对陌生号码可以对到客户、建线索、标为无关。
- **时间线。** 客户和订单的时间线上自动出现通话记录。现在的通话记录是手动记的，手动的保留。
- **Administration。** 电话连接的状态、队列和线路的对应、分机和用户的对应。
- **通知。** 未接来电和留言。

### 6.5 分步

| 步骤 | 内容 | 大小 |
|---|---|---|
| 0 | 在试用账号上验证第 4.3 节的三件事 | 一两天 |
| 1 | 基础：第 6.1 到 6.4 节的全部，不含下面几项 | 和 Pylon 的对接一个量级，另加页面 |
| 2a | 留言进 CRM：能看转写，能听 | 小 |
| 2b | 录音在 CRM 里听，带权限和保留期 | 小到中 |
| 2c | 点击拨号：在客户页面上点号码就拨出，通话自动记上 | 小 |
| 2d | 来电时在 CRM 里弹出客户资料 | 中；RingCentral 要 CallControl 权限 |
| 3 | 售后模块 | 大；单独设计 |

第 2 步的几项互不依赖，可以按需要挑。

### 6.6 要留意的

- **只有经过电话系统的通话才记得到。** 销售用自己的手机号直接拨出的电话记不到。要记，外呼就得用电话系统的 App。
- **呼出显示的是本地号码，不是 1300 号码。** 客户回拨这个号码时也要进菜单，CRM 照样认线路。
- **同一个号码对到几位客户**时，列出来让人选。**隐藏号码**的来电只能手动对。
- **录音。** 录之前要告知来电者，按澳大利亚的规定办，由业务方确认。还要定谁能听、留多久。要长期保存就得由 CRM 下载到自己的磁盘上，占用部署指南第 2.3 节说的磁盘空间。
- **留言转文字**对澳大利亚口音的准确度没有验证。
- **1300 号码改接听号码或转入期间**，来电号码能不能原样传过来，取决于现在的服务商，要问。

## 7. 动工前要确认的

### 7.1 问业务方

1. 现在的 1300 号码在哪家服务商，接听号码能不能自己改。
2. 是不是已经和某一家签了。
3. 几个人接电话，其中几个在菲律宾，每条线谁接。下班时间怎么处理。
4. 每个人每月大约打出多少分钟。用来判断要不要买不限量的呼出。
5. 要不要录音。
6. 售后和技术支持的电话现在由谁处理，要不要做售后模块。哪条线的记录销售不能看。
7. 销售的外呼要不要记进 CRM。

### 7.2 问电话服务商的销售

进决选的两家都问，要书面答复：

1. 境外的用户能不能登录同一个账号接听和拨打，例如在菲律宾。拨打澳大利亚号码是不是按国内通话算。
2. 呼出时显示哪个号码，能不能让所有用户统一显示同一个本地号码，这个号码的回拨能不能进按键菜单。1300 号码按规范不能显示，不必再问。
3. 1300 号码能不能转入，要多久；或者留在原处，把接听号码指过来行不行。1300 的呼入每分钟多少钱。
4. 最少买几个用户，合同最短多久。
5. 录音前有没有自动提示，录音和通话记录保留多久，数据存在哪里。

只问 RingCentral 的：

6. Standard 能不能用接口，还是必须 Premium。
7. 国内呼出不限量的加购，按我们的人数是多少钱。超出分钟的单价是多少。
8. 队列和按键菜单要不要另外占用户或收费。

只问 Aircall 的：

9. 能不能新开一个 1300 号码。
10. 打到菲律宾的费率。

### 7.3 在试用账号上验证

RingCentral 见第 4.3 节。两家都让菲律宾的同事实际接打几通，听通话质量。

## 8. 资料来源

2026-12-17 查阅。

规定：

- 行业规范 C661:2022 Reducing Scam Calls and Scam SMs，第 4.2.4 条 <https://www.austelco.org.au/wp-content/uploads/2025/06/C661_2022.pdf>
- ACMA，选择电话号码 <https://www.acma.gov.au/choose-your-phone-number>，来电显示和冒用 <https://acma.gov.au/calling-line-identification-cli-overstamping-and-spoofing>。这两页没能直接打开，取自搜索结果里的摘要
- 澳大利亚服务商的说明 <https://enfonica.com/help/phone-numbers/1300-and-1800-numbers>，<https://broadconnect.com.au/1300-1800-number-caller-id/>，<https://vocphone.com/features/news/business-phone-number-types-local-1300-1800-mobile-australia-2026>
- Aircall 关于 13、1300、1800 号码呼出的说明 <https://support.aircall.io/en-gb/articles/10375354927901>
- Twilio 的澳大利亚通话规定 <https://www.twilio.com/en-us/guidelines/au/voice>

RingCentral：

- 澳大利亚套餐和价格 <https://www.ringcentral.com/au/en/office/plansandpricing.html>
- 美国套餐和价格 <https://www.ringcentral.com/office/plansandpricing.html>
- 功能 <https://www.ringcentral.com/au/en/office/phone-system-features.html>
- 关于免费电话号码的博客 <https://www.ringcentral.com/au/en/blog/?p=31951>
- 澳大利亚号码转入 <https://support.ringcentral.com/au/en/porting.html>
- 境外号码和 Global RingEX <https://www.ringcentral.com/au/en/office/features/international-phone-numbers/overview.html>
- 实时通话事件 <https://developers.ringcentral.com/guide/notifications/event-filters/account-telephony-sessions>，<https://developers.ringcentral.com/guide/voice/telephony-session-notifications>
- 通话记录 <https://developers.ringcentral.com/guide/voice/call-log/details>，<https://developers.ringcentral.com/guide/voice/call-log/archival>
- 队列 <https://developers.ringcentral.com/guide/voice/call-routing/manual/call-queues>
- 分机类型 <https://developers.ringcentral.com/guide/account/extensions>
- 留言事件 <https://developers.ringcentral.com/guide/notifications/event-filters/voicemail-message>
- 事件通知的建立和续期 <https://developers.ringcentral.com/guide/notifications/webhooks/creating-webhooks>
- 通话控制 <https://developers.ringcentral.com/guide/voice/call-control>

Aircall：

- 澳大利亚价格 <https://aircall.io/en-au/pricing/>
- 澳大利亚号码转入 <https://support.aircall.io/en-gb/articles/29370646212765>
- 通话费用和套餐分钟 <https://support.aircall.io/en-gb/articles/10375354505501>，<https://support.aircall.io/en-gb/articles/19355223566493>
- 团队和菜单 <https://support.aircall.io/en-gb/articles/10375395382685>，<https://support.aircall.io/en-gb/articles/16756868505245>
- 呼出的限制和线路 <https://support.aircall.io/en-gb/articles/21782006743325>
- 开发者文档 <https://developer.aircall.io/docs/>，接口说明 <https://developer.aircall.io/api-references/>

Dialpad：

- 价格 <https://www.dialpad.com/au/pricing/>
- 免费电话和 1300 号码 <https://www.dialpad.com/au/features/toll-free-number/>
- 号码转入 <https://www.dialpad.com/au/features/porting-number/>
- 通话事件 <https://developers.dialpad.com/docs/call-events>，接口说明 <https://developers.dialpad.com/reference>

Zoom Phone：

- 澳大利亚号码的要求 <https://www.zoom.com/en/phone-number-requirements/australia/>
- 价格 <https://zoom.us/pricing/zoom-phone>
- 覆盖范围 <https://www.zoom.com/en/products/voip-phone/features/global-coverage/>
- 接口 <https://developers.zoom.us/docs/api/phone/>

Zoho Voice：

- 价格和套餐 <https://www.zoho.com/voice/pricing.html>，<https://www.zoho.com/voice/plan-comparison.html>
- 通话记录接口 <https://help.zoho.com/portal/en/kb/zoho-voice/zoho-voice-apis/common-apis/articles/call-logs-api>

Twilio：

- 澳大利亚通话价格 <https://www.twilio.com/en-us/voice/pricing/au>
- 澳大利亚通话和号码的规定 <https://www.twilio.com/en-us/guidelines/au/voice>，<https://www.twilio.com/en-us/guidelines/au/regulatory>
- 按键、转接、留言 <https://www.twilio.com/docs/voice/twiml/gather>，<https://www.twilio.com/docs/voice/twiml/dial>，<https://www.twilio.com/docs/voice/twiml/record>
- 通知的校验 <https://www.twilio.com/docs/usage/webhooks/webhooks-security>
