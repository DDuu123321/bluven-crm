# 用 Xero 生成发票：怎么接，要准备什么

更新：2026-12-23

**还没有开发。** 发票现在由 CRM 自己开，做法见 `docs/sales-crm-design.md` 第 10 节。这一页写接上 Xero 之后怎么走、要准备什么、哪些事要会计先确认。

---

## 1. 现在的做法

- 一张订单一张税务发票，由 CRM 生成 PDF，按年编号，形如 `INV-2026-00001`。
- 尾款确认到账后，CRM 自动把发票用邮件发给客户，发票上写明已付清。财务也可以提前开、提前发。
- 记账的人要照着这张发票在 Xero 里再录一遍。接上 Xero，就是省掉这一步。

## 2. 接上之后怎么走

建议按下面的做法，开发前请负责人和会计看一遍：

1. **什么时候开不变。** 财务在这一单上开，或者尾款确认到账时由系统开。
2. **Xero 里自动建一张同样的。** 号码、日期、客户、内容、金额和 GST 都和 CRM 的一样，订单号写在 Reference 里。客户在 Xero 里还没有的，先建联系人。
3. **客户只收到一份。** 仍由 CRM 发邮件和 PDF，发没发、发到哪里照旧记在订单上。Xero 里不再发。
4. **收款仍在 Xero 里照银行流水对账。** CRM 不往 Xero 里写付款，免得一笔钱记两遍。
5. **CRM 里作废，Xero 里也作废。** Xero 里已经记了付款的，要先在 Xero 里处理，CRM 会写明。
6. **Xero 一时连不上，不耽误客户收发票。** CRM 过后补建。订单上写明 Xero 里建好了没有，没建好的写明原因。

到账核实不在这里面。2026-12-14 定了定金和尾款都由人看账后确认，见 `docs/meeting-2026-12-01.md` 第 4 节。接上之后，CRM 可以顺带显示 Xero 里这张发票收到了多少，要不要做另定。

## 3. 要准备什么

| # | 事项 | 谁来做 |
|---|---|---|
| 1 | 确认公司 Xero 组织的所有者是谁，同意开通接口。只有所有者能建下面这个应用 | 负责人 |
| 2 | 会计答复第 4 节的问题，并给出要用的科目和税率：销售收入一个，STC 折扣一个 | 会计 |
| 3 | 在 Xero 的开发者网站（developer.xero.com）建一个 Single Organisation App，登录方式选 Client Credentials。这种登录方式要付费档，最低的 Maker 档每月 25 澳元，含税 | Xero 组织的所有者 |
| 4 | 把得到的 client ID 和 client secret 直接填进 Railway 上 CRM 服务的 Variables，不发聊天，不发邮件。变量名等开发时定 | 能进 Railway 的人 |
| 5 | 先接 Xero 的演示公司试，对过几张发票之后再接正式的组织 | 开发者和会计 |

## 4. 要会计确认的

1. **一张还是两张。** 现在整单开一张，上面列出收到的定金和尾款。要不要定金、尾款各开一张。
2. **什么时候开，日期写哪天。** 现在是财务手动开，或者尾款到账那天由系统开，日期就是开的那天。公司的 GST 按哪种方式申报，这个日期合不合适。
3. **STC 折扣的写法。** 发票先写折扣前的含 GST 价格，减去 STC 折扣，得出客户应付的数；GST 按折扣前的价格算，是它的十一分之一。税务局举的例子：系统 7,700 澳元，客户把 STC 转让给安装商抵 1,000，应付 6,700，GST 是 700。请确认公司就是这样处理的，以及折扣这一行在 Xero 里记哪个科目、用哪个税率。
4. **其他补贴。** 州政府的补贴是不是同样的写法。税务局的这一页只说了 STC。
5. **号码。** 沿用 CRM 的号码，还是接着 Xero 里现有的号码往下编。
6. **发票底部写什么。** 比如执照号和保修说明。现在留空，管理员在 Company details 里填。

## 5. 查到的

**税务局（ATO）**

- 满 1,000 澳元的发票要写明：是税务发票、卖方名称和 ABN、开票日期、卖了什么、数量和价格、GST，以及买方的名称或 ABN。
  <https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/tax-invoices/what-your-invoice-needs-to-include>
- 含 GST 超过 82.50 澳元的，客户要发票时 28 天内要给。
  <https://www.ato.gov.au/Issuetaxinvoice>
- STC 折扣按折扣前的价格算 GST。没有登记 GST 的业主转让 STC，不用另外开票。
  <https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/in-detail/gst-and-the-electricity-industry/gst-and-the-small-scale-renewable-energy-scheme>

以上来自税务局网站在搜索结果里的内容，网页本身打不开，没有逐页核对。以会计的说法为准。

**Xero**

- 给自己公司用的接法是 Single Organisation App 加 Client Credentials，原来的 Custom Connection 不再卖。只有组织的所有者能建。
  <https://developer.xero.com/faq/custom-integration>
- 价格按月固定，不按次数。免费档没有 Client Credentials；Maker 档每月 25 澳元，每天 5,000 次调用，每月 10 GB；再往上是每月 150 澳元的 Builder 档。
  <https://developer.xero.com/single-org-app-pricing>
- 2026 年 3 月 2 日之后建的应用用新的细分权限，旧的权限 2027 年 9 月停用。细分权限的准确名称还没有查到，建应用时在页面上看。
  <https://developer.xero.com/faq/granular-scopes>
- 建发票的接口可以自带号码和 Reference；写入的请求可以带 Idempotency-Key，重试时不会建出两张；发票可以取 PDF，也可以由 Xero 发邮件。来自 Xero 公布的接口定义文件。

还没有查到、开发时在演示公司上试的：已经记了付款的发票能不能作废，STC 折扣一行用负数时 Xero 怎么算税。

## 6. 开发这一侧

- 两个环境变量，要么都填，要么都空。没填时一切照现在的做法，页面上写明没有接 Xero。
- 发票上加三样：Xero 里的编号、建好了没有、没建好的原因。后台任务每分钟补建一次，失败的隔一段时间重试，用发票的编号作 Idempotency-Key。
- 管理员的页面上从 Xero 读出科目和税率来选，不手填代码。
- 先对着替身写测试，再接演示公司，最后接正式的组织。
