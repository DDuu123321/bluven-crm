# 发票自动建到 Xero：怎么接、怎么用、要会计确认什么

更新：2027-01-02

**已经开发，默认不开。** 在 Railway 填好两个变量，管理员在 CRM 里点一次连接，就开始用。没填之前一切照旧：发票由 CRM 开、由 CRM 发给客户，记账的人照着在 Xero 里再录一遍。发票本身的规则见 `docs/sales-crm-design.md` 第 10 节。

还没有连过真实的 Xero，只对着一个替身测过，见第 7 节。

---

## 1. 接上之后怎么走

1. **什么时候开不变。** 财务在这一单上开，或者尾款确认到账时由系统开。
2. **一两分钟后，Xero 里有一张同样的。** 编号、日期、客户、内容、金额和 GST 都和 CRM 的一样，订单号写在 Reference 里，还带一个回到 CRM 这一单的链接。系统的价格一行，STC 抵扣在它下面单独一行，各用各的科目和税率。
3. **先到草稿。** 默认以草稿的状态过去，财务或会计在 Xero 里看过再批准。对过几张没有问题，管理员可以改成过去就是已批准。
4. **客户只收到一份。** 仍由 CRM 发邮件和 PDF，发没发、发到哪里照旧记在订单上。Xero 里不再发。
5. **收款仍在 Xero 里照银行流水对账。** CRM 不往 Xero 里写付款，免得一笔钱记两遍。
6. **CRM 里作废，Xero 里也去掉。** 还是草稿的删除，已经批准的作废。Xero 里已经记了收款或抵扣的去不掉，CRM 停下来，写明原因，通知财务。
7. **Xero 一时连不上，不耽误客户收发票。** CRM 隔一会儿再试。发票上、发票列表上写明 Xero 里建好了没有，没建好的写明原因。

到账核实不在这里面。2026-12-14 定了定金和尾款都由人看账后确认，见 `docs/meeting-2026-12-01.md` 第 4 节。CRM 顺带显示这张发票在 Xero 里是草稿、已批准还是已付款，只供参考，不改动 CRM 里的收款。

**接上以后，CRM 里有的订单不要再在 Xero 里手工录发票**，不然同一单会有两张。已经在 Xero 里手工录过的订单，在 CRM 里开发票时把“同时建到 Xero”（Make it in Xero as well）的勾去掉。

## 2. 要准备什么

都不花钱。给自己公司用的应用从免费档开始，够用。

| # | 事项 | 谁来做 |
|---|---|---|
| 1 | 在 Xero 的开发者网站建一个只给自己公司用的应用，类型是 Web app | 公司 Xero 账的所有者。Xero 的说明写着这种应用由所有者来建，再请别人一起管 |
| 2 | 把得到的两个值填进 Railway 上 CRM 服务的 Variables，不发聊天，不发邮件 | 能进 Railway 的人 |
| 3 | 在 CRM 里点连接 | CRM 的管理员。登录 Xero 用的账号要有 Standard、Adviser 或 Administrator 的角色，并且带 Connected Apps 这项权限 |
| 4 | 答复第 4 节的问题，给出要用的科目和税率：系统的价格一组，STC 抵扣一组 | 会计 |

每一步怎么点，写在部署指南第 12 节。

## 3. 平时怎么用

**财务。** 照旧开发票，别的不用管。一单的发票卡片上多一行 Xero：

| 显示 | 意思 | 要做什么 |
|---|---|---|
| 正在建过去（On its way） | 一两分钟内会建好。连接断了、科目还没选好时停在这里，旁边写着在等什么 | 不用管 |
| 草稿、等待批准、已批准、已付款（Draft、Waiting for approval、Approved、Paid） | 已经在 Xero 里，这是它在那边的状态，每半小时看一次 | 草稿在 Xero 里批准 |
| 需要处理（Needs a look） | 建不过去，或者两边的金额不一样，旁边写着原因 | 照原因处理，再点“再试一次”（Try again） |
| 还在那边（Still there） | 这里作废或者拿掉了，Xero 里去不掉，旁边写着原因 | 同上 |
| 在 Xero 里被删了（Removed there） | 有人在 Xero 里把它删除或作废了 | 弄错了的话，点“建到 Xero”（Make it in Xero）再建一张 |

- 开发票的表格里“同时建到 Xero”默认勾着。换一张发票时，原来那张没有建过去的，默认不勾。
- 点“从 Xero 里拿掉”（Take it out of Xero），只动 Xero 里的那一张，CRM 里的发票照样有效。
- Xero 不肯重用一个编号，删掉的也不行。拿掉之后再建的那一张，编号后面会多“-2”，CRM 和 PDF 上的编号不变。
- 连接之前开的发票不会自己过去。需要的话，在那一单上点“建到 Xero”。
- 需要处理的，Invoices 页最上面列出来，工作台的“现在要办”里也有。

**管理员。** Administration → Xero：看连接是否正常，改科目、税率和发票以什么状态过去，在 Xero 里改了科目之后点“重新读取科目”（Read the accounts again）。有人在 Xero 里收回了权限，或者连接失效，管理员会收到通知，点“重新连接”（Connect again）就行；断着的时候开的发票先记下，接上以后补过去。

**同名的客户。** CRM 按名字在 Xero 里找联系人。邮箱对得上，或者那边没有邮箱而邮编对得上，就用原来那个，不改它的内容；对不上的当作另一个人，名字后面加订单号另建一个。

## 4. 要会计确认的

1. **科目和税率。** 系统的价格记哪个收入科目、用哪个 10% GST 的税率；STC 抵扣记哪个科目、用哪个不含 GST 的税率。在 CRM 的 Xero 页上选，不选好发票不会过去。
2. **一张还是两张。** 现在整单开一张，上面列出收到的定金和尾款。要不要定金、尾款各开一张。
3. **什么时候开，日期写哪天。** 现在是财务手动开，或者尾款到账那天由系统开，日期就是开的那天。公司的 GST 按哪种方式申报，这个日期合不合适。
4. **STC 抵扣的写法。** 发票先写抵扣前的含 GST 价格，减去 STC 抵扣，得出客户应付的数；GST 按抵扣前的价格算，是它的十一分之一。税务局举的例子：系统 7,700 澳元，客户把 STC 转让给安装商抵 1,000，应付 6,700，GST 是 700。请确认公司就是这样处理的。
5. **其他补贴。** 州政府的补贴是不是同样的写法。税务局的这一页只说了 STC。
6. **付款期限。** Xero 里已批准的发票都要写哪天到期。CRM 写的是安装完成后客户付尾款的最后一天；还没装的，按安装日或开票日往后算，默认 5 个工作日。
7. **发票底部写什么。** 比如执照号和保修说明。现在留空，管理员在 Company details 里填。

编号沿用 CRM 的，形如 `INV-2026-00001`，和 Xero 自己编的 `INV-0001` 这种四位数的不会重复。

## 5. 哪些事它不做

- 不改 Xero 里别人录的东西：手工录的发票、已有的联系人、付款。Xero 里有一张编号相同、但不是 CRM 建的发票时，停下来请人看。
- 不往 Xero 里写付款，不读银行流水。
- 不在 Xero 里发邮件给客户。
- 采购单、供应商账单和成本不过去。
- 只接一家公司。

## 6. 查到的

**税务局（ATO）**

- 满 1,000 澳元的发票要写明：是税务发票、卖方名称和 ABN、开票日期、卖了什么、数量和价格、GST，以及买方的名称或 ABN。
  <https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/tax-invoices/what-your-invoice-needs-to-include>
- 含 GST 超过 82.50 澳元的，客户要发票时 28 天内要给。
  <https://www.ato.gov.au/Issuetaxinvoice>
- STC 折扣按折扣前的价格算 GST。没有登记 GST 的业主转让 STC，不用另外开票。
  <https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/in-detail/gst-and-the-electricity-industry/gst-and-the-small-scale-renewable-energy-scheme>

以上来自税务局网站在搜索结果里的内容，网页本身打不开，没有逐页核对。以会计的说法为准。

**Xero**（2027-01-02 在它的开发者网站上读到的）

- 只给自己公司用的应用从免费档开始，只能连一家公司。只有 Client Credentials 这种登录方式要付费档，CRM 不用它。
  <https://developer.xero.com/single-org-app-pricing>
- 这种应用由公司账的所有者来建，所有者可以再请别人一起管。
  <https://developer.xero.com/documentation/guides/collaborators/overview>
- 来点连接的人，角色要是 Standard、Adviser 或 Administrator，并且带 Connected Apps 权限。
  <https://developer.xero.com/faq/permissions>
- 免费档每分钟最多 60 次、每天最多 1,000 次调用。建一张发票大约用 4 次。
  <https://developer.xero.com/documentation/guides/oauth2/limits/>
- 授权有两把钥匙：短的用 30 分钟，长的用 60 天；拿长的去换短的，每换一次长的也换成新的。CRM 每天至少换一次，所以不会过期。
  <https://developer.xero.com/documentation/guides/oauth2/auth-flow/>
- CRM 申请的权限：发票、联系人、读取设置（`accounting.invoices`、`accounting.contacts`、`accounting.settings.read`），以及保持连接的 `offline_access`。银行流水、工资和报表都不申请。
  <https://developer.xero.com/documentation/guides/oauth2/scopes/>
- 草稿只能删除，已批准的只能作废；记了付款的去不掉；锁账日期之前的不能改。
  <https://developer.xero.com/documentation/api/accounting/invoices>
- 删除和作废的发票，编号在 Xero 里仍然占着。它的开发文档没有写，是从用户的反馈和一家合作软件的帮助页看到的。
  <https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/44960461-invoices-reuse-invoice-number-if-voided>
  <https://support.servicem8.com/hc/en-us/articles/360004101215-Resolving-Xero-invoice-number-conflicts>

## 7. 开发这一侧

- 两个环境变量 `XERO_CLIENT_ID` 和 `XERO_CLIENT_SECRET`，都填了才开。规则和数据见设计文档第 10 节，代码在 `packages/core/src/domain/xero.ts`、`packages/core/src/services/xero.ts` 和 `packages/integrations/src/xero/`。
- 测试对着一个替身服务跑。替身按 Xero 公布的接口定义和上面这些页面写成，包括权限被收回、限速、编号被占、记了付款去不掉这几种情况。**没有连过真实的 Xero**，接上之后先用一两张测试发票走一遍：建过去、在 Xero 里看一眼金额和税、作废。
- 免费档的应用只能连一家公司，所以没有先接 Xero 的演示公司试，第一张就进公司自己的账。默认以草稿过去，草稿不计入账目，看过不对，从 CRM 里拿掉就行。
