# 和 RingCentral 开会：介绍和问题

日期：2026-12-20 整理。

用途：和 RingCentral 的销售开会时照着说，会后把第 4 节的邮件发给对方，请对方按编号书面答复。为什么问这些、两家怎么比，见 `docs/hotline-research.md`。价格取自 2026-12-17 的公开页面。

怎么用：

- 引用块里的英文是会上要说的话，下面的中文是提示，和希望听到的答复。
- 先问标了 **必问** 的七条，建议按这个顺序：9、6、1、2、17、18、13。第 9 条对方说不行，这家就不用再谈了。
- 时间不够，其余的会后用第 4 节的邮件问。第 2 节和第 4 节的编号一样。
- 口头答复不算数。会上不签约，也不当场定套餐。

---

## 1. 开场介绍

大约两分钟。横线处说自己的名字。

> Thanks for your time today. My name is ____, and I'm from Bluven Energy.
>
> We install residential solar panels and batteries in Australia. We are choosing a phone system for the business, and we are comparing two providers. Let me explain what we need first, and then I have some questions.
>
> **Our team.** About 10 people will answer and make calls. Five of them work in Australia, and five work from the Philippines. Everyone needs to answer the same hotline and call our Australian customers.
>
> **Our hotline.** Our hotline will be a 1300 number. We already hold the number, but it is not in service yet.
>
> **Calling out.** Our staff also call customers, for quotes and follow-ups. We understand a 1300 number can't be shown as caller ID on outbound calls. So we want one Australian local number that everyone shows when they call out, including the Philippines team. When customers call that number back, it should go to the same menu as the 1300 number.
>
> **Our lines.** When customers call, they choose from a menu. Press 1 for sales, 2 for operations, 3 for after-sales. Each line goes to its own group of people.
>
> **Our usage.** Our outbound volume is low, about 200 minutes per person per month, so we don't need unlimited calling.
>
> **Apps.** Everyone should be able to answer on the desktop app and on their mobile.
>
> **Our CRM.** We run our own CRM, built for our business. We want to connect it to the phone system through your API. Every call and every missed call should be logged on the customer's record, with the line the call came in on.
>
> **Recording.** We don't want calls recorded. But we do want a short written summary of each call on the customer's record. Our staff can write it, or AI can help, as long as no audio is stored.
>
> So my questions are mostly about calling out, the 1300 number, the Philippines team, and the API.

---

## 2. 全部问题

### A. 往外打和来电显示

**1. 往外打显示什么号码** · 必问

> We want to call customers from our hotline. Since a 1300 number can't be shown as caller ID, what do you recommend? Can all ten users, including the Philippines team, show the same Australian local number on outbound calls?

要听到：可以，所有人统一显示同一个本地号码。

1300 号码不能用来往外打，换哪家都一样。行业规范 C661:2022 第 4.2.4 条规定，来电显示是 13、1300、1800、1900 号码的电话，运营商一律不接通，没有例外。所以往外打要另用一个本地号码显示，也可以用 04 开头的手机号码。见 `docs/hotline-research.md` 第 2.1 节。

**2. 客户回拨进同一个菜单** · 必问

> If a customer calls that local number back, can it go to the same menu as the 1300 number?

要听到：可以。这样客户打 1300 和回拨本地号码，进的是同一个热线。

**3. 网页上说免费号码能显示**

> Your Australian blog says a toll-free number can be used as outbound caller ID. Does that work for a 1300 number today?

按规范不行。对方说能，就请对方书面确认，试用时实际打一次。

**4. 号码要不要另收费**

> Is one local number included in the plan? What does an extra local or mobile number cost per month?

**5. 往外打的分钟数**

> Are the outbound minutes per user or shared across the account? Do calls to mobiles and to 1300 numbers count? What is the rate after that?

页面写的是每个用户每月 Standard 1,000 分钟、Premium 1,500 分钟。每人 200 分钟够用。超出后页面写的是 AUD .05c per minute，问清是不是每分钟 5 澳分。

### B. 1300 号码

**6. 还没启用的 1300 号码** · 必问

> Our 1300 number is not in service yet. Can RingCentral activate it directly? How long does it take, and what documents do you need? If not, can you give us a new 1300 number, and what does it cost?

要听到：能直接启用，要多久，要什么文件。页面写的号码转入时间是 10 到 16 周，而且号码在原服务商那里必须在用。问清没启用的号码怎么办，是不是快一些。

**7. 1300 留在原服务商，转到本地号码**

> Could we keep the 1300 number with its current provider and point it to a RingCentral local number instead? Would the caller's own number still show on those calls?

这是等不及转号时的办法。来电号码要能原样传过来，CRM 才认得出是哪位客户。能不能改转到的号码，还要问现在的 1300 服务商。

**8. 1300 的呼入分钟**

> Premium includes 2,500 inbound minutes for 1300 numbers, and Standard 1,000. Is that per user or for the whole account? What is the rate after that?

页面另写了 1300 呼入每分钟 3.7 澳分。

### C. 菲律宾的同事

**9. 能不能登录同一个账号接打** · 必问

> Can our five users in the Philippines log in to the same Australian account, answer our hotline, and call Australian numbers as normal domestic calls? Is this allowed under your terms?

要听到：可以，按国内通话算，条款允许。对方说不行，这家就不用再谈了。

**10. 要不要另买**

> Do they need Global RingEX or any add-on? Your page says Global RingEX is not available for the Philippines. Does that matter for us?

要听到：不用另买。Global RingEX 是在当地开号码用的，我们用不着。

**11. 紧急电话**

> How do emergency calls work for users who are overseas? What do we need to set up for them?

记下对方怎么说就行。

**12. 通话质量**

> Where are the servers that carry these calls, and what internet connection do the Philippines users need?

### D. 菜单和队列

**13. 每个键进一个队列** · 必问

> Is a multi-level menu included in Standard and Premium? Can each menu option go to its own call queue, with its own business hours, after-hours message and voicemail?

要听到：两个套餐都能做。

**14. 菜单和队列收不收费**

> Do the menu or the queues cost extra, or need a paid licence? Is there a limit on the number of queues?

要听到：不另收费，也不占用户。

**15. Call Queues Booster**

> What does the Call Queues Booster add-on include in Australia? Would we need it?

这是每月 $55 的加购项，澳大利亚页面没写内容。我们多半用不着。

### E. App

**16. 电脑和手机同时登录**

> Can one person be logged in on the desktop app and the mobile app at the same time, and will queue calls ring on both? Are all the apps included?

### F. 接口

**17. Standard 带不带接口** · 必问

> Is API access included in Standard, or only in Premium?

要听到：明确的"带"或"不带"。页面只把 Premium 和 Ultimate 标为包含，Standard 那一格没填。Standard 带接口的话，10 个人每月省大约 A$80。

**18. CRM 能不能分清是哪条线打进来的** · 必问

> When a call goes from the menu to a call queue, can our CRM see which queue it went to, in the call log or in the call events?

要听到：能看到是哪个队列。这一条决定 CRM 能不能把三条线分开。销售多半答不上来，就接着说：

> Could a solutions engineer confirm that by email?

**19. CallControl 权限**

> The call events need the CallControl permission. Will that be approved for our account, and how long does it take?

不批的话，CRM 只能每分钟取一次通话记录，记录照样有，晚一两分钟；来电时弹出客户资料就做不了。

**20. 按了哪个键**

> Can our CRM see which key the caller pressed, through the API?

按文档是看不到的，所以才用"每个键进一个队列"的办法。对方说能，就更好。

**21. 留言**

> Can we get voicemail events for the call queues through the API, with the audio and the transcription?

**22. 记录保留多久**

> How long are call logs and voicemails kept and available through the API?

**23. 接口的次数限制**

> The call log API allows 10 requests per minute. Does that apply to our plan?

每分钟取一次就够，这一条不要紧。

### G. 不录音和通话总结

**24. 关掉录音**

> Can recording be switched off for the whole account, so nobody can start a recording?

要听到：可以在后台对所有人关掉，个人也开不了。

**25. 不录音时的 AI 笔记**

> Do your AI call notes work when a call is not recorded? Are they included in Standard or Premium, or are they an add-on? Is any audio stored?

**26. CRM 能不能取到 AI 笔记**

> Can our CRM read the AI notes through the API, for a call that was not recorded?

按开发者文档，接口只给录了音的通话出总结，还要每个用户另买 AI Conversation Expert，页面标 $84。对方说能，一定要书面确认。做不到也没关系，CRM 可以自己做通话总结。

**27. 准不准，来电者知不知道**

> How accurate are the notes for Australian English? Is the caller told that AI notes are being taken?

### H. 数据和短信

**28. 数据存在哪里**

> Where is our data stored, including voicemail, call logs and AI notes, and how long is each kept?

**29. 短信**

> Can we send and receive SMS on an Australian local or mobile number?

### I. 价格和合同

**30. 最少几个用户，合同多久**

> What is the minimum number of users and the minimum contract term? What is the difference between monthly and annual billing?

**31. GST 和其他费用**

> Are your prices exclusive of GST? Are there any setup, activation or porting fees?

页面写的是不含 GST，问清楚。

**32. 以后离开能不能带走号码**

> If we leave one day, can we take the 1300 number and the local number with us?

要听到：可以。

**33. 报价**

> Please email me a quote for 10 users on Standard and on Premium, billed annually, with any extra licence or number as a separate line.

### J. 试用和演示

**34. 试用**

> Can we have a trial that includes the menu, call queues, API access, and logins from the Philippines?

页面写的试用最多 5 个用户，每人 50 分钟国内通话。

**35. 现场演示** · 只在会上问

> Could you show me how the menu and the call queues are set up, and what the call log looks like?

### 核对报价用的价格

公开页面上每个用户每月的价格，不含 GST：

| 套餐 | 按年付 | 按月付 |
|---|---|---|
| Standard | A$45.99 | A$55.99 |
| Premium | A$53.99 | A$63.99 |

10 个用户按年付，Standard 每月约 A$460，Premium 每月约 A$540。报价明显高出这个数，要问为什么。

---

## 3. 应对和收尾

**对方可能问的**

- 什么时候要用上：
  > Our CRM is already running, so we'd like to start soon after we decide.
- 预算多少：
  > We'll compare the written quotes from both providers.
- 用不用 Salesforce、HubSpot 这类系统：
  > No, we use our own CRM. That's why the API matters most to us.
- 现在用什么电话：照实说。

**对方推更贵的套餐时**

> We'd rather start on the smaller plan and upgrade later if we need to.

**对方催着当场定，或者说这个月签有折扣时**

> I can't decide today. I need your answers in writing first, and we're still comparing two providers.

**没听清时**

> Sorry, could you say that again more slowly?

**收尾，一定要说**

> Thanks, this was very helpful. Could you email me a summary of today's answers, together with the quote? I'll also email you our full list of questions. Please answer them by number. What is your direct email address?

---

## 4. 会后发给对方的邮件

拿到对方的邮箱后，当天发出。落款写上自己的名字。

```text
Subject: Questions from Bluven Energy: RingEX for a 1300 hotline, overseas users and a custom CRM integration

Hello,

Thank you for meeting with us. As promised, here is our full list of questions. Please answer by number, including the ones we covered in the meeting, so we have everything in writing.

Our situation:
- Our public hotline will be a 1300 number. We hold the number, but it is not yet in service.
- About 10 people will answer and make calls. 5 of them work from the Philippines; the rest are in Australia.
- Callers choose one of three lines from a menu: sales, operations, after-sales.
- Our staff also call customers. For outbound calls we want one Australian local number shown for everyone, and callbacks to that number should reach the same menu.
- Outbound volume is low: about 200 minutes per user per month.
- We do not want calls recorded. We do want a short written summary of each call on the customer's record in our CRM.
- We run our own custom-built CRM and will connect it to the phone system through your API.

A. Outbound calls and caller ID
1. We understand that under industry code C661:2022, clause 4.2.4, a 1300 number cannot be presented as caller ID on outbound calls. What do you recommend for outbound calls? Can every user, including the users in the Philippines, present the same single Australian local number as outbound caller ID?
2. If a customer calls that local number back, can the call go to the same IVR menu as our 1300 number?
3. Your Australian blog says a toll-free number can be used as outbound caller ID. Does that apply to a 1300 number today, given clause 4.2.4? If yes, please confirm it in writing.
4. Is one Australian local number included in the plan? What does an additional Australian local or mobile number cost per month?
5. Standard lists 1,000 and Premium 1,500 included outbound minutes per user. Is this per user or pooled across the account, per month? Which destinations count against it: Australian landlines, Australian mobiles, calls to 13 and 1300 numbers? What is the per-minute rate once the included minutes are used? Your page shows "AUD .05c per minute". Is that 5 cents?

B. The 1300 number
6. We hold a 1300 number that has not been put into service yet. Your porting page says a number must be active with its current provider to be ported. Can RingCentral activate and host it? What is the process, how long does it take, which documents do you need, and is there a fee? If that is not possible, can you supply a new 1300 number, and at what cost?
7. As an alternative, we could keep the 1300 number with its current provider and point it to a RingCentral local number. Would the caller's own number still be shown on those calls, so that our CRM can match the customer?
8. Standard lists 1,000 and Premium 2,500 inbound minutes for 1300 and 1800 numbers. Is that per user or per account, per month? What is the per-minute rate beyond the allowance?

C. Users in the Philippines
9. Can our colleagues in the Philippines log in to the same Australian account on the desktop and mobile apps, be members of our call queues, and answer calls to our Australian hotline? When they call Australian numbers through the app, are the calls treated as domestic Australian calls and taken from the plan's included minutes? Is this permitted under your terms of service, and is there any technical or country restriction?
10. Do they need any add-on or special licence, for example Global RingEX? Your page shows Global RingEX as not available for the Philippines. Does that affect this use?
11. How are emergency calls handled for users who are outside Australia, and what do we need to set up for them?
12. Where are the media servers that would carry these calls, and what network requirements do you recommend for users in the Philippines?

D. Menu and call queues
13. Please confirm that a multi-level IVR is included in Standard and in Premium. Can each key route to a separate call queue, and can each queue have its own business hours, after-hours handling, overflow rule and voicemail box?
14. Do IVR menus or call queues use a paid user licence or carry any extra charge? Is there a limit on the number of queues?
15. What does the Call Queues Booster add-on include in Australia, and would we need it for the setup above?

E. Apps
16. Can one user be logged in on the desktop app and the mobile app at the same time, and will a queue call ring on both? Are the desktop, mobile and browser apps all included in Standard and Premium at no extra cost?

F. API and CRM integration
17. Is API access through the Developer Platform available on Standard, or only on Premium and Ultimate? Your Australian plan table leaves this cell unclear for Standard. We plan to use the account-level call log in the detailed view, webhook subscriptions for account telephony session events, voicemail events, RingOut, and the call queue and extension lists. Is any of this charged separately or restricted on either plan?
18. For a call that goes from the IVR menu to a call queue and then to an agent: do the telephony session events and the detailed call log identify which call queue the call was routed to, for example by the queue's extension id? This is essential for us.
19. The telephony session events need the CallControl permission, which your developer guide marks as "requires permission". Will this be granted to a private app on our account, and how long does approval take?
20. Is the key the caller pressed in the IVR menu available anywhere through the API?
21. Can we subscribe to voicemail events for call queue extensions, and retrieve the audio and the transcription through the API?
22. How long are call log records and voicemail messages kept and available through the API?
23. The call log API is in the Heavy rate-limit group, 10 requests per minute. Does this apply to our plan, and can it be raised?

G. No recording and call summaries
24. Can call recording be switched off for the whole account so that no call is recorded, and can users be prevented from starting an on-demand recording themselves?
25. AI call notes: are they included in Standard or Premium in Australia, or sold as an add-on, and at what price? Do they work on a call that is not recorded? Can they run automatically on every call? Is any audio stored?
26. Can our CRM retrieve the notes or summary of a call through the API? Your developer guide says the AI Conversation Expert API returns data only for recorded calls and needs a licence per user. Is there any way to get a summary through the API for a call that was not recorded? What does that licence cost per user, and can we license only some users?
27. How accurate are the notes for Australian English? Is the caller told that AI notes are being taken, and can we set the wording?

H. Data and SMS
28. In which country is our account data stored, including voicemail, call logs, transcripts and AI notes, and how long is each kept?
29. Can we send and receive SMS on an Australian local or mobile number on these plans?

I. Pricing and contract
30. What is the minimum number of users and the minimum contract term? What are the terms for monthly versus annual billing?
31. Are the prices on your Australian page exclusive of GST? Are there setup, activation or porting fees?
32. If we leave RingCentral later, can we take the 1300 number and the local number with us?
33. Please send a written quote for 10 users on Standard and on Premium, billed annually. Please show any extra licence or number as a separate line.

J. Trial
34. Can the free trial include the IVR menu, call queues, API access, AI call notes and users logging in from the Philippines, so that we can test call quality from there?

Thank you. Written answers by number will help us decide quickly.

Kind regards,

Bluven Energy
```

---

## 5. 会后要做的事

1. 当天发出第 4 节的邮件。会上已经答过的，也请对方写下来。
2. 拿到书面答复后，和 Aircall 的答复放在一起比，结论记进 `docs/hotline-research.md`。
3. 试用时实际验证这几件事：
   - 建一个菜单和三个队列，打几通电话，看 CRM 收到的数据里有没有队列，见 `docs/hotline-research.md` 第 4.3 节。
   - 用本地号码往外打，对方手机上显示的是这个号码。
   - 用这个本地号码回拨，进的是同一个菜单。
   - 对方说 1300 能显示的话，用 1300 显示往外打一次。按规范这通电话应该接不通。
   - 菲律宾的同事实际接打几通，听通话质量。
4. 两家都书面答复之前，不签约。
