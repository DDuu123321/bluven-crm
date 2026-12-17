# 公司热线接入 CRM 的调研

日期：2026-12-17

状态：调研。还没有决定做不做，没有开发。

业务方提出把公司热线接进 CRM。热线会分几条线，例如了解和购买产品按 1、售后按 2、运营按 3。这一页记下怎么做、RingCentral 适不适合、另外三家的情况、CRM 里要做哪些事、动工前要先确认什么。

价格和功能取自各家 2026-12-17 的公开页面，地址在第 7 节。没有在任何一家的账号上试过。标"推断"的是按文档推出来的，要在试用账号上验证。

---

## 1. 结论

1. **能做，分成两层。** 按键菜单、分线、响铃、留言由电话服务商做，在它的后台配置，不用开发。CRM 做的是接收通话记录：谁打来的、进了哪条线、谁接的、有没有接到，再对到客户和订单上。
2. **不建议自己搭电话系统。** 用 Twilio 这类按分钟计费的平台，每一步都能控制，但菜单、响铃、留言、接听端都要自己写，CRM 停了热线也跟着停。
3. **RingCentral 适合，有三件事要先在试用账号上确认，** 见第 3.3 节。它的接口不提供客户按了哪个键，要用"每个键进一个队列，CRM 认队列"的办法分线。
4. **要在澳大利亚的页面上买。** 澳大利亚的套餐是 Essentials、Standard、Premium、Ultimate，和美国页面上的 Core、Advanced、Ultra 不是一套。按页面的写法，按键菜单要 Standard 或以上，接口要 Premium 或以上。
5. **还没有签约的话，Aircall 值得一起比。** 它的接口更直接：有"客户选了菜单哪一项"的事件，两个套餐都带接口，澳大利亚号码转入最长 6 周。RingCentral 写的是 10 到 16 周。
6. **CRM 里的开发量和 Pylon 的对接是一个量级，另加几个页面。** 分步见第 5.5 节。

## 2. 整体怎么做

### 2.1 电话一侧：服务商做，在后台配置

| 环节 | 做什么 |
|---|---|
| 热线号码 | 一个对外的号码。要保留现在的号码就办转入，转入办完之前可以先把现在的号码转接过来 |
| 按键菜单（IVR） | 播放问候语，按 1 进销售线，按 2 进售后线，按 3 进运营线。上班时间和下班时间可以各设一套 |
| 队列 | 每条线一个队列，队列里放接这条线的人。响铃可以选一起响、轮流响、按顺序响 |
| 接听 | 每个人用手机 App、电脑 App 或话机接，不必在办公室 |
| 没人接 | 等多久转留言或转到别的线，在后台设 |
| 录音 | 录不录、录之前怎么告知来电者，在后台设 |

### 2.2 CRM 一侧：要开发

1. 电话服务商在通话开始、接听、结束时通知 CRM。CRM 另外每隔几分钟取一次通话记录，补上通知漏掉的，以及通话结束后才有的数据，例如时长和录音。
2. CRM 把来电号码对到客户上。客户的电话在 CRM 里已经统一成国际格式，认客户时电话优先于邮箱，这一套直接用。
3. 认出是哪条线，按这条线的规则处理，见第 5.3 节。
4. 通话记在客户和订单的时间线上。没接到的来电和留言，通知该回电的人。

两层是分开的。CRM 停机时电话照常接，记录等 CRM 恢复后补进来。

## 3. RingCentral

### 3.1 产品页面上写明的

澳大利亚的价格，每个用户每月，不含 GST：

| 套餐 | 按年付 | 按月付 | 按键菜单 | 录音 | 开发者平台（接口） | 1300 和 1800 号码的呼入分钟 |
|---|---|---|---|---|---|---|
| Essentials | A$22.99 | A$25.99 | 格子没有填 | 手动开启 | 格子没有填 | 100 |
| Standard | A$45.99 | A$55.99 | 多级 | 手动开启 | 格子没有填 | 1,000 |
| Premium | A$53.99 | A$63.99 | 多级 | 自动 | 包含 | 2,500 |
| Ultimate | A$74.99 | A$84.99 | 多级 | 自动 | 包含 | 10,000 |

- "格子没有填"指页面上这一格显示的是 Feature availability is not configured，没有写包含，也没有写不包含。Premium 的卖点列表里有 Developer platform and custom integrations，Standard 的列表里没有。
- 每个接电话的人要一个用户。举例：5 个用户买 Premium 按年付，每月约 A$270，不含 GST。
- 1300 和 1800 号码超出套餐分钟后，呼入每分钟 3.7 澳分。
- 留言转文字四个套餐都有。
- 队列有三种响铃方式：轮流、一起响（最多 10 个分机）、按顺序。
- 另有加购项 Call Queues Booster，每月 $55。澳大利亚页面没有写内容；美国页面列的是排队位置播报、预计等待时间播报、排队回拨、实时报表。
- 试用最多 5 个用户、2 部话机。
- 号码转入：号码在原服务商那里必须是在用的；澳大利亚本地号码和免费电话号码都写的是 10 到 16 周。

页面上没有写的：最少买几个用户、合同最短多久、队列和菜单本身要不要占用户、澳大利亚能不能发短信、录音前有没有自动提示、录音和通话记录保留多久、数据存在哪个国家。开发者文档里举过一个例子，说录音到 90 天或 10 万条开始清理，这只是例子，没有当作规定核实。

### 3.2 接口文档上写明的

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

### 3.3 判断，和要先确认的三件事

电话一侧没有问题：多级菜单、队列、手机和电脑接听、留言、录音都是现成的。

CRM 一侧能做。分线的办法是：菜单的每个键进一个单独的队列，CRM 把队列对到线路上。队列在事件和通话记录里表现为一个分机编号，这是按文档推断的。

动工前在试用账号上确认：

1. **事件和通话记录里看得到队列。** 建一个菜单和三个队列，打几通电话，看收到的数据里有没有队列的分机编号。这是整个方案的前提。
2. **CallControl 权限批不批。** 不批的话没有实时事件，只能靠每分钟取通话记录。记录通话和未接提醒不受影响，晚一两分钟；来电时在 CRM 里弹出客户资料就做不了。
3. **Standard 能不能用接口。** 页面只把 Premium 和 Ultimate 标为包含。两个套餐每个用户每月差 A$8，Premium 另有自动录音。问销售要一个书面答复。

## 4. 另外三家

| | Aircall | Zoho Voice | Twilio |
|---|---|---|---|
| 是什么 | 现成的云电话，面向销售和客服团队 | Zoho 的云电话，和公司在用的 Zoho 邮箱同一家 | 按分钟计费的通话平台，电话系统自己写 |
| 按键菜单和队列 | 两个套餐都有 | Team 或 Basic 以上有 | 自己写 |
| CRM 能不能知道按了哪个键 | 有 `call.ivr_option_selected` 事件，内容没有核实 | 没有找到事件通知 | 能，按键直接发到 CRM |
| 接口 | 两个套餐都带接口和事件通知；每分钟 120 次 | 有通话记录接口，每分钟 30 次；返回内容文档没写 | 全部靠接口 |
| 价格 | 全球页面标 30 和 50，每个用户每月，按年付，按美元读；最少 3 个用户；澳大利亚价格页打不开 | 公开页面没有澳大利亚的价格，要问客服 | 本地号码每月 3.00，呼入每分钟 0.01，转到手机每分钟另加 0.075；页面没有写币种 |
| 澳大利亚号码 | 有本地号码和手机号码；转入可自助办，最长 6 周 | 有澳大利亚数据中心；号码和转入没有公开说明 | 有本地、手机、免费电话号码；1300 和 1800 只能呼入；转入澳大利亚号码没有查到 |
| 短处 | Essentials 最多 3 个团队，正好三条线，没有余量；录音地址 1 小时失效，要及时下载 | 没有事件通知，只能定时取；开发者页面打不开 | 菜单、响铃、留言、上下班时间、接听端都要开发和维护；CRM 停了热线也停；留言转文字只支持美式英语 |

- **Aircall** 对接起来最省事，估计开发量比 RingCentral 少一成到两成。它的 Professional 套餐还能按 CRM 里的资料决定来电转给谁，例如老客户直接转给负责的销售。
- **Zoho Voice** 在公开资料上看不出能实时通知 CRM，澳大利亚的号码和价格也要问客服。问清楚之前不建议。
- **Twilio** 的电话费最低，开发量最大，接听端要么转到每个人的手机，要么自己写网页电话。出了问题也要自己查。不建议。

## 5. CRM 里要做的

以 RingCentral 为例。换成 Aircall，结构一样，接口部分不同。

### 5.1 数据

- **线路。** 名称，属于销售、售后还是运营，对应电话系统里的哪个队列。
- **通话。** 电话系统里的通话编号、呼入还是呼出、主叫和被叫号码、哪条线、结果（接听、未接、留言）、开始时间、时长、谁接的、对到的客户和订单、录音和留言的位置。同一通电话的多次通知合并成一条。
- **分机和 CRM 用户的对应。** 用来知道是哪位员工接的。
- 凭据放在环境变量里，和 Pylon 的做法一样。

### 5.2 对接

1. 接口客户端：登录和换取令牌、限流、取通话记录、取队列和分机。
2. 接收通知的地址：校验来源，先存下原始内容，再交给后台任务处理。
3. 后台任务：处理通知，定时取通话记录补漏，给订阅续期。
4. 对号：把号码对到客户，再对到订单。

### 5.3 每条线怎么处理

| 线 | 认得出客户 | 认不出 | 没接到 |
|---|---|---|---|
| 销售线 | 记在这位客户进行中的订单上 | 进来电列表。接电话的人点一下建线索，号码自动带上，来源填 Called or walked in | 认得出的通知负责的销售，认不出的通知销售主管安排回电 |
| 售后线 | 记在这位客户最近的一张订单上 | 进来电列表，手动对到客户 | 给处理售后的人建一条待办 |
| 运营线 | 记在工单上，标为运营一侧，销售看不到 | 进来电列表，只有运营看得到 | 通知运营 |

- 不为陌生号码自动建线索。推销电话和打错的电话会把线索列表弄乱，由接电话的人决定建不建。
- CRM 现在没有售后模块。第一步只把售后来电记下来并建待办。要跟踪售后问题从报修到解决，得另做一个模块，单独设计。
- 运营线的记录按 12 月 14 日定的规则处理：交接后销售看不到运营的进度。

### 5.4 页面

- **来电列表。** 按线路、结果、日期筛选。对陌生号码可以对到客户、建线索、标为无关。
- **时间线。** 客户和订单的时间线上自动出现通话记录。现在的通话记录是手动记的，手动的保留。
- **Administration。** 电话连接的状态、队列和线路的对应、分机和用户的对应。
- **通知。** 未接来电和留言。

### 5.5 分步

| 步骤 | 内容 | 大小 |
|---|---|---|
| 0 | 在试用账号上验证第 3.3 节的三件事 | 一两天 |
| 1 | 基础：第 5.1 到 5.4 节的全部，不含下面几项 | 和 Pylon 的对接一个量级，另加页面 |
| 2a | 留言进 CRM：能看转写，能听 | 小 |
| 2b | 录音在 CRM 里听，带权限和保留期 | 小到中 |
| 2c | 点击拨号：在客户页面上点号码就拨出，通话自动记上 | 小 |
| 2d | 来电时在 CRM 里弹出客户资料 | 中；要 CallControl 权限 |
| 3 | 售后模块 | 大；单独设计 |

第 2 步的几项互不依赖，可以按需要挑。

### 5.6 要留意的

- **只有经过电话系统的通话才记得到。** 销售用自己的手机号直接拨出的电话记不到。要记，外呼就得用电话系统的 App。
- **同一个号码对到几位客户**时，列出来让人选。**隐藏号码**的来电只能手动对。
- **录音。** 录之前要告知来电者，按澳大利亚的规定办，由业务方确认。还要定谁能听、留多久。要长期保存就得由 CRM 下载到自己的磁盘上，占用部署指南第 2.3 节说的磁盘空间。
- **留言转文字**对澳大利亚口音的准确度没有验证。
- **号码转入期间**用转接过渡时，来电号码能不能原样传过来，取决于现在的服务商，要问。

## 6. 动工前要确认的

### 6.1 问业务方

1. 现在的热线是哪家的，号码是本地号码、1300、1800 还是手机号，要不要保留。
2. 是不是已经和 RingCentral 签了。没有的话，要不要把 Aircall 一起比。
3. 几个人接电话，每条线谁接，用手机、电脑还是话机。下班时间怎么处理。
4. 要不要录音。
5. 售后电话现在由谁处理，要不要做售后模块。
6. 销售的外呼要不要记进 CRM。

### 6.2 问 RingCentral 的销售

1. Standard 能不能用接口，还是必须 Premium。
2. 最少买几个用户，合同最短多久。
3. 队列和按键菜单要不要另外占用户或收费。
4. 现在的号码能不能转入，要多久。
5. 录音前有没有自动提示，录音和通话记录保留多久，数据存在哪里。

### 6.3 在试用账号上验证

见第 3.3 节。

## 7. 资料来源

2026-12-17 查阅。

RingCentral：

- 澳大利亚套餐和价格 <https://www.ringcentral.com/au/en/office/plansandpricing.html>
- 美国套餐和价格 <https://www.ringcentral.com/office/plansandpricing.html>
- 澳大利亚号码转入 <https://support.ringcentral.com/au/en/porting.html>
- 实时通话事件 <https://developers.ringcentral.com/guide/notifications/event-filters/account-telephony-sessions>，<https://developers.ringcentral.com/guide/voice/telephony-session-notifications>
- 通话记录 <https://developers.ringcentral.com/guide/voice/call-log/details>，<https://developers.ringcentral.com/guide/voice/call-log/archival>
- 队列 <https://developers.ringcentral.com/guide/voice/call-routing/manual/call-queues>
- 分机类型 <https://developers.ringcentral.com/guide/account/extensions>
- 留言事件 <https://developers.ringcentral.com/guide/notifications/event-filters/voicemail-message>
- 事件通知的建立和续期 <https://developers.ringcentral.com/guide/notifications/webhooks/creating-webhooks>
- 通话控制 <https://developers.ringcentral.com/guide/voice/call-control>

Aircall：

- 价格 <https://aircall.io/pricing/>
- 开发者文档 <https://developer.aircall.io/docs/>，接口说明 <https://developer.aircall.io/api-references/>
- 帮助中心 <https://support.aircall.io/>

Zoho Voice：

- 价格和套餐 <https://www.zoho.com/voice/pricing.html>，<https://www.zoho.com/voice/plan-comparison.html>
- 通话记录接口 <https://help.zoho.com/portal/en/kb/zoho-voice/zoho-voice-apis/common-apis/articles/call-logs-api>

Twilio：

- 澳大利亚通话价格 <https://www.twilio.com/en-us/voice/pricing/au>
- 澳大利亚通话和号码的规定 <https://www.twilio.com/en-us/guidelines/au/voice>，<https://www.twilio.com/en-us/guidelines/au/regulatory>
- 按键、转接、留言 <https://www.twilio.com/docs/voice/twiml/gather>，<https://www.twilio.com/docs/voice/twiml/dial>，<https://www.twilio.com/docs/voice/twiml/record>
- 通知的校验 <https://www.twilio.com/docs/usage/webhooks/webhooks-security>
