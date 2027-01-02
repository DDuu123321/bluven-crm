# Bluven CRM 设计文档（销售与运营）

版本：v0.9.67
日期：2027-01-02
范围：从线索进入到尾款到账、工单关闭的全流程，以及之后的售后。销售侧到推送运营为止，运营侧从接收订单到关闭工单，售后侧从客户来信来电到问题解决。

---

## 1. 目标与边界

Bluven 是一家澳洲住宅光伏 / 储能安装商。CRM 要解决的问题：

1. 线索从 Bluven 平台和外部渠道进入，去重后进入未分派池，由主管分派给销售，销售也可以自己领。
2. 线索来源按线索从哪条渠道进来自动填好，填不出来的由销售在开始跟进（Open job）时选（见 5.1）。之后在 CRM 里完成全部跟进：邮件（Zoho）、电话记录、跟进的结果和提醒、资料归档。什么时候该再联系客户由系统算好（见 4.6）。超期不跟进先提醒，再回到未分派池。
3. 客户意向明确后在 Pylon 设计方案，报价版本自动回流到 CRM，设计里的设备型号、数量和安装地址一起带过来；方案由销售从 CRM 用邮件发给客户。
4. 客户同意了方案（签字版存进订单就算同意），订单改成等定金。客户付了定金，销售上传付款凭证，订单改成等着推送。资料齐全、并答了这一单有没有补贴之后，一键推送运营。
5. 运营对推送来的订单只有接受和拒绝两个选择。接受时核对并标记定金到账，系统自动给客户发欢迎邮件（各州可以有自己的文字），通知财务，并提醒运营申请并网。之后由运营接管：并网申请、STC 平台派单、设备从库存留用、从别的仓库调来或者订货，再送到客户家，电工，安装日期。设备到齐之后才约电工和客户，其余各项并行推进；运营用自己的邮箱在订单上和客户往来邮件。销售只读订单的进度：货、安装日期、尾款（见 11.7）。
6. 运营点 Installation done，确认要向客户要的尾款，系统自动给客户发一封信：感谢客户选择 Bluven，并请客户在期限内付清尾款。有补贴的订单提醒运营申请补贴。合规证书什么时候办好什么时候上传，不影响尾款。到期没付的尾款自动转给销售去收；销售说客户已付，由运营或财务查账。尾款到账后由运营或财务关闭工单，系统把发票自动发给客户。
7. AI 自动总结往来、抽取关键信息、整理资料，让销售和运营都能快速接手。
8. 客户写信到售后邮箱，或者在网站上填售后表单，系统自动开一张售后单，对上这位客户和他以前的订单。售后在单子里回信、记电话，该由运营或销售办的就转过去，办完关单（见 11.9）。

一张订单的终点：尾款到账，工单关闭，客户收到发票。之后客户再来找，由售后接着办。到账由人核对后标记，系统不经财务软件（Xero）或银行自己核实，只做到"通知财务"。

界面语言：英文和中文，每人自己选，见 15.2。发给客户的邮件：英文。文档与内部沟通：中文。

---

## 2. 角色与权限

| 角色 | 可见范围 | 主要操作 |
|---|---|---|
| Sales（销售） | 只看自己名下的客户 / 订单，看不到同事的；没有人负责的线索看得到，但不含电话、邮箱和街道（见第 6 节）；运营接受之后只读地看得到工单进度，看不到运营的备注、成本和订货明细（见 11.7） | 从未分派池领线索、开始跟进（线索来源没有自动填好的由他选）、跟进、记录、上传资料、记录定金、推送运营；运营接受后只读，可继续写备注和给客户写信，在 Progress 页看货到没到、哪天安装；合规证书上传后转给客户；尾款到期没付时由销售向客户收，客户说付了就在订单上点一下 |
| Manager（主管 / 经理） | 全部客户 / 订单，包括运营一侧的内容、每单成本和发票（只读），以及每单的定价（可以改） | 分派、改派、批量转移、维护线索来源列表和哪条渠道自动填哪个来源、清单和丢单原因、看全公司的工作台总览、两张报表（销售的，以及交付和回款的，见 14.2）和日志；可代销售开始跟进 |
| Ops（运营） | 只看已推送给运营的订单 | 接受（同时核对并标记定金到账）或拒绝、接受后退回销售、维护工单各项和电工名单、补传资料、写备注、连接自己的邮箱并在订单上和客户往来邮件、通知客户日期、标为安装已完成、申请补贴、上传合规证书后请销售向客户要尾款、看每单成本和发票、确认尾款并关闭工单、取消 |
| Finance（财务，独立账号） | 有定金记录的订单，只看与钱相关的部分：客户、报价、付款凭证、尾款、每单成本、发票、定价 | 收到"定金已到账""尾款已到账"的通知；录每单手填的成本；开、发、更换和作废发票；改订单编号、定每个州的下一个编号（见 4.7）；维护定价的标准数字，算每一单的价和利润；可确认尾款到账并关闭工单；处理退款；看交付和回款的报表（14.2） |
| Support（售后，界面上叫 After-sales） | 付过定金的客户，和联系过售后的客户，还在谈的要按完整的电话、邮箱或订单号查（见 11.9）；推送过运营的订单，读到的和运营一样，但不含成本和定价；还在销售手里的订单只列出一行，打不开；全部售后单 | 处理售后单：对上客户和订单、回信、记电话和上门、转给运营或某位销售、等客户、关单；登记客户打来的电话；往订单里补文件；改客户的电话和邮箱。工单上的事一律不能改 |
| Admin（管理员） | 全部 | 用户、角色、接入渠道、系统规则、运营提醒天数与客户邮件模板、发票上的公司资料；试用阶段清空数据重头测试（见 16.1） |

权限按"权限点"实现，一个用户可以同时持有多个角色（例如经理兼管理员）。
运营和售后在订单推送之前看不到它的任何内容，包括邮件；售后只看得到有这么一张订单、到了哪个阶段、是哪位销售的。运营接受之后，工单各项只有运营能改；主管和管理员只读，销售只读得到进度（见 11.7）。

---

## 3. 数据模型

### 3.1 三层结构：客户、房产、订单

```
Customer（客户，人）
 └── Property（房产，地址）
      └── Order（订单，一次销售机会；从线索进来那一刻起就是一张订单，只是阶段不同）
```

- 同一客户可以有多处房产，每处房产可以有多张订单（例如两年后加装电池）。
- 走流程、推运营、算转化率的单位都是 Order。
- 邮件和时间线挂在 Customer 上，自动关联到唯一进行中的 Order；有多张进行中订单时由销售手动打标。写到售后邮箱、还不知道是哪位客户的，先只挂在售后单上，对上客户之后整段移过去。

### 3.2 实体清单

| 实体 | 关键字段 | 说明 |
|---|---|---|
| User | name, email, roles[], isActive, deletedAt, zohoMailbox, language, emailSignature | 系统用户。deletedAt 有值就是已删除，见 15.1。language 是这个人看 CRM 用的语言，没选过为空，见 15.2。emailSignature 是本人写信时带的签名，没有为空，见第 7 节 |
| EmailAccount（连接的邮箱） | userId, address, addresses[], scope, supportAddress?, cursors | 一人一个。supportAddress 是客户找售后时写的地址：等于主地址时整个邮箱都算售后的，也可以是它的别名或者一个群组；为空的邮箱和原来一样读 |
| Customer | firstName, lastName, emails[], phones[], notes, createdFromSource | 邮箱和电话都是多值，带 isPrimary。至少有其中一样；电话可以先没有，推送运营之前要补上 |
| Property | customerId, addressLine1, suburb, state, postcode, country, propertyType, lat/lng, nmi, retailer, phase, roofType, notes | nmi（电表号）、retailer 可由 AI 从账单抽取 |
| Order | customerId, propertyId, orderNo, orderNoByHand, stage, sideState, ownerId, source, leadOriginId, leadOriginNote, externalLeadId, leadDetails(json), lostReason, onHoldUntil, pylonProjectId, siteAddress(json), openedAt, openedById, designAt, quotedAt, depositAt, pushedAt, handedOverAt, jobDoneAt, completedAt, returnCount, hasRebate, undo(json) | orderNo 以州开头、后面四位数字，形如 `WA-0043`，同时作为 Pylon 的 reference_number；orderNoByHand 表示这个编号是财务改过的，系统不再动它（见 4.7）。各个时间点就是推导阶段用的事实。undo 是安装完成或取消这一步留下的记录（放回库存的订货单行、各行从库存出的件数、关掉的提醒、撤出运营收件箱的那次提交、拦下的客户邮件），退回这一步时照它放回去，退回之后清空（见 4.5）。hasRebate 是销售在推送时答的"这一单有没有补贴"，没答过的旧订单为空。siteAddress 是关联的 Pylon 项目上的安装地址，等人确认后才写进房产（见 9.5） |
| FormerOrderNo（原来的编号） | orderId, orderNo, until | 订单换过编号时，原来的编号记在这里。搜索、客户来信和 Pylon 项目上的 reference 按它也找得到订单（见 4.7） |
| Quote | orderId, version, pylonDesignId, dcKw, storageKwh, totalCents, depositCents, currency, pdfUrl, webProposalUrl, sentAt, sentVia(email/pylon/manual), sentDocumentId, changesWantedAt, isAccepted, acceptedAt, equipment(json), createdAt | 每个 Pylon 设计版本一条；实际发给客户的文件（通常只截取报价部分）单独存为文档并关联到该版本；客户签了哪版就把哪版标为 accepted。changesWantedAt 有值表示客户看过这一版、要求改（见 4.6）。acceptedAt 是标为接受的时刻。equipment 是设计里的设备：组件编号、种类、写法和数量（见 9.5）。sentVia 为空而 sentAt 有值的，是没人标过已发送、因为客户接受了才算已发的 |
| Contract | orderId, quoteId, signedAt, documentId, source(email/pylon/upload) | 可选。客户签过字的话，签字版存在这里；不是流程里的一步 |
| Deposit | orderId, amountCents, method(bank/gateway/finance), proofDocumentId, receiptUrl, status(pending/confirmed/withdrawn), decidedBy, decidedAt | 销售记录后为 pending；运营接收订单时确认到账，变 confirmed |
| Invoice（发票） | orderId, number, status(ISSUED/VOID), issuedOn, seller(json), billToName, billToAddress, description, payableCents, rebateCents, gstCents, documentId, automatic, createdBy, voidedAt, voidedBy, voidReason | number 形如 `INV-2026-00001`，不重复。seller 是开票那一刻的公司资料，之后改公司资料不影响它。payableCents 是客户应付的含 GST 总价，rebateCents 是转让 STC 抵掉的数。收到的款不存在这里，每次写 PDF 时从订单上读。一张订单同一时间最多一张有效的，由数据库的部分唯一索引保证 |
| XeroConnection（Xero 的连接） | tenantId, tenantName, shortCode, currency, isDemo, refreshTokenEnc, accessTokenEnc, connectedAt, connectedBy, needsReconnect, lastError, accounts(json), taxRates(json), saleAccount, saleTaxType, rebateAccount, rebateTaxType, arriveAs(DRAFT/AUTHORISED) | 只有一行。两个令牌加密存放，refreshTokenEnc 空着表示已断开。accounts 和 taxRates 是从 Xero 读来的科目和税率，供管理员选（见第 10 节） |
| XeroInvoice（发票在 Xero 里的情况） | invoiceId, want(PRESENT/ABSENT), state(WAITING/DONE/STOPPED), tenantId, xeroInvoiceId, xeroNumber, xeroStatus, contactId, calledAt, attempts, nextAttemptAt, problem, doneAt | 每张发票最多一行，没有这一行的从来没打算建过去。want 是要它在还是不在，state 是办到哪一步。xeroNumber 是它在 Xero 里的编号，通常和 CRM 的一样（见第 10 节） |
| Document | orderId, propertyId?, type, scope(property/order), fileName, mimeType, sizeBytes, storagePath, sha256, uploadedBy, takenAt, expiresAt, retentionPolicy, source(upload/email/pylon/ai), opsSide, forCustomer?, forElectrician? | 同一文件同一订单内按 sha256 去重。opsSide 标记运营传的文件，销售看不到，合规证书除外（见 11.7）。后两项是这个文件在客户的页面、电工的页面上给不给看，空着的按资料类型的默认（见 11.11） |
| DocumentType（可配置） | key, label, scope, isRequiredForHandoff, retentionYears, neverAutoDelete | 管理员维护必填清单与保留期 |
| Activity（时间线） | customerId?, orderId?, requestId?, type(email_in/email_out/call/note/follow_up/stage_change/document/request/system), occurredAt, actorId, payload(json), opsSide | 所有触点一条线。follow_up 是销售点的跟进结果，payload 里记点的是哪一个、约了哪天再联系、有没有撤回（见 4.6）。opsSide 标记运营一侧的条目，销售看不到。requestId 是它所属的售后单；没有客户的条目必须属于一张没有订单的售后单，由数据库约束 |
| EmailThread / EmailMessage | threadId, customerId?, requestId?, viaWebsite, mailboxUserId, zohoMessageId, messageIdHeader, inReplyTo, references[], from, to[], cc[], subject, bodyHtml, bodyText, receivedAt, direction, attachments[], opsSide | 原文保留，附件落盘。opsSide 标记运营邮箱收发的信和系统发给客户的四封信。requestId 和没有客户时的约束同上一行。viaWebsite 表示这封信是网站替客户发来的，发件人记的是客户。贴在正文里的图片也存成一条附件，`EmailAttachment.contentId` 记正文里叫它什么，随信附上的文件这一格为空；`picturesDueAt` 有值表示正文里的图片还要去邮箱里取，`picturesTries` 记取了几次没取到 |
| Task（提醒） | orderId, assigneeId, dueAt, title, status, remindAt | 销售自己约的提醒，以及系统为几件事建的提醒；到期推通知。跟进不存成提醒，是算出来的（见 4.6） |
| Notification | userId, type, payload, readAt | 站内 + 邮件 |
| LostReason（可配置） | key, label, isActive | 丢单原因列表 |
| EmailTemplate（邮件模板） | ownerId?, name, subject, body, isActive | 写信时套用的文本。ownerId 为空的是公用的，主管维护；有值的是那个人自己的，只有本人看得到，随账号一起删（见 7.1）。系统自动发的四封信不在这里，在设置里 |
| LeadSource（接入渠道，可配置） | key, name, kind, intakeToken | 线索从哪条路进到系统：Bluven 网站、外部系统、CSV、手动。每个自动渠道一把接入密钥。界面上叫 Intake channel |
| LeadOrigin（线索来源，可配置） | key, label, isActive, sortOrder | 客户是从哪里来的：Bluven 网站、合作方、购买的线索、客户转介绍、广告、来电上门、其他。从网站进来的自动填好，其余由销售在开始跟进时选（见 5.1），合作方按它结算。界面上叫 Lead source |
| OpsJob | orderId, caStatus, caReference, caAppliedAt（并网记为已申请的时刻，期限从这天算）, stcPlatform, stcReference, installerId, installDate, installDateConfirmedAt, deliveryMode, deliveryEta, deliveredOn, deliveredAt, deliveredById, supplyTracked, listCheckDue, listCheckReason(WRITTEN/DIFFERS/ACCEPTED_AGAIN), listCheckedAt, listCheckedById, listCheckedItems(json), listCheckBefore(json), purchaseStatus, rebateAppliedAt, rebateAmountCents, rebateMethod, rebateReceivedAt, balanceAskedCents, balanceChaseAskedAt, balancePaidSaidAt, balancePaidSaidById, finalAmountCents, finalReceivedOn, finalNote | 运营接收订单时建立，一张订单一条。记录运营安排的各项和安装完成后的尾款、补贴。deliveryMode 是我们送还是电工来取，deliveryEta 是说好哪天送，deliveredOn 是哪天送到的；deliveredAt 是点“已送达”的时刻，那一步从仓库出的货带着同一个时刻，退回时照它找（见 11.8）。balanceAskedCents 是安装完成时向客户要的尾款（空表示没写金额，0 表示没有待付的），balanceChaseAskedAt 是尾款转到销售手上的时间，balancePaidSaidAt 是销售说客户已付款的时间（见第 10 节）。supplyTracked 为否的是改版前的工单，仍按手选的 purchaseStatus 显示备货；listCheckDue 表示清单要对照报价单核对，listCheckReason 是为什么：接收时从报价单写的、报价单读出来和清单不一样或者有拿不准的数、用后一次提交再次接收，核对后清空，页面的核对提示按它说要看什么；listCheckedItems 记核对清单那一刻客户接受的报价单读出来的各项，照助手存下的原样（QuoteReading 的 items，不对目录），那时还没读、读不出来或一项都没列出来的为空，订单再次接收时清空；之后读出来的和它一样的（对型号之前，助手没给型号的项借用两边合起来给同一种类、同样原话的项的那一个型号，给了不止一个的不借；两边都按当时的目录对型号再比），不再因为和清单不一样要求核对（见 11.8） |
| Installer（电工名单） | name, contact, licence, isActive | 运营维护。工单上的安装工从这里选，执照号选填。停用后不再出现在下拉里，已经选了它的工单不变 |
| Supplier（供应商名单） | name, termsDays, contact, isActive | 运营维护。termsDays 是账期天数，从下单日算。停用后新订货单不能再选 |
| Equipment（目录） | category(PANEL/INVERTER/BATTERY/OTHER), name, brand, maker, series, model, modelKey, pylonSku?, listKey?, approvedUntil?, inUse, priceCents, weightGrams, watts, usableWh, nominalWh, warrantyYears?, outputWarrantyYears?, isActive | 澳洲认证过的型号全部由系统从官方名录加（9.6），Pylon 设计里用到的也由系统加（9.5），运营可以再加自己的。一个型号一条。brand 是平时叫的厂家，maker 是名录上持证公司的全名，modelKey 是去掉空格和符号的型号，用来认同一样东西。pylonSku 是它在 Pylon 里的编号，listKey 是它在官方名录里的那一行，都不重复；approvedUntil 是认证到哪天。inUse 是公司在用的“常用型号”，界面上是一颗星。priceCents 是单价，不含 GST；weightGrams 是单件重量，用来分摊运费。watts 是光伏板和逆变器的额定功率，usableWh 和 nominalWh 是电池的可用容量和标称容量，定价页用它们算系统容量和每瓦成本。两个年限是厂家质保和性能质保。都可以空着 |
| EquipmentFile（厂家资料） | equipmentId, kind(MANUAL/WARRANTY/DATASHEET/DISPOSAL), 文件各项 | 型号的使用说明书、质保条款、产品规格书、报废处理和预期寿命。存一次，用到这个型号的每一单都拿得到（见 11.11） |
| JobEquipment（工单清单） | orderId, kind(GOODS/WORK/FEE), equipmentId?, text, source(QUOTE/MANUAL), quantity, fromStock, stockWarehouseId?, stockByHand, matchByHand, otherSupply, unitPriceCents? | 客户在报价单上买的每一项：货、施工或费用。货可以对上目录里的一条，同一工单同一型号只有一行。source 为 QUOTE 的行是从报价单写的，text 是报价单上的原话，不能改；运营加的（MANUAL）可以改。从库存留给它的货在 JobStock 里，一个地方一条；fromStock 是其中已经在架子上的件数，stockWarehouseId 是放得最多的那个仓库，这两栏只是给列表用的简写，跟着 JobStock 一起写。otherSupply 件另有来源。stockByHand 为真的行，从哪里出几件由人定；其余的行由系统自己把可用的库存留给它（见 11.8）。matchByHand 为真的行，是人说过它不是那一条，系统不再自己对目录。otherSupply 不超过 quantity；留给它的件数加 otherSupply 不超过 quantity 加上为这张工单写掉的件数，写掉的可以从库存补（数据库里只约束各数不为负、otherSupply ≤ quantity，和写掉件数有关的那一条由服务检查）。unitPriceCents 是尾款到账时固定下来的单价（见 11.8） |
| JobStock（留给工单的库存） | jobEquipmentId, quantity, 以及 warehouseId、purchaseOrderLineId、transferId 三个里恰好一个 | 为清单上的一行留了几件、在哪里：某个仓库的架子上，还是一张订货单上给库存的那一行，还是一次给库存的调货。一行可以有几条，所以一样货能从几个仓库凑，也能等路上的货。专门为这张工单订的、调的货不在这里，它们自己那一行就写着是哪张工单的（2027-01-02，见 11.8） |
| Warehouse（仓库） | name, address, states[], isActive | 运营维护。名称不分大小写不能重复。address 选填，电工自己来取货时写在他的页面上。states 是这个仓库供哪几个州的工单（如 NSW 和 ACT），一个都没有是所有地方的工单都供。原来只能选一个的那一栏 state 还在表里，不再读 |
| StockMovement（进出流水） | equipmentId, warehouseId, orderId?, reason(COUNT/RECEIVED/PASSED/MOVED_OUT/MOVED_IN/SENT/USED/LOST), quantity, counted?, document, purchaseOrderLineId?, transferId?, reversesId?, happenedOn?, note | 货每上一次架子、离开一次架子写一条，一个型号在一个仓库的数就是它这些条加起来（见 11.8）。写了不改、不删；撤回一步是再写一条相反的，reversesId 指着被撤回的那条，一条最多撤回一次。document 是单据，比如订货单号；happenedOn 是货到的那一天，由人填的才有 |
| StockTransfer（调货） | equipmentId, quantity, orderId?, fromWarehouseId, toWarehouseId?, sentOn, expectedOn?, arrivedOn?, note | 货从一个仓库到另一个仓库；toWarehouseId 为空是直接到客户家。登记那一刻离开原来的架子，标了到货才上另一边的。orderId 是为哪张工单调的，为空是给库存（见 11.8） |
| JobCost（工单的手填成本） | orderId, kind(DELIVERY/INSTALLATION/OTHER), amountCents, note | 财务手填，不含 GST |
| OrderPricing（一单的定价） | orderId, inputs(json), savedAt, savedBy | 主管或财务为这一单保存的一次计算。inputs 是算它用到的每一个数字和选择，结果不存，打开时重算。没保存过的订单没有这一行。公司的标准数字存在 Setting 里，键是 `pricing` |
| QuoteReading（报价单读取结果） | orderId, packageId, status(READ/NO_FILE/UNREADABLE/NOT_A_QUOTE), documentIds[], items(json), notes, model | 每次提交一条：助手从客户接受的报价里读出的每一项（原话、数量、种类、猜的型号）。notes 是助手要运营知道的话，也点名没读的文件。documentIds 和更早一次提交读过的完全一样时，自动读不再读，照抄那一次的结果；运营点 Read the quote 或 Read it again 时照样读 |
| PurchaseOrder（订货单） | supplierId, poNumber, quoteNumber, orderedOn, payBy, expectedOn, shipTo(WAREHOUSE/SITE), shipToWarehouseId?, paidOn, payRemindedAt, freightCents, note | 下完单之后录入。poNumber 不能重复。payBy 默认是下单日加账期。expectedOn 是供应商给的预计到货日，选填。shipTo 是送到我们的仓库还是直接送到客户家，选填 |
| PurchaseOrderLine（订货单行） | purchaseOrderId, equipmentId, quantity, unitPriceCents?, orderId?, arrivedOn, arrivedPlace(WAREHOUSE/SITE), arrivedWarehouseId?, stockSince | unitPriceCents 是这一次的进价，不含 GST，选填，空着的按目录里的单价算（见 11.8）。orderId 为空表示给库存。到货按行标记，记到了哪个仓库或现场；给库存的只能到仓库。stockSince 是为工单订的货改记为给库存的那一刻（日期和时间）：订单取消、这一行从清单上删掉、点了 Not this entry 时，还没到的和到了仓库的都改；安装完成时只改还没到的。到了现场的不改，还是那张工单的。工单在安装完成或取消时自己改的行，记的就是它安装完成或取消的那一刻。一开始就给库存的为空。撤回到货（Not arrived after all）和再标到货都不动它，没有哪一步会清掉它，也没有哪一步会把给库存的行改回给工单。安装完成的工单，这一刻早于它安装完成的那一刻才把这一行算进库存的平均运费；取消的订单，这一刻不晚于它取消的那一刻就算（见 11.8）。工单的货源状态由清单和这些行推出来，不单独存 |
| CustomerNotice | orderId, kind(WELCOME/SCHEDULE/JOB_DONE), status(PENDING/SENT/FAILED/SKIPPED), toAddress, subject, body, attempts, note, sentAt | 系统自动发给客户的邮件。正文在排队时就定稿，之后改模板不影响已排队的 |
| ServiceRequest（售后单） | requestNo, customerId?, orderId?, channel(EMAIL/PHONE/WEBSITE/PAGE/OTHER), line(SUPPORT/OPERATIONS/SALES), assigneeId?, deviceId?, state(OPEN/WAITING/CLOSED), stateAt, subject, contactName, contactEmail, contactPhone, openedAt, lastAt, closedAt?, closedById?, resolution, createdById? | requestNo 形如 `SR-2026-00001`。line 是现在由谁处理，和热线要分的三条线相同；assigneeId 只在转给销售时用。contact 三项是对方来信来电时留的，对上客户之后也保留。channel 为 PAGE 的是客户在自己的页面上写的，deviceId 是说的哪一台设备（见 11.11）。有订单就一定有客户，关了的单一定有关单时间，由数据库约束。createdById 为空的是来信自动开的 |
| Visit（上门） | orderId, kind(INSTALL/RETURN/SERVICE), requestId?, deviceId?, state(BOOKED/DONE/CANCELLED), day?, installerId?, task, agreedAt, agreedById?, takenAt, 对方要求的另一天和说明, 电工说做完了的各项, doneOn, outcome, comeBack | 去客户家的每一趟。一张工单最多一条 INSTALL，和 OpsJob 上的安装日期、电工同步；RETURN 是回去收尾，SERVICE 是售后单派的。task 是给电工看的说明（见 11.11） |
| VisitMove（改期记录） | visitId, fromDay, toDay?, reason(CUSTOMER/ELECTRICIAN/GOODS/APPROVAL/WEATHER/OTHER), note, at, by | 一次改期一条，从哪天改到哪天、为什么 |
| Formality（对外手续） | orderId, kind(EWR/METER/STATE_REBATE/REGULATOR/RETAILER/OTHER), title, party, reference, state(TODO/APPLIED/DONE/NOT_NEEDED), appliedOn, doneOn, waitDays?, note | 并网、派单平台、补贴和合规证书之外，要跟外面办的手续。一项一条 |
| InstalledDevice（已装设备） | orderId, propertyId, equipmentId?, name, category, quantity, serials[], inUseFrom, warrantyFrom, 两个质保年限, state(IN_USE/REPLACED/REMOVED), replacedById?, note | 安装完成时从工单清单写出来。逆变器和电池一台一条，同一型号的光伏板一批一条 |
| Variation（变更单） | orderId, number, askedBy(CUSTOMER/US), description, lines(json), priceCents, state(OPEN/AGREED/DECLINED/WITHDRAWN), agreedHow(PAGE/WRITING/SPOKEN), agreedName, agreedAt, documentId? | 成交之后的改动。lines 是哪几行从几件改到几件、加了什么；priceCents 是含 GST 的差价，可以是负数 |
| ShareLink（对外页面） | orderId, kind(CUSTOMER/ELECTRICIAN), visitId?, token, 打开的次数和最近一次, endedAt | 客户的进度页和电工的工单页。token 是 32 个字符的随机串，是打开它唯一需要的东西 |
| IgnoredSender（不收的发件人） | address, createdById, createdAt | 售后说"这不是客户"的地址。它写到售后邮箱的信不再开单；已经在客户资料上的地址不受影响 |
| AuditLog | actorId, action, entityType, entityId, before(json), after(json), ip, at | 只增不删 |
| PylonEvent / ZohoSyncCursor | 原始事件、游标 | 幂等与断点续传 |

### 3.3 资料的两类归属

| 归属 | 类型举例 | 第二单复用 |
|---|---|---|
| Property（房产级） | 电表箱照片、屋顶 / 安装位置照片、额外现场照片 | 可一键复用，界面标注拍摄日期 |
| Order（订单级） | 电费账单、报价 PDF、签字合同、定金凭证 | 每单必须是新的 |

文件夹在界面上按 `客户姓名 / 房产地址 / 订单号 / 文件` 展开；物理存储路径用 ID，不用姓名。

---

## 4. 订单阶段（状态机）

### 4.1 主线阶段

| 阶段 | 英文键 | 界面名称 | 进入条件 | 触发者 |
|---|---|---|---|---|
| 新线索 | NEW | New | 线索入库即为 NEW。未分派只是没有负责人（`ownerId` 为空），不是单独的阶段。分派之后、销售开始跟进之前仍是 NEW | 系统 |
| 了解需求 | FOLLOW_UP | Qualifying | 销售开始跟进（Open job），线索来源已经有了或由他选定 | 销售（主管可代开） |
| 设计方案 | DESIGN | Design | 客户意向明确：销售点"The customer wants a proposal"；或者订单关联了 Pylon 项目、有了第一个报价版本；或者方案发出去之后要改：客户要求改，或有了更新的版本还没发给客户 | 销售 / 自动 |
| 方案已发 | PROPOSAL_SENT | Proposal sent | 最新一版方案在客户手里：从 CRM 发出的邮件附带了某个报价版本的文件；或 Pylon 网页报价已发送；或销售手动标记；或客户已经接受了某一版，而那一版从来没有人标为已发送（接受了就等于已经发给过客户）。客户没回复也停在这一阶段 | 自动 / 销售 |
| 已付定金 | DEPOSIT_PAID | Deposit paid | 销售记录定金并上传付款凭证，或 Pylon 支付网关收到定金 | 销售 / Pylon |
| 已推送运营 | PUSHED | Pushed to Ops | 资料夹齐全，销售点击推送 | 销售 |
| 运营退回 | RETURNED | Returned by Ops | 运营拒绝销售推送的订单，或接受之后退回销售；原因必填（见 11.3） | 运营 |
| 运营处理中 | IN_PROGRESS | With operations | 运营接受订单，同时核对并标记定金到账 | 运营 |
| 已安装待尾款 | INSTALLED | Installed, balance due | 运营点 Installation done（安装已完成） | 运营 |
| 已完成 | COMPLETED | Completed | 尾款到账，运营或财务关闭工单 | 运营 / 财务 |

- **阶段由事实推导，不靠手工拨动。** 订单上记录各里程碑的时间（开始跟进、开始设计、方案发出、定金、推送、退回、接收、安装完成、关闭），阶段由这些事实用同一个函数算出来。事件乱序到达也不会出错，撤回定金后订单自然回到之前的阶段。
- 阶段只会因为事实变化而变化；每次变化都写时间线和操作日志。
- **开始跟进之前只是一条线索。** 没开始跟进的订单不能记电话、传资料、建报价、记定金、从 CRM 发信，也不计入任何业绩。开始跟进时线索来源必须有：按渠道自动填好的，看一眼，不对就改；没有的从列表里选（见 5.1）。可以再补一句具体是谁（哪家合作方、哪位介绍人）。线索来源之后可以更正，更正有日志。
- **"跟进中"是了解需求、设计方案、方案已发三个阶段的总称（2027-01-01）。** 阶段只说客户到了哪里；谁该动、跟进过几次、下次哪天，写在阶段旁边，规则见 4.6。原来第二个阶段就叫"跟进中"，可是发了方案、客户没回复的订单也在跟进，名字和事实对不上。数据库里这个阶段的英文键仍是 FOLLOW_UP，没有改。
- **方案发出去之前，"了解需求"和"设计方案"可以来回切。** 客户又犹豫了，销售点"Back to qualifying"回去。方案发过之后不再退回"了解需求"，不然看不出客户手里有没有方案；客户要改，就回到"设计方案"。
- **合同不是必须走的一步，但签字版有它的作用（2027-01-01）。** 记定金和推送都不等合同。客户签了字、签字版存进了订单（Signed copy）的，那一版就是客户接受的，订单不再写“等客户回复”，改成“已同意，等待付款”（4.4）；连付款凭证也在了，就写“定金已付，待推送运营”。
- **记定金不需要合同，也不需要财务确认。** 订单有多个报价版本时，记定金要选客户接受的是哪一版；只有一版时自动认定。
- 销售可编辑的阶段：NEW 到 DEPOSIT_PAID，以及 RETURNED。没开始跟进的订单（NEW）只能改客户和地址资料、加提醒、暂缓或标记丢单。PUSHED 期间等待运营，销售只读，推得太早可以撤回（见 4.5）；运营接收之后销售只读，但仍可写备注、给客户写信。
- RETURNED 之后销售处理完再推送，回到 PUSHED，`returnCount + 1`，每次拒绝或退回的原因留在订单上。
- 运营接受之后客户再来的邮件仍进时间线。进了销售邮箱的，销售和运营都能看；只进了运营邮箱的，销售看不到（见 11.7）。

### 4.2 旁路状态（sideState，与主线阶段并存）

| 状态 | 英文键 | 规则 |
|---|---|---|
| 丢单 | LOST | 客户明确拒绝时使用。原因必填（从可配置列表选），可填备注；负责销售自己或主管可以恢复（Restore）。只适用于还没有定金记录的订单。丢单即关闭，订单和资料**留档不删**，资料按保留期到期后再清理（见第 8 节） |
| 暂缓 | ON_HOLD | 必须填回访日期。到期当天系统自动解除暂缓并提醒负责销售，闲置计时从这一刻重新开始。订单在了解需求或方案已发的，跟进重新数起，当天就该联系客户（见 4.6）；在其他阶段的，生成一条提醒。推送之后不能暂缓 |
| 已取消 | CANCELLED | 用于已有定金记录之后客户反悔，带退款状态（无需退 / 待退 / 已退）。运营接收之前由销售或经理取消；接收之后由运营或经理取消，销售会收到通知；安装完成之后不能再取消。取消时还没发出的客户邮件不再发。取消留给财务的事当场通知财务（2026-12-31）：订单上还有有效的发票，通知财务去作废；订单上有定金记录而退款状态不是“待退”，通知里写明取消时标的是哪一种，定金一直没人确认到账的也写明。取消可以撤回（Take the cancellation back），见 4.5 |

### 4.3 推送前校验（资料夹）

推送按钮只有在下面几项都齐了才可用，缺哪项界面列出哪项：

- 安装地址完整。Pylon 的项目或电费账单上有地址的，推送页上这一项下面直接列出来，点“确认”就填好（见 9.5）。
- 客户的电话。只有还没有电话时才列出来，见 5.2 之三。
- 客户接受的方案：有一个报价版本被标为客户接受，并且带着发给客户的文件或 Pylon 网页报价链接。
- 定金付款凭证。
- 管理员在 DocumentType 上标了 `isRequiredForHandoff` 的资料类型，默认三项：电费账单、安装位置照片、电表箱 / 配电箱照片。
- 这一单有没有补贴：必答，有或没有。这一项在推送窗口里答，不挡推送按钮；没答就点推送会被拦下，并在这一栏下面提示。可以先存下答案不推送。推送之后运营发现答错了，可以在工单上改，改动写进时间线。

推送**不需要**签字合同，也**不需要**财务确认。定金是否真的到账，由运营在接受订单时核对并标记（见第 10 节）。

### 4.4 状态与节点（2026-12-30）

阶段存在订单上，一共十个。**状态**是从阶段和工单的现状推出来的，不另存，所以不会和实际对不上。一张订单任何时候只有一个状态，状态同时说明下一步轮到谁。2027-01-01 按业务方的意见重新分过两处：客户同意方案之后到推送运营之前，和运营接受之后到安装完成之前。

| 订单在哪 | 状态 | 下一步轮到谁 |
|---|---|---|
| 销售手里 | 新线索、了解需求、设计方案、方案已发、**已同意，等待付款**、**定金已付，待推送运营**、已推送运营、运营退回。除了加粗的两个，都和阶段同名。了解需求和方案已发补一句客户怎么样了，例如“3 天没回复 · 跟进过 1 次”；设计方案补一句做到第几版；等待付款补一句哪天同意的、问过几次；已推送运营补一句“应在哪天前接收”，过了那天标红 | 销售；了解需求、方案已发和等待付款，到下次跟进那天之前是客户，到了那天是销售（见 4.6）；已推送运营是运营 |
| 运营处理中 | 六个，按次序：**未订货** → **等待送达仓库** → **等待送达客户家** → **等待安装，未预约电工** → **等待安装，已预约电工** → **正在安装**。各是什么意思见下面 | 运营；货在路上是供应商，从自己仓库调来的、定好了送货日的不用谁动；日期问过客户、等他答复的是客户。等过了期限的，下一步回到运营 |
| 已安装 | 已安装，待尾款（客户被要过，还没到期）；尾款由销售催收；尾款待核对（销售说客户已付） | 客户；销售；运营或财务 |
| 结束 | 已完成 | 无 |
| 旁路 | 暂缓（带到哪天）、丢单、取消，排在以上所有判断之前 | 无 |

- **运营处理中的六个状态（2027-01-01）。** 原来是清单待核对、待订货、等货、货已齐待约安装、日期待确认、已约安装、到安装日了。业务方看了说不对：货在仓库里，系统却写“货已到”，像是已经送到客户家了；填了明天送货，也看不出在等送货。现在先说货在哪，再说安装约到哪一步：

  | 状态 | 什么时候是它 | 补一句什么 |
  |---|---|---|
  | 未订货 Not ordered yet | 清单还没列、还没核对，或者还有货没着落：库存不够，没订也没调 | 清单还没列；清单要照报价单核对；只是没订的不补 |
  | 等待送达仓库 On the way to the warehouse | 都有着落了，订的或者调的货还在路上，而且至少有一部分先到仓库 | 预计哪天到；供应商还没给日子；从别的仓库调来 |
  | 等待送达客户家 On the way to the customer | 路上的货全部直接送客户家；或者货已经到了仓库，还没送到客户家 | 预计哪天到；在仓库，还没安排送货；在仓库，还没定哪天送；哪天送到 |
  | 等待安装，未预约电工 To install, no electrician booked | 货已经在客户家，或者电工来仓库取，电工和日期没有都定下来 | 电工和日期都要约；还要定日子；定了哪天、还没有电工 |
  | 等待安装，已预约电工 To install, electrician booked | 电工和日期都定了 | 哪天；还没和客户确认；发邮件问过客户；哪天问的、一直没答复 |
  | 正在安装 Being installed | 到了安装那天，一直到点“安装已完成” | 约的哪天，过了那天标红 |

  - **货在仓库不等于送到了客户家。** 订的货到了仓库、或者本来就是从库存留的，状态停在“等待送达客户家”，直到有人点“已送达”，或者选了“电工来取”。怎么记见 11.8 的“送到客户家”。
  - 货没齐时，即使以前定过日期，状态仍然是货的那一步。货齐了之后，到了安装那天就是“正在安装”，不管送货有没有登记。
  - 送货没安排不拦着约电工：货齐了就可以约，和以前一样。状态说的是货在哪，“现在要办”里两件事都列着（11.2）。
- 订货单可以填预计到货日（`PurchaseOrder.expectedOn`），调货可以填哪天到（`StockTransfer.expectedOn`），路上的两个状态和销售的 Progress 页用它们。
- **货从哪来、送到哪去，决定是哪一个“等待送达”。** 订货单写了这批货送去哪个仓库还是直接送客户家（`PurchaseOrder.shipTo`、`shipToWarehouseId`），没写的当作先到仓库。一张工单的货分几批、去的地方不一样时，只要有一批先到仓库，就写“等待送达仓库”。
- **节点**七个：线索、方案、定金、交接、货、安装、尾款。订单页头用一条线依次列出，过了的带日期，正在办的高亮；下面一行写现在的状态、补充说明和轮到谁。
- **每一种等待都有期限（2027-01-01）。** 成熟的工单软件里，“在等”从来不是一个可以无限停留的地方：等谁、从哪天等起、最晚等到哪天，三样都要有。原来我们有四种等待没有尽头：推送之后等运营接收、订了货等供应商给到货日、日期邮件发出后等客户答复、并网和补贴申请之后等结果。订单停在那里是蓝色或者描边的标签，看上去一切正常，其实没有人在管。现在每一种等待配一个天数，到了天数还没等到，就带着原因回到运营的“现在要办”里，排在最前面：

  | 等的是什么 | 从哪天算 | 默认 | 过了期限 |
  |---|---|---|---|
  | 运营接收或拒绝推送来的订单 | 推送那天 | 2 个工作日 | 状态标红，写“应在哪天前接收”；运营工作台上这一行标为先办；主管总览列入需要过问 |
  | 供应商给出到货日 | 最早那张没有到货日的订货单的下单日 | 3 个工作日 | 状态标红，下一步回到运营；工单上货那一行是 Ask the supplier when the goods come |
  | 客户答复日期邮件 | 邮件发出那天 | 3 个工作日 | 状态标红，下一步回到运营；安装那一行是 Call the customer about the date |
  | 并网批复 | 记为已申请那天（`OpsJob.caAppliedAt`） | 10 个工作日 | 并网那一行是 Ask where the connection approval is；主管总览列入需要过问 |
  | 补贴到账，标准方式 | 记为已申请那天 | 20 个工作日 | 补贴那一行是 Ask where the rebate is；主管总览列入需要过问 |
  | 补贴到账，Next day 方式 | 同上 | 3 个工作日 | 同上 |
  | 其他对外手续的结果（2027-01-02） | 记为已申请那天（`Formality.appliedOn`） | 10 个工作日，每一项可以另填 | 手续那一行是 Ask where a formality stands |
  | 客户答复变更单（2027-01-02） | 变更单提出那天 | 和日期邮件共用一个天数 | 货那一行是 Ask the customer about the change |

  - 期限按工作日算，周六周日跳过，公众假期不跳过，和尾款的期限同一种算法。到期当天不算过期，第二天才算。
  - 七个天数存在运营设置里（`OperationsSettings.waits`），管理员在 Administration → Operations and customer e-mails 的 **How long a wait may last** 一栏改，每个 1 到 90。没有“不限”这个选项：这一条规则要的就是没有例外。以前存下的设置里没有这一项，读出来用默认值。
  - **已经有日子的等待不另设期限**，日子本身就是期限：订货单的预计到货日、约好的安装日、尾款的最晚付款日。其中预计到货日原来过了只是标红，运营的工单上仍然写“在等货”；现在货那一行是 Ask the supplier where the goods are，标为先办。一张工单等着几批货时，按最早该到的那一批判断过没过期，过期之后状态里写的也是那一天；没过期时照旧写最晚的那一天，因为货到齐要等它。
  - 并网和补贴不是订单的状态，它们和状态并行，所以过期不改状态标签的颜色，只改工单上那一行的灯，并在主管总览里单独列出原因。
  - 并网从“已申请”改回“未申请”，申请日清掉；批下来之后申请日保留。升级时已经是“已申请”的工单，申请日取这张工单最后一次改动的时刻，这是它最晚可能申请的时间，所以不会有工单一升级就被算成过期得比实际早。
  - 过期不发通知也不发邮件。它出现在工作台、列表和工单页上，和安装日过期、尾款过期是同一种表示。通知见 11.5。
  - 红色的状态标签，鼠标停在上面会写出原因（`OrderStatus.overdue`），主管总览里“需要过问”每一行的标题就是这一句。
  - 规则：天数和说明在 `packages/core/src/domain/waits.ts`；每张工单各种等待的起止日由 `jobWaits`（`services/operations.ts`）算，订单页、工作台、销售的 Progress 页和主管总览用的是同一个函数，所以同一个等待在哪里看都是同一天过期。
- **状态的颜色（2027-01-01）。** 原来的规则是按“轮到谁”上色：过了日子是红的，轮到公司里的人是蓝的，等外面的人是灰的。结果一张清单里按计划进行的订单几乎都是蓝的，新线索和等着约电工的工单看上去一样，颜色没有告诉人任何事。现在颜色说的是订单在线上的哪一段，填法说的是轮到谁，红色只留给出了岔子的：

  | 订单往哪个节点走 | 颜色 | 状态 |
  |---|---|---|
  | 方案 | 紫 | 新线索（整块紫色，字是白的）、了解需求、设计方案 |
  | 定金 | 紫红 | 方案已发、已同意等待付款 |
  | 交接 | 蓝 | 定金已付待推送运营、已推送运营 |
  | 货 | 青 | 未订货、等待送达仓库、等待送达客户家 |
  | 安装 | 黄绿 | 等待安装（未预约电工、已预约电工）、正在安装 |
  | 尾款 | 金 | 已安装待尾款、尾款由销售催收、尾款待核对 |

  - **填法。** 轮到公司里的人（销售、运营、运营或财务）办的，标签是浅色底、实心圆点；在等客户、供应商或者等约好的那一天的，是白底描边、空心圆点。新线索是唯一整块上色的：还没有人接手，第一次回复越早越好。
  - **红色不分节点。** 定好的日子过了、一种等待过了期限（见上一条），或者被运营退回，标签是红的，节点线上正在办的那一步也是红的。丢单和取消原来也是红的，现在是灰的：它们已经结束，不需要谁去办。
  - **线外的。** 已完成是绿色带勾；暂缓是灰色描边，还会回来；丢单和取消是灰色实心。
  - **同一个颜色出现的地方。** 工作台那排数字每一格的圆点、看板每一列的列头、订单列表上按阶段筛选的那排按钮、订单页节点线上正在办的那一步。数字和列头同时就是图例，不另外画。只知道阶段、不知道状态的地方（阶段标签）用同一套颜色，运营处理中用货的颜色。
  - 黄色和橙色没有用作节点的颜色：它们在这套界面里已经表示“要办”，和红色也太近。安装用黄绿、尾款用金色，是离“要办”的琥珀色和“已办妥”的绿色都分得开的两种。深色主题里这几种颜色另配了一套明度（`globals.css`）。工作台上售后单的标记原来是紫色带点，和方案的颜色撞了，改成灰色带耳机图标。
  - 规则在 `apps/web/src/components/status.tsx`：节点到颜色一张表（`MILESTONE_HUE`），标签怎么画一个函数（`lookOf`）。颜色只是画法，状态本身的规则没有动。
- **用在哪（2026-12-31 起各角色一致）。** 凡是说一张订单到了哪一步的地方，都用这一个状态，谁看都是同一句话：
  - 列表：销售的订单列表（Status 列，每行带补充说明和“下一步”）、运营列表的 Being arranged 和 Installed, balance due 两栏、财务的 Balances due，以及工作台上列订单的各侧（14.1）。
  - 订单页：销售的订单页、运营的工单页、财务的订单页、售后的订单页，页头都是同一个状态，下面是同一条节点线。
  - 只是提到某张订单的地方：Costs、Invoices、Pricing 的 Every order、客户列表、客户页、售后单上的客户卡片、销售订单页上这位客户的其他订单、定金页。
- **销售订单页最上面的卡片（2026-12-31）。** 订单到了哪一步和接下来该办什么，写在同一张卡片上，页面上只有这一处说“下一步”。上半部分是节点线和“现在”那一行；下一步在销售自己手里时，下半部分带底色，写着该办的事和办这件事的按钮，按钮是页面上最显眼的那个：
  - 新线索：Open this job 的表单（看一眼或选定线索来源，开始跟进）。
  - 了解需求、方案已发：下次什么时候联系客户，下面一排是联系的结果，点一下就记下（2027-01-01，见 4.6）。
  - 客户同意了（2027-01-01）：整张卡片换掉，不再排那一排联系结果。写着客户哪天同意的，和“付了就把定金连同凭证记下来，订单就能推送给运营”，右边的按钮是“登记定金”（Record the deposit）；下面一句说哪天还没付就去问一声。其他情况（问过了还没付、换个日子再问、又要改方案、过一阵再说、不做了）收进一个菜单“其他情况”（Something else happened）。签字版存进订单、或者那一版被标为客户接受，都算同意，不用谁再点“同意了”。
  - 定金付了（2027-01-01）：资料齐的写“定金已付，资料齐了。核对一下，就可以推送给运营”，按钮是“推送给运营”；不齐的写还缺哪几项，按钮是“补齐资料”。缺什么用的是推送页同一张检查清单（`getHandoffChecklist`），所以两处不会不一样。
  - 设计方案：一句话说明怎么往下走，右边是那一步的按钮（Design and proposal）。句子来自 `STAGE_HINT`，写的是该做什么，不只是现在是什么。客户要改方案时，写着他要改什么。
  - 自己约的提醒到了日子，也列在这张卡片上，点 Done 勾掉。
  - 尾款转到了销售手里：The balance is with you to collect，写明金额和日期，按钮是 Write to the customer 和 The customer says it is paid。底色是黄的。
  - 其他情况下一步不在销售手里，卡片没有下半部分；被运营退回、已推送、运营处理中、暂缓、丢单、取消各有一条说明，排在卡片下面。
  - 页头（2027-01-01 改）：客户名字后面是订单号和状态，下面一行写地址、负责销售和线索来源。改派、线索来源、暂缓、标记丢单、取消订单是不常用的操作，收进页头右边的 More，不和下一步抢位置。只在当下用得上的留在外面：没人领的线索是 Assign 和认领，暂缓中的是 Take off hold，丢单的是 Restore，取消的是 Take the cancellation back。
- **订单页上的资料只列填了的（2026-12-31）。** Overview 页的客户、房产、询价三张卡片不再给没填的字段各留一行，填了的照常一行一项，没填的在最下面用一行小字列出名字（Not filled in: …），既不占地方，也看得出还能问客户什么。还没写过的 AI 总结只占一行，写了之后才展开。
- **打不开订单页的人只看到阶段。** 状态里带着货、安装日期和尾款的情况，这些随订单页一起开放。所以在客户名下的订单里，看的人打不开的那几张不显示状态，仍然只显示阶段：售后看到一张还在销售手里的订单，只知道它在谈，不知道谈到哪。报表（14.2）按阶段统计，不变。
- 销售的默认列表（With sales）除了还没交给运营的订单，也包含尾款在销售手上、销售还没说已付的订单，并多一个筛选“待收尾款”（Balance to collect）。

### 4.5 每一步都能退回（2026-12-31）

点错了订单，或者点错了按钮，都要退得回去。原则四条：

- **每一步有它的反向一步**，给走这一步的人，放在显示这一步结果的地方。
- **退回的是这一步在 CRM 里改动的东西**：阶段、提醒、定金的确认、留的货、要发的邮件。已经离开 CRM 的收不回，例如客户已经收到的邮件；这时结果里写明。
- **跟着一步自动发给客户的邮件等 10 分钟再发**（欢迎信、感谢并要尾款的信），这 10 分钟里退回，邮件就不发了。
- **只有后面的一步已经踩在它上面时才不能退**，这时提示先退哪一步。每次退回都写时间线和操作日志，相关的人收到通知。

| 走的一步 | 退回 | 谁、在哪 | 退回之后 | 不能退的时候 |
|---|---|---|---|---|
| 销售推送运营 | Withdraw the push | 负责销售或主管，订单的 Handoff 页 | 这次提交标为 Withdrawn，订单回到推送之前的阶段（已付定金，或运营退回并重新打开那条提醒），运营收到通知，订单离开运营的待接收 | 运营已经接受：请运营退回销售 |
| 运营拒绝，或接受之后退回销售 | Take the refusal back / Take the return back | 运营，工单页顶上那条说明里 | 提交回到待接收，或回到已接受、工单照旧；销售名下那条提醒取消，退回次数减一，销售和主管收到通知。回到已接受的工单重新由系统留货 | 销售已经再次推送（去处理新的那次提交），或推送后又撤回了（等销售再推） |
| 运营接受订单 | Not accepted after all | 运营，工单页页头的 More 里 | 提交回到待接收；这次接受确认的定金回到待确认，财务收到通知；还没发出的欢迎信不发，下次接受时另写一封。工单上已经安排的各项保留 | 已经点了安装已完成：先退回“安装已完成”这一步。发票上算着这次接受确认的定金：请财务先把发票作废。定金是以前那次接受确认的，发票不碍事，照常能退 |
| 运营点 Installation done（安装已完成） | Not done after all（安装还没完成） | 运营，工单页页头的 More 里 | 工单回到运营处理中；向客户要的尾款、催款的提醒都撤掉；还没发出的感谢信不发；货回到工单名下（见 11.8） | 尾款已经记到账：先撤回到账（Take the payment back） |
| 取消订单 | Take the cancellation back | 能取消它的人：运营接受之前是负责销售或主管，之后是运营或主管。销售的订单页和运营的工单页都有 | 订单回到取消前的阶段；取消时关掉的提醒重新打开；从运营收件箱撤出的提交放回去；货回到工单名下；取消时正要发给客户、被拦下的邮件重新排上，10 分钟后发出；标为待退的定金不用退了，财务收到通知 | 定金已经标为已退：财务先改回待退 |
| 财务标记定金已退 | Not refunded after all | 财务，Payments → Refunds to pay 下面的 Refunded 一栏，列最近标为已退的 10 笔 | 回到待退，重新出现在 Refunds to pay | 无 |
| 标记丢单 | Restore | 负责销售或主管，订单页 | 订单重新打开，闲置计时重新开始 | 无 |
| 联系客户之后点的结果（没联系上、还在考虑、要改方案、同意了等） | Take it back | 负责销售或主管，订单页最上面的卡片，“上次记的”那一行 | 那条记录留在时间线上，注明 taken back；次数、阶段、下次的日子回到点之前。点的是“要改方案”的，订单回到方案已发 | 之后又记了别的：先撤回后面那条。客户要的改动已经发出新的一版 |
| 提醒点了 Done | Open it again | 负责销售或主管，订单页的提醒卡 | 提醒回到未完成，归订单现在的负责人，时间线记一笔 | 系统自己建、自己关的提醒不能手动打开：收尾款的随到账关、随撤销到账开；被运营退回的随重新推送关、随撤回推送开；闲置提醒和定金那两类随事情办了而关 |
| 运营点核对好了（The list is right） | Not checked after all | 运营，工单的货这一栏底下，写着哪天谁核对的那一行旁边 | 清单回到待核对，原因和点之前一样（照报价单新列的、和报价单不一样、再次接受），上一次核对的时间和人也恢复。这期间已经留的库存、已经订的货、已经约的电工和日期都保留；核对之前不再给这张工单留货、订货或约人 | 工单已经安装完成：先退回“安装已完成”这一步 |
| 运营点设备已送达（Delivered） | Not delivered after all | 运营，概览里“送到客户家”那一行 | 从仓库出去的货回到架上，仍然留给这张工单；状态回到等待送达客户家，原来定的送货日留着 | 工单已经安装完成：先退回“安装已完成”这一步。仓库已停用：先重新启用 |
| 从别的仓库调货（Send them on their way） | Not sent after all | 运营，货分页右边“订货和调货”那张卡，和 Stock 页的“调货，在路上” | 这条调货删掉，货回到原来的仓库，是可用的；它是为哪张工单调的、或者已经留给了哪几张工单，那几张又缺这几件，可用的照常由系统留给等货的工单 | 已经标了到货：先点 Not arrived after all。原来的仓库已停用：先重新启用 |
| 调的货标了到货（Arrived） | Not arrived after all | 同上 | 货又在路上；给库存的、到了之后留给了工单的，改成在路上、仍留给那几张 | 到了之后又从那个仓库送走了；为工单调的，工单已经安装完成或取消 |
| 运营记一部分货已经先送到客户家（Some went to the customer already） | Not with the customer after all | 运营，货分页最下面折叠的 Records of the goods 里，每条记录旁边 | 进出流水多一条相反的，货回到那个仓库的账上，仍然留给这张工单 | 工单已经安装完成：先退回“安装已完成”这一步。仓库已停用：先重新启用 |
| 运营记货损坏或丢失（Damaged or lost） | Not lost after all | 同上 | 进出流水多一条相反的，货回到账上并留给工单，工单不用再补这几件。为补它们从库存多留的放回可用，路上的先放，再放还在架上的，马上分给等货的工单；为补它们订的货不动 | 同上 |
| 销售把报价标为已发（Mark as sent） | Not sent after all | 负责销售或主管，Proposal & deposit 页报价那一行 | 这一版回到未发，可以再改、再删、再标；订单上没有别的已发版本时，离开方案已发阶段。标的时候附上的文件留着，可以再换 | 这一版是从 CRM 用邮件发出去的，或者 Pylon 报告已发、已签：发出去的不能退，按钮也不出现。这一版已标为客户接受，或有这一版的签字件：先退那一步 |
| 销售标客户接受了某一版（Customer accepted） | Customer has not accepted | 同上 | 没有哪一版算作已接受，订单从“已同意，等待付款”回到方案已发。这一版从来没有人标为已发送、是因为客户接受才算已发的，已发一起收回，订单回到设计方案（2027-01-01）。客户接受的其实是另一版时，直接在那一版上点 Customer accepted | 已有定金记录，或有这一版的签字件：先撤回定金、删除签字件 |

- 这张表之外原来就能退的：定金记录的撤回、尾款到账的更正和撤回（第 10 节）、到货标错的撤回（11.8）、补贴已申请和已到账的撤回、暂缓的解除。工单之间转的货（11.8），从对方那里转回来就是退回，转的时候对换过的也一起换回来。
- **被一步退回带走的邮件不能再点 Send again。** 这一步重新走的时候系统另写一封，按当时的资料和模板。订单的 Email 页上，这封邮件显示 Not sent 和原因。
- 已经发出的邮件收不回。退回接受或安装完成时，结果和时间线上写明客户已经收到了哪一封，由运营自己和客户说明。
- 退回推送、拒绝、接受，都按最后一次没有被撤回的提交来算订单现在的阶段。撤回的提交留在 Handoff 页的记录里，写着谁在什么时候撤回的。
- 接受被撤回之后再接受同一次提交：工单清单保持原样，不用重新核对，因为它就是照这次提交的报价单列的；接受之前的页面上也这样写。中间销售撤回过推送又推了一次的，是新的一次提交，清单照旧标为要重新核对（见 11.3）。是不是同一次提交，看操作日志里这次提交有没有被接受过。
- 取消时订单上还有一次没决定的提交、而更早的一次是被运营拒绝的：取消之后订单显示运营退回（原先显示已付定金）。
- **盘点不改写。** 一步和它的退回之间盘点过那个货架的，盘点是按那一步之后的账点的，退回之后账上的数就和架上的对不上。系统不去改盘点记录，而是在结果和时间线上写明哪个仓库的什么货要重新盘点：“安装已完成”点错之后退回（Counted since the job was marked done, to be counted again: …）、设备已送达、一部分先送到客户家和 Damaged or lost 的撤回（… was counted since they were said to have left: count them there again.）都这样。取消的撤回不涉及：取消不从架上销货。
- **一键按钮被拒绝时说出是哪一条。** 以前有些按钮被拒绝时只显示“请更正标出的栏目”，而按钮没有栏目可改。现在直接显示那一条的原因，例如页面过期时点 Take 2 from Main warehouse，显示 None are free at Main warehouse.
- 没有反向一步、也不打算做的：Remove this purchase order（没付款、没到货的订货单，确认后删除，错了重新录）；安装完成时记的 Used 出库记录（跟着“安装已完成”一起退，不单条退）。

### 4.6 跟进客户（2027-01-01）

业务方的意见有两条。一是阶段的名字不对：第二个阶段叫“跟进中”，可是方案发出去、客户一直没回复的订单也在跟进，却不叫这个名字。二是“待办”看不懂：页面常年是空的，而订单上写着“下一步：销售”。两条是同一个毛病：阶段把“客户到了哪里”和“我们在跟进”混在一起，而什么时候该再联系客户，只有销售自己记得建一条待办时系统才知道。

现在分开。阶段只说客户到了哪里；跟进过几次、下次哪天、该谁动，由系统从时间线上的事实算出来，写在阶段旁边。不用任何人建待办，也没有单独的待办页。

**三步。** 总称“跟进中”，订单列表上是一组：

| 阶段 | 意思 | 什么时候离开 |
|---|---|---|
| 了解需求 | 联系客户，要账单和照片，弄清要不要方案 | 客户想要方案 |
| 设计方案 | 正在做方案；客户看过要改也回到这里，写明第几版 | 方案发出去 |
| 方案已发 | 最新一版在客户手里，没回复也停在这里 | 付定金，或者客户要改 |

**下次哪天。** 按下面的次序问，先碰到哪条算哪条：

1. 客户来了信，或者来电没接到，而且还没人回：马上该回复，写 Answer the customer 或 Call the customer back。
2. 销售点结果时选了日子，或者点 Another day 换了日子：那一天。
3. 暂缓到期、手动解除暂缓，或者丢单恢复之后还没联系过：当天。暂缓或丢单当天就改回来的算点错了，次数接着原来的数。
4. 联系过：上次联系之后 3 个工作日。
5. 还没联系过：刚开始跟进的当天；方案发出后 2 个工作日。

订单中途换了销售的，接手那天之前的日子不算他的，改为接手那天。到了那天，订单进“现在要办”，写着第几次跟进（Follow-up 1）；过了那天标为先办，写明原来是哪天。

**什么算一次。** 点一下结果就算一次。时间线上记的电话、见面、短信和从 CRM 发给客户的信也算，一天最多一次；方案发出当天的不算，那是发方案的一部分。同一天先记了电话再点结果，是同一次。客户来信来电之后第一次联系是答复，不算跟进，次数从这里重新数。在了解需求这一步，和客户说上话了，没联系上的次数也重新数。

**点一下结果。** 订单页最上面的卡片写着下次哪天，下面一排就是联系的结果，每个按钮的第二行写明点了会怎样：

| 按钮 | 在哪一步 | 点了之后 |
|---|---|---|
| Could not reach them 没联系上 | 了解需求、方案已发 | 次数加一，3 个工作日后再跟进 |
| Spoke, will talk again 联系上了，再约 | 了解需求 | 可以写客户说了什么，选下次的日子 |
| Still thinking 还在考虑 | 方案已发 | 同上，次数加一 |
| Wants changes 要改方案 | 方案已发 | 写要改什么，订单回到设计方案，那里一直看得到这句话 |
| Not now, later 过一阵再说 | 两步都有 | 暂缓到选的那天 |
| Not going ahead 不做了 | 两步都有 | 丢单，选原因 |
| The customer wants a proposal 客户想要方案 | 了解需求 | 进设计方案 |
| Said yes 同意了 | 方案已发 | 订单改成“已同意，等待付款”，页面直接到登记定金的地方。这一排按钮从此收起，换成“登记定金”（4.4） |

点错了，“上次记的”那一行有 Take it back（4.5）。自己选的日子最早是明天，最晚到主管被提醒的前一天（默认 7 天内）；要等更久的用暂缓，那才会自己回来。

**客户同意了之后（2027-01-01）。** 三件事都算同意，效果一样：销售点了“同意了”；某一版被标为客户接受；签字版存进了订单（在 Pylon 网页上签的也算）。业务方测试时把客户签回来的合同存进去了，页面上还在问“客户怎么回复”，因为原来只有第一件算数。同意之后客户不再按方案跟进，问的是定金：从同意那天起按同样的天数算哪天该去问一声，次数从头数，问过的写在状态旁边。客户又改了主意，在“其他情况”里选“又要改方案”“过一阵再说”或“不做了”。点错了照样一步退回：“同意了”用“上次记的”那一行的撤回，标为接受的用 Customer has not accepted，签字版删掉那份文件。

**到头要决定。** 跟进 3 次还没有结果，下一次的日子到了，写的就不是再跟进一次，而是 Decide how to go on：继续跟进（再数 3 次）、暂缓，还是丢单，由销售定。点继续跟进，日子不变，那天办的是下一次跟进。系统不替人丢单，也不自动给客户发催促的信：发哪封信由销售决定，模板“报价跟进”手动发，发了算一次。

**客户要改方案。** 订单回到设计方案，写着要做第几版。新的一版从 Pylon 来，发出去就回到方案已发，日子重新数。只换了板子的位置、尺寸和价格都没变时，Pylon 和 CRM 都看不出有新的一版，这时点 The changed proposal is sent，按上一版的数字记一版，算现在发出。方案发出之后又来了更新的版本、还没发给客户的，订单也回到设计方案；客户已经接受了手里那一版的除外。

**在别处怎么看。**

- 状态旁边的补充说明：Not contacted yet、Contacted 2 times · no answer yet、Just sent, waiting for an answer、No answer for 3 days · followed up once、Still thinking、Said yes on 3 Jan 2027 · followed up once 等。到日子之前算等客户，标签是描边的；到了日子轮到销售，是实心的。
- 订单列表的“下一步”一列写要做什么、哪天做；“今天该跟进”（To follow up today）只列今天要办的。规则和工作台同一个函数（`nextStep`），所以两处不会不一样。
- 每个工作日早上 8 点到 10 点之间给每位销售一条站内通知：今天有几张要跟进，点进去就是那个列表。不发邮件。
- 闲置的规则照旧（第 6 节），只有一处不同：下次跟进的日子还没到，就不提醒销售说闲置了。

**天数和次数可以改。** 管理员在 Administration → Rules 的 Following customers up 一栏改三个数：方案发出后几个工作日第一次跟进（默认 2）、之后每几个工作日一次（默认 3）、几次没有结果就要决定（默认 3）。

**怎么做的。** 点的结果是时间线上的一条（`Activity.type = FOLLOW_UP`），客户要改的是哪一版记在 `Quote.changesWantedAt`；迁移只加了这两样。其余都是读的时候算的，所以原来就在的订单一升级就有自己的日子，撤回一步、补记一个电话，日子跟着变。规则在 `packages/core/src/domain/followups.ts`，记录和撤回在 `services/followups.ts`。

### 4.7 订单编号（2027-01-02）

业务方定的写法：州在前面，后面是四位数字，例如 `WA-0043`；财务可以改，好和公司已经编到的号接上。

**怎么编。**

- 每个州各自往下数，第 1 万张以后变成五位。线索进来时就给，之后所有页面、邮件和发票都用它。
- 州取自房产的州，没填州就按邮编算。两样都没有的先编成 `AU-0001` 这样的号，AU 表示还不知道在哪个州。
- **订单还在销售手里时，编号跟着地址走**：填上地址，或者改成另一个州的地址，就换成那个州的下一个编号，时间线和操作日志各记一条。推送给运营之后不再自己变，因为运营和客户已经在用这个号了。财务改过的编号，系统不再动。
- 一个编号给过一张订单，就不会自动再给另一张，所以改过地址的州里会空出一个号。

**原来的编号一直认得。** 换下来的编号记在 `FormerOrderNo` 里：搜索、操作日志的筛选、售后查客户、客户来信里写的订单号、Pylon 项目上的 reference，按新旧编号都找得到订单，写成 `wa43`、`WA 0043` 也认。四个订单页的页头写着 Earlier number。已经发出的邮件和发票上还是当时的编号；发票在收到付款后重新写成 PDF 时，用的是那时的编号。

**财务的一页 Order numbers**（`/finance/numbers`，权限 `finance.numbers`，只有财务有，主管也没有）：

- **The next number of each state**：每个州（和 AU）一格，填下一个编号，可以只填数字。公司用过的号到 WA-0043，这里就填 44。已经有订单用着或用过的自动跳过；填得比已有的小，就先把空着的用掉。格子下面写着目前最大的编号。
- **旧编号统一换。** 2027-01-02 之前的订单编号形如 `BLV-2026-00123`。升级不改它们；还有这样的订单时，这一页有一栏提示和一个按钮，按一下从最早的一张开始，依次换成所在州的下一个编号。要先把上面一栏填好再按。没有一键退回，但每一张都可以单独改，包括改回旧编号。
- **全部订单的编号**：按编号、姓名或区搜索，按开头筛选，每一行可以改。改的时候检查写法和有没有被别的订单占用；填它以前用过的编号就是改回去。这张表没有电话、邮箱和街道，还没有定金的订单财务只改得了编号，打不开。
- 同一个窗口也在财务那一页订单的页头。

**和 Pylon 的关系。** 公司以前在 Pylon 里也用 `WA-0043` 这种写法给项目编号，所以一个编号可能同时在 CRM 的一张新订单上，和 Pylon 里另一位客户的老项目上。CRM 按编号认领项目之前，先拿项目上的姓名、电话、邮箱和地址跟订单对：有一样对得上就是同一位客户；有东西可比而一样都对不上，就不关联，它的签字、付款和设计都不会进这张订单，并通知主管一次。确实是同一单的（比如项目用的是家人的名字），在订单上手动关联，之前搁下的事件会补上。编号在 CRM 里改了，Pylon 项目上的 reference 不会跟着改，因为 CRM 对 Pylon 只读不写；靠原来的编号照样对得上。

**怎么做的。** 规则在 `packages/core/src/domain/order-number.ts`，给号、跟着地址换号、财务的几步在 `services/order-numbers.ts`，和 Pylon 客户的比对在 `packages/integrations/src/pylon/whose.ts`。计数在 `Counter` 里，每个州一行（`orderNo:WA`），清空数据时不清。迁移 `20270102118000_order_numbers_by_state` 只加一列 `Order.orderNoByHand` 和一张表 `FormerOrderNo`。

---

## 5. 线索进入与去重

### 5.1 来源

1. Bluven 网站：CRM 的后台任务每分钟从网站后台取一次新线索（见 5.2 之一）。在网站聊天里只留了邮箱的，从网站发的通知信里取（见 5.2 之三）。网站都不用改。
2. 外部渠道：CRM 的接收接口（每个渠道一把密钥，见 5.2 之二），或经理上传 CSV。
3. 手动新建。

每条线索都带着它的**接入渠道**（`source`，界面上叫 Intake channel）：线索是从哪条路进到系统里的。它由系统自动记下，报表里有一张按渠道统计的表。

**线索来源**（Lead source）是另一回事：客户是从哪里知道 Bluven 的，例如合作方、购买的线索、客户转介绍、广告。合作方按它结算，报表另有一张按线索来源统计的表，所以每张开始跟进的订单都要有，可以再补一句具体是谁。列表由主管在 Administration → Lead sources 维护，默认七项：Bluven website、Partner、Purchased lead、Referral from a customer、Advertising、Called or walked in、Other / not known。停用的来源不再出现在选项里，已经用了它的订单保持不变。

**线索来源能由渠道说明的，自动填好（2027-01-02）。** 原来每张单都要销售选，业务方指出：网站直接转进来的，系统本来就认得出，只有手动添加的才应该选。现在线索一进来就按下面的规则填：

| 从哪里进来 | 自动填的线索来源（默认） |
|---|---|
| Bluven 网站：报价表、免费评估、网站聊天 | Bluven website |
| Bluven 网站上合作方录入的客户（`sourceDetail` 为 `website/partner`） | Partner。网站没有把合作方的名字传过来，开始跟进时多一栏 Which partner 请销售补上，不补也能开始 |
| 手动录入、CSV 导入、其他外部系统 | 不填，由销售选 |

- **规则由公司自己改。** Administration → Lead sources 下面一栏 Filled in by itself，每条渠道一行，选一个来源，或者选 The salesperson chooses。主管和管理员能改，改动记在操作日志里（`lead_origin.rules`）。从改的那一刻起算：之后进来的，和现在还没有来源的线索。已经有来源的订单不动。选的来源后来被停用了，等于没有设。
- **页面上。** 已经知道的只显示出来，旁边一个 Change；不知道的才是下拉框，并且必选。未分派池里也写着。
- **填错了在哪里改。** 开始跟进之前在同一个地方点 Change；之后在订单页头的 More 里点 Lead source。
- 规则存在设置 `leadOriginRules` 里，没有改数据库结构；代码在 `packages/core/src/services/origins.ts`。

**自有系统与外部系统。** 来源分两类：Bluven 网站是自有系统；管理员为别的公司的系统新建的来源是外部系统。外部系统只能送线索进来：不能用 `dryRun` 和 `backfill`；它送来的线索与已有客户重复时，只被告知"重复"，拿不到订单号，其内容进时间线但不改动已有客户的联系方式。

### 5.2 线索怎么进来

**之一：从 Bluven 网站取（上线用这个）。** 网站后台（地址待和网站一侧确认，见 `docs/deployment-guide.md` 第 4 节）本来就为 CRM 预留了 `GET /api/crm/leads?since=<时间>`，用共享密钥认证，返回询价和评估问卷两类线索。CRM 的 worker 每分钟取一次：

- 记住上次取到的位置，从那里接着取；一次取不完（每类每次最多 200 条）就连续取到取完。
- 每条线索带网站给的 `externalId`（`quote:<编号>` / `assessment:<编号>`），同一条只入库一次。
- 接通之前就存在的线索默认不取。设了 `BLUVEN_LEADS_SINCE` 则把那之后的旧线索作为历史数据带进来。
- 网站自己保存着全部线索，所以 CRM 停机期间不丢单，恢复后自动补上。
- 进不来的线索（例如电话不合规则）通知经理并写审计日志；连续 5 次取不到通知管理员；连接状态显示在 Administration → Intake channels。
- 网站接口目前只输出联系方式、地址和感兴趣的产品。网站加上其余字段后 CRM 会自动读取，不需要改 CRM。

**之二：接收接口（外部系统用，网站也可改用它主动推送）。** CRM 的接收接口与 Bluven 现有的线索导入接口**同构**：同样的请求体、同样的字段枚举、同样的返回格式，多一个 `externalId`。两种方式的完整说明见 `docs/bluven-lead-forwarding-spec.md`，以下为接收接口的摘要。

```
POST /api/intake/leads
Authorization: Bearer <该来源的接入密钥>
Content-Type: application/json

{
  "leads": [
    {
      "externalId": "1042",
      "firstName": "Jane", "lastName": "Smith",
      "phone": "0412 345 678", "email": "jane@example.com",
      "address": "12 Sample St", "suburb": "Parramatta", "state": "NSW", "postcode": "2150",
      "propertyType": "House",
      "components": ["Solar", "Battery"], "systemKw": 6.6, "batteryKwh": 10, "monthlyBill": 350,
      "timeline": "1-month", "bestTime": "afternoon",
      "notes": "...", "householdSize": "4", "goals": ["Lower my bills"], "productPreference": "Tesla Powerwall 3"
    }
  ]
}
```

返回（完整定义以规范文档为准）：

```
{ "received": 1, "created": 1, "alreadyReceived": 0, "duplicates": 0, "failed": 0,
  "results": [ { "index": 0, "ok": true, "status": "created", "id": "ord_01H...", "orderNo": "NSW-0123" } ] }
```

- 必填：`firstName`、`phone`。校验规则与 Bluven 文档一致（州代码、邮编、枚举值严格匹配）。
- 限制与 Bluven 一致：每批 1–200 条、100 KB、每分钟 30 次；逐批顺序发送。
- 幂等：同一来源 + 同一 `externalId` 重复推送不会建第二条，返回原 id。
- 接口对已知来源做密钥校验，密钥只放服务端；请求体边读边限长。
- 一行出错只影响这一行：校验不过的行、数据库存不下的行都单独报告，其余照常入库。控制字符和残缺的表情符号会被清理掉而不是让整行失败。

**之三：网站的通知信（聊天里只留了邮箱的新咨询）。** 网站只为留了电话的聊天建询价。只留了邮箱的，它发一封通知信，接口里取不到。2026-12-25 定为这样的咨询也要进 CRM，网站不改，所以从信里取：

- 邮件同步读每个连接的邮箱时，看主题是不是聊天转来的新咨询，发件人是不是公司自己的地址。两样都对才打开这一封。网站没有为它建询价，客户又留了能用的邮箱，就建成线索。不挑是谁的邮箱，也不挑文件夹。
- 外部编号是 `chat:<对话编号>:<内容的摘要>`，同样的内容只入库一次：标为紧急的，网站会发三个邮箱，仍然是一条。
- 客户后来又补充时，网站把整件事重发一遍。CRM 按对话编号认出是同一位客户，按 5.4 并进前一次的订单，更正过邮箱也一样。后发的信包含先发的全部内容，所以先读到后发的那一封时，先发的就不再算。
- 这是唯一可以没有电话的一条路，手动新建、导入和接收接口仍然必填。列表上标出没有电话，推送运营之前要补上（见 4.3）。留的号码不能用时，原样写进线索的备注。
- 只算邮箱连接之后来的信。接入渠道 Bluven website 停用时不建。信本身不保存，备注里有总结和收集到的细节，聊天全文留在网站后台。

网站这几封信的格式、CRM 依赖其中哪些写法，见 `docs/bluven-lead-forwarding-spec.md` C 部分。

### 5.3 字段映射

| 线索字段 | 落到 |
|---|---|
| firstName, lastName, phone, email | Customer |
| address, suburb, state, postcode, propertyType | Property |
| components, systemKw, batteryKwh, monthlyBill, timeline, bestTime, notes, householdSize, goals, productPreference | Order.leadDetails |
| externalId, 接入渠道 | Order.externalLeadId, Order.source |

### 5.4 去重规则

**第一步，认人。** 电话（归一化为 E.164，如 `+61412345678`）或邮箱（小写）命中已有客户，即视为同一客户。电话优先于邮箱；两者命中不同客户时取电话命中的那位，并把另一位标为疑似重复。没有电话的线索只按邮箱认。从网站聊天的通知信来的，两样都没命中时再看对话：同一次对话先前建过线索的，就是那位客户。

**第二步，认地址。** 地址归一化为 `line1 + suburb + postcode`（统一大小写、去标点、街道类型缩写、单元号写法）后与该客户名下房产比对。

| 情况 | 处理 |
|---|---|
| 全新的人 | 新建 Customer、Property、Order，进未分派池 |
| 老客户，新地址 | 在老客户下新建 Property 和 Order，默认分给原销售（在职），否则进池 |
| 老客户，同地址，有进行中的订单 | 判为重复：不建新单，把本次线索内容追加为该订单的一条 Activity，通知负责销售 |
| 老客户，同地址，之前订单已不在销售手里（运营已接收 / 丢单 / 取消） | 新建 Order，默认分给原销售（在职），否则进池，经理可改 |
| 老客户，本次没带地址 | 有进行中的订单则并入最近的那张（同上一行"重复"处理）；没有则新建订单，客户只有一处房产时挂在那处房产下 |
| 老客户，本次带地址，而名下唯一的房产还没填地址 | 视为同一处房产，把地址补上，再按上面的规则处理 |
| 人没对上，但地址与别的客户的房产相同 | **不自动合并**。照常新建客户和订单，同时标记"疑似重复"并指向那张订单，由经理在池中判断（可能是配偶另行咨询，也可能是房子换了主人） |

"原销售"指该客户最近一张订单的负责人。"进行中"指未丢单、未取消且未被运营接收。

手动新建和 CSV 导入走同一套规则，界面实时提示"疑似重复"。销售看不到别人名下的客户，所以对销售的提示只说这个联系人已经在 CRM 里、不在他名下：在 Unassigned leads 里就去那里领，否则先问经理。不显示对方客户的任何内容。

补充规则：

- **销售只能往自己的客户名下加单。** 客户最近一张订单不是他的，或者客户有任何一张进行中的订单不是他的，手动新建会被拒绝。这条规则在"认人、认订单"的同一处执行，界面提示和实际结果不会不一致。
- **自己的客户，换一个地址，就是新订单。** 销售给自己的老客户录入另一处房产的询价，会新建房产和订单；同一地址则提示已有订单。
- **历史订单被再次询价会"醒来"。** 历史导入的、还没人接手的订单，如果本人现在又来询价，这张订单转入未分派池并通知经理，而不是继续躺在历史里。订单一旦被分派过，再回池时进的是未分派池。
- **同一个电话或邮箱挂在多个客户名下时，按谁先有算。** 销售不能把别的客户已有的电话或邮箱加到自己的客户上（经理可以）；即使加了，新线索仍归最早持有的那位客户。
- **本地座机号按州补区号。** `9123 4567` 配合线索里的州识别为 `(02) 9123 4567` 或 `(03) 9123 4567`，不同城市的相同号码不会被当成一个人。
- **疑似重复且没有进池的订单通知经理。** 进池的在池里就能看到标记，直接分给销售的不会被经理看到，所以单独通知。

并发保护：线索入库串行执行（数据库咨询锁），同一来源同一 `externalId` 有唯一约束。

---

## 6. 分派与流转规则

- 新线索进入"Unassigned leads"池并通知主管。之后有两条路，先到的算：
  - **主管指派**：单个或批量分派。
  - **销售自己领**（`leads.claim`，只有 Sales 角色有）：在同一页点 Open job，订单归他，同时开始跟进；线索来源还没有的在这里选（5.1）。
- 主管指派的，销售要**开始跟进**（Open job）：在订单页点 Open job，线索来源还没有的先选（5.1）。开始跟进之前订单停在 New，不能记录任何跟进。主管可以代销售开始跟进。没有负责人的订单不能代开，只能由领它的人开。
- 销售自己领的规则：
  - 能领的：在未分派池里，没有暂缓，还没付定金（和自动回池的阶段相同）。疑似重复的要主管先看过；以前在他名下、后来被收回或改派的不能自己领，否则超期收回没有意义。历史导入的不在内。这几种由主管分派。
  - 领之前只看得到姓名、区、州、邮编、产品、电费、接入渠道和收到时间，没有电话、邮箱和街道，按这几样也搜不到，订单页打不开。领到之后和自己名下的其他订单一样。
  - 先锁住订单，再看还能不能领，所以两个人同时点只有一个领到，另一个看到说明。时间线记 `Claimed by …`，操作日志记 `order.claim`。
  - 回池之前已经开过工的，只换负责人，不再问线索来源，按钮叫 Take over。
  - 新线索不逐条通知销售，菜单上的数字是他现在能领的条数。
  - 又是主管又是销售的人可以领池里和历史导入里的任何一条，没有上面的限制。
- 主管的页面按打开时看到的样子分派：在这期间被销售领走的不会被抢回来，提示里写明有几条。真要换人，在订单上改派。
- 闲置规则，天数可由管理员调整，默认 5 / 8 / 10：
  - 5 天无动作：提醒负责销售。
  - 8 天无动作：提醒主管。
  - 10 天无动作（即提醒销售之后再过 5 天）：自动回到未分派池，原销售和主管都收到通知，订单上留一条系统记录。
- "动作"指**员工推进这单生意的操作**：开始跟进、发邮件、记电话、写备注、点联系的结果、传资料、报价、定金、推送、勾掉提醒。客户来信和系统提醒不算，否则客户发了邮件没人理也不会报警。**给下次跟进换日子（Another day）、新建或改期提醒、修改客户资料和地址、写给运营的备注、给文件换分类也不算**，否则把日子往后一拖就能一直占着线索。客户要求过一阵再联系的，用"暂缓"。分派和改派会重置计时。
- 计闲置的阶段：NEW（已分派）、FOLLOW_UP、DESIGN、PROPOSAL_SENT、DEPOSIT_PAID、RETURNED。不计的情况：等运营的 PUSHED、运营接收之后的各阶段，以及丢单、暂缓、取消。
- **自动回池只发生在付定金之前**（NEW、FOLLOW_UP、DESIGN、PROPOSAL_SENT）。客户已经付了定金的订单闲置只提醒销售和主管，不会从销售手里收走，由主管决定是否改派。
- **回池之前一定先提醒过。** 如果提醒没能按时发出（后台任务停过，或者天数被调小了），系统先补发提醒并说明两天后回池，两天内有任何动作就不回。
- 订单在了解需求或方案已发、下次跟进的日子还没到的，不提醒销售：安静的这几天是排好的。日子到了还没动，照旧提醒。主管的提醒和回池不受影响。
- 提醒销售的同时，在没有跟进日子的那几个阶段（新线索、设计方案、已付定金、运营退回）生成一条提醒，出现在工作台上；订单上一有动作，这条提醒自动完成。
- 回池的订单保留已经开始跟进的事实和线索来源；下一位销售接手后直接继续，不用重新开始跟进。
- 回池或改派时，未完成的提醒跟着订单走：回池后暂时无人负责，下次分派时转给新负责人。
- 批量转移：主管可把某销售名下全部或部分订单转给另一人（离职、休假）。
- 所有分派、自己领和改派都写 AuditLog。

---

## 7. 沟通与时间线

### 7.1 Zoho Mail 接入（每人各自授权）

- 销售、主管、运营和售后各自在 CRM 里用 OAuth 2.0 授权自己的 Zoho 邮箱。CRM 保存 refresh token，加密存放，密钥由 Zoho 应用的 Client Secret 派生；换了 Client Secret，所有人需要重新连接一次。
- 公司账号在澳洲数据中心：OAuth 用 `accounts.zoho.com.au`，邮件 API 用 `mail.zoho.com.au`。两个地址是配置项。
- 申请的权限只有四项：`ZohoMail.accounts.READ`、`ZohoMail.folders.READ`、`ZohoMail.messages.READ`、`ZohoMail.messages.CREATE`。
- 收件：后台任务轮流读每个已连接的邮箱，一轮接一轮。收件箱和已发送每轮都读，自建文件夹每轮读一个、轮着来（最多 20 个）；首次连接往回读 14 天，清空过数据的只读到清空那一刻为止（见 16.1）。CRM 只读，不删除、不移动、不标记已读。在 Zoho 里归档过的邮件不读：列表请求带上 `includearchive=true` 时，Zoho 回答成功但一封普通邮件都不给，所以不能带这个参数。
- 过滤：只保存与客户邮箱往来的邮件，以及已在跟进的会话里的后续来信，其它邮件不落库、也不打开。写到售后邮箱的信另有规则，见下面。
- 保留范围：一个邮箱默认只保存邮箱主人自己客户的往来，即订单现在或曾经分配给他的客户，以及他从 CRM 写过信的客户。运营的邮箱按运营的口径算：订单已被运营接收的客户，以及邮箱主人从 CRM 写过信的客户。否则任何人只要把一个地址加到自己客户名下，同事邮箱里与这个地址的往来就会归到他能看到的订单上。几个人共用的邮箱可以由邮箱主人自己改成保存与所有客户的往来；这个选择别人不能代做。邮箱主人不再有销售、主管、运营或售后角色、或账号被停用时，邮箱自动断开并撤销授权。
- 补读：客户名下新增了邮箱地址、订单新分配给某位销售、运营新接收了一张订单、或邮箱主人改了保留范围之后，会回头把最近 14 天的往来补进来，同一个文件夹最多五分钟一次，每次最多回看 5000 封。
- 发件人：只有已发送文件夹里的邮件，以及本人从那里挪进自建文件夹的邮件，才算销售发出的；收件箱里一封自称是本人发的信不算。发件地址不在客户资料上（客户换了邮箱回信，或陌生人来信时抄送了客户）的邮件照收，但标出发件地址并提示，回复时不默认发给它。
- 换了地址的回信：发件地址不在客户资料上，或只在一位邮箱主人不负责的客户资料上，Zoho 也没把它和已保存的信串进同一个会话时，看这封信自己的信头。只有主题是 Re 或 Fwd 加上这个邮箱 180 天内某封已保存邮件的主题，才去读它的信头；In-Reply-To 或 References 指向这个邮箱里已保存的某封信，就归到那封信的客户和订单上，按会话里的来信处理，发件地址照样提示。每封信只读一次信头，补读时不读。不在这个邮箱里的信不算，同事邮箱里的往来不会因此归到这里。
- 自己发出的信：从 CRM 发信时 Zoho 报回的编号，和已发送里那一份的编号不一样时，读到已发送里那一份就改用它的编号；发送时 Zoho 没给 Message-ID 的，按主题、收件人和前后十分钟认出这一份，补上它的 Message-ID。这样客户回信时会话对得上，从 CRM 回信也回在 Zoho 里的那一封上。
- 同事的地址：CRM 用户的登录邮箱和连进 CRM 的邮箱，发来的信一律当作同事之间的往来，不归单，网站和群组替客户发到售后邮箱的除外（见下面两条）。所以这样的地址不能加到客户名下，在客户卡片上填会直接报错并说明；客户名下原有的地址不会被删，但订单的 Email 页会提示这个地址的来信进不来，以及它是谁的地址。连进 CRM 的邮箱，自己的地址只算主地址、别名和同一域名下的地址；Zoho 列在这个账号里的其他外部地址不算。这份地址每小时向 Zoho 核对一次，有变化就回头补读最近 14 天。
- 一个地址在几位客户名下：来信属于已保存的某段往来时，归到那段往来的客户，先看 Zoho 的会话编号，再看信头；都看不出来时归到最早有这个地址的客户。
- 查一个地址的来信：邮箱主人在 Mailbox 页输入客户的邮箱，CRM 当场去这个邮箱里找，收件箱、已发送和自建文件夹各看最新的 200 封，逐封说明在哪张订单上，或者为什么没有收，同时回头补读最近 14 天。只能查自己的邮箱；这个地址在自己不负责的客户名下时，只说有几位，不说是谁。
- 写到售后邮箱的信：售后或主管在自己的 Mailbox 页说明，这个邮箱里哪些信是找售后的：收到的全部，或者只有写到某一个地址的，这个地址可以是邮箱的别名，也可以是自己所在的群组。带 After-sales 角色的人连接 support@、service@、help@ 这类名字的邮箱时自动设好。这样的信不管发件人在不在客户资料上都收，一封信开一张售后单，或者接在已有的那张后面，见 11.9。发件人不在资料上时先读一次信头，机器写的不收：自动回复、群发邮件、no-reply 一类的地址。我们从单子里发出的信没有送到时，退信通知接在那张单子里，当作待处理，因为要有人管。Zoho 的群组转给成员时自己加的那几个信头不算群发的标记。
- 公司网站替客户发来的信：网站的售后表单和聊天转人工，会从公司自己的地址往售后邮箱发一封信，客户的邮箱写在"回复给"里，客户的话和联系方式写在正文的表格里。照"同事的地址"一条它会被当成内部往来，所以单独认：发件人是公司域名、信是写给售后的、主题是网站的格式。认出来之后拆开，按客户自己写的信处理：姓名、邮箱、电话、问题和原话各归各处，标为 From the website，回信写给客户，另起一封，网站那封信的内容不带出去。只留了电话的也开单，电话记在单上。网站发的新线索通知不开单：线索从接口进来，聊天里只留了邮箱的由 CRM 从通知信里建成线索（见 5.2 之三）；聊天里该由别的部门办的，只在它直接写到售后地址时才开单，标为紧急的会这样发。
- 群组把发件人换成自己的地址、写成"某某 via Support"时，按"回复给"里的外部地址认人。公司域名下的其他来信一律不开单：同事转发来的，由售后自己登记。
- 未确认的地址：随网站表单或外部系统进来、加到已有客户名下的邮箱先标为未确认，因为任何人都能在表单里填别人的手机号和自己的邮箱。未确认的地址来信同样提示，也不算作"客户资料上的地址"；负责这张订单的人确认后才与其它地址一样对待。手工录入和 CSV 导入的地址不标。
- 归到哪张订单：先看会话已经在哪张订单上（按 Zoho 的会话编号，以及邮件自己的 In-Reply-To / References）；否则该客户只有一张进行中的订单就归它；否则归最近的一张；客户有多张进行中订单而无法判断时先不归单，通知这些订单的负责销售，由销售在订单的 Email 页点一下认领。认领之前，这封信不进时间线，AI 也不处理它的附件；认领后订单总结会重写。
- 发件：从 CRM 写信走 Zoho API 发送，信出现在写信人自己的已发送里。收件人里至少要有一个是客户资料上已确认的地址。可以从订单资料里勾选附件，也可以从电脑选文件：文件先按所选的资料类型（默认 Other documents）存进订单资料，再和勾选的资料一样随信发出，能不能存跟 Documents 页上传的权限一样；单封合计不超过 20 MB；勾了某个报价版本的文件，发送成功后该 Quote 记 sentAt，订单进入 PROPOSAL_SENT（方案已发）。没开始跟进的订单不能从 CRM 发信。回信走 Zoho 的 reply 动作，两边的邮件程序都能把往来串在一起。
- **写邮件默认接着以前的往来（2027-01-01）。** 业务方发现，销售每点一次“写邮件”，客户那边就多出一封和以前不相干的新信，同一件事散在好几个会话里。原来只有从某一封来信上点“回复”才会接上。现在写信窗口的主题上面多一栏“接着哪次往来”（Goes on with）：和这位客户有过往来的，默认选最近一次，主题就是原来的主题，客户在原来那个会话里看到这封信；要另起一封，选最后一项“不接，另起一封新邮件”，主题留空自己写。
  - 接着的意思是对那次往来里最后一封信用 Zoho 的 reply 动作，最后一封是我们自己发的也一样。Zoho 对“回复自己发出的信”能不能用没有写明，所以它明确拒绝时改为单独发出，信照样到，只是不在原来的会话里；超时这类说不准有没有发出去的，不重发。
  - 能选的只有写信人自己邮箱里的往来：别的同事的会话，从自己的邮箱接不上。这位客户从来没写过的，没有这一栏，照旧是新信。
  - 选了模板不改主题，除非是另起一封。欢迎信、日期邮件、感谢信、发票这几封自动发的不受影响，仍然各是一封。
- 从 CRM 发出的信算首次联系，也算销售的一次动作。客户来信不算。客户来信时负责销售收到一条站内通知，点开直接到订单的 Email 分页；订单没有销售，或销售的账号已经停用时，通知主管；只进了运营邮箱的来信不通知销售。通知之后页面上怎么提醒，见 13.1。
- 运营写信：订单推送之后到工单关闭之前，运营可以在自己的订单页上给客户写信和回信，用的是运营自己连接的邮箱；退回销售期间和关闭之后不能。补传资料的范围更宽：工单关闭之后仍然可以加文件（见“运营补传”）。运营写的信和只进了运营邮箱的客户回信属于运营一侧：运营和主管看得到，标为 From operations；销售的 Email 页上没有，销售也不能打开、回复或认领（见 11.7）。销售的信运营照常看得到，标为 From sales。客户同时写给运营和销售的信，从销售的邮箱读到之后销售就看得到。运营的信不算销售的动作，不重置闲置天数，带了报价文件也不把报价记为已发。运营的写信窗口没有 AI 起草。
- 订单在运营处理中或已安装待尾款时，客户来信给运营一条站内通知，点开直接到运营订单页的 Email 分页。信进了销售邮箱的，负责销售照常收到通知；只进了运营邮箱的不通知销售。负责销售自己同时是运营的，只收一条。进了运营邮箱的来信，不管订单在哪个阶段都通知运营，工单关闭之后也一样。客户有几张进行中的订单、写给运营的信不知归哪张时，销售看不到这封信，由主管收到通知去认领。售后的同事在自己的地址（不是给客户的售后地址）上收到、归到订单上的信，通知这位同事，点开是售后看的订单页。按以上规则谁都轮不到时，通知主管：客户的来信不会没有人知道。
- 附件：随邮件保存在邮件区。销售在 Email 页选一个资料类型点 File，文件进入订单资料；客户签过字的文件可以直接存为签字版（Signed copy，选报价版本和签字日期）。AI 会先看一眼附件并预选资料类型，见第 12 节。一时取不到的附件之后再试三次；同一位客户一天内的附件累计超过 250 MB 后不再保存，留在邮箱里看。
- 贴在正文里的图片：客户多半是直接把照片贴进回信里的，这样的图片和附件一样收、一样归档、一样给 AI 看。Zoho 列附件时默认不提正文里的图片，列表里的 `hasAttachment` 也不算它们，所以收到的信只要正文里有图片，就带上 `includeInline=true` 去问；列表里没有而正文里写着编号的，按编号直接取（`/inline?contentId=`）。没有图片的信不多花请求。
  - 留哪些：客户自己写的那部分里，照片、截图、扫描件都留；不到 4 KB 或者有一边不到 50 像素的是图标和分隔线，不留；介于中间的可能是签名里的商标，也可能是从账单上剪下来的一角，同一个人第一次发来时留，以后再随信带来的同一张不再留。客户自己贴的图片一律取下来量过才决定，不看邮箱报的大小，除非信里本来就把它显示成图标。
  - 引用的旧信里的图片不收：那是以前来过的，或者是我们自己签名里的。只有一种例外，客户把照片夹在我们的原话中间回答，这张照片以前又没收到过，就收。同一封信里同一张图片只留一份，已经作为附件带着的也不再留第二份。整封转发来的，里面的图片都算客户要给我们看的。
  - 网站替客户发来的信和我们自己发出的信，正文里的图片不取。
  - 信先到，图片后到：邮箱一时给不出图片时，信照样当场存下、照样通知，页面上注明还有图片没取来，5 分钟、30 分钟、3 小时后各再取一次；都不成，或者邮箱里就是没有，页面上请人到邮箱里打开看。补来的图片不再通知一次。
  - 2027-01-01 之前收到的信没有问过图片。升级时把最近 30 天里正文带图片的来信标成待取，由后台在几分钟内补上。
- 写信的正文可以带格式：字体、字号、文字颜色、加粗、斜体、下划线、项目列表、编号列表、链接。浏览器里的编辑器生成 HTML，服务端不直接用它，而是按白名单重建一遍再发：只留这几种格式；链接只能是 http、https 和 mailto；样式只留颜色、字体、字号的普通取值，字号在 6 到 72 之间；图片、脚本、表单和其他标签去掉标签只留文字，脚本和样式表连内容一起去掉。段落和列表加上邮件程序认得的内联样式。同时从格式里生成纯文本存为 bodyText，CRM 的页面、搜索、时间线和 AI 用的都是纯文本；发出去的 HTML 存为 bodyHtml。
- 原始排版的邮件正文只在沙盒页面里显示，页面本身只显示纯文本。图片在文字里的位置用 `[image: 文件名]` 标出，中文界面显示成 `[图片：文件名]`；时间线、通知和给 AI 的文字里也是这样，所以只贴了一张照片的回信不再是空的。图片在信的下面直接显示小图，点开是原图；小图由 CRM 现做，和原图走同一套权限检查，不记下载日志。按原始格式查看时，CRM 存着的图片写进信里原来的位置，其余的位置空着，页面不向外面取任何东西。
- 信里先显示客户这次写的话，下面引用的旧信收起来，点 show the whole message 才展开；超过 12 行或 900 字的也收起来一部分。认引用的方法和 AI 起草回信时用的是同一个，除了英文的几种写法，也认中文的 Gmail、QQ 邮箱、网易邮箱、Apple Mail 和 Outlook 的写法。
- 限速与暂停：Zoho 公布的上限是每分钟 30 次接口请求，超过后锁定一段不公开的时间。后台读取把请求均匀隔开，所有邮箱合计默认每分钟最多 24 次（`ZOHO_REQUESTS_PER_MINUTE`），每个邮箱每轮最多 30 次，读不完的下一轮接着读。Zoho 要求慢一点时全部暂停 10 分钟，再被要求则 20、40、60 分钟；服务器自己的 Zoho 设置不对时同样暂停并写明原因，都不会让各人重新连接。
- 读取进度：一个文件夹只有在这一轮一直读回到上次的位置时，进度才前进；中途停下的下一轮从头再看，已经存过的不再向 Zoho 请求。某一封存不进去不影响其它邮件：明显是这封信自己的问题时试三次后放弃；可能是服务的问题时不计数，持续几小时才放弃。放弃的邮件列在本人的 Mailbox 页和 Administration → Email。
- 权限：负责销售和经理读写，其中运营一侧的邮件销售看不到；运营在订单推送后能看，推送之后到工单关闭之前还可以写信和回信；售后看得到推送过的订单和全部售后单里的邮件，从售后单上写信和回信，用的是售后邮箱；财务看不到邮件。
- 模板有两种（2027-01-01）：
  - 公用模板：经理在 Administration → Email templates 维护，所有人写信时都能选。
  - **我的模板**：能写信的人（销售、主管、运营、售后）各自建自己的，在右上角自己名字的菜单里 My templates 一页加、改、删，只有自己看得到、用得上。写信窗口里写好一封信，点 Keep as my template 起个名字就存下来，客户的名字、地址、订单号和自己的名字自动换成字段，自己的签名不带进去。同一个人的模板不能重名（不分大小写）。账号删掉时，他自己的模板一起删。
  - 写信时在“从模板开始”里选，“我的模板”排在“公用模板”前面。可用 `{{first_name}}`、`{{full_name}}`、`{{address}}`、`{{order_no}}`、`{{my_name}}`、`{{my_first_name}}` 六个字段，选的时候已经替换好。拼错的字段在保存模板时就会被拒绝。运营和售后的写信窗口原来没有模板，现在也有。
- 签名：每个人在自己的 Mailbox 页写一段签名，存在本人的账号上（`User.emailSignature`，按正文同一套白名单清理过的 HTML，文字最多 2,000 字），留空保存就是不要签名。新写的信和回信打开时，正文里先是一个空行，下面是签名，发之前还可以改或删。只有签名、别的什么都没写，不算写了正文，发不出去。这时第一次点正文，光标落在签名上面那一行，免得点在签名中间就写起来；再点就按点的位置。选模板或让 AI 起草时，文字放在签名上面，签名留着；有签名的人，模板和草稿末尾单独成行的本人姓名和公司名会去掉，免得落款两次，没有签名的人照旧。签名里连着的几行并成紧挨着的行，中间的空行留一行，列表保持原样。也可以点一下把 Zoho Mail 里存的签名取过来（`GET /api/accounts/signature`，用的是连接邮箱时已经给过的 `ZohoMail.accounts.READ` 权限），那边存了多个时取排在最前、带文字的那一个，取来后覆盖 CRM 里的；图片和表格的版式带不过来，只留文字、链接和颜色、字号这类格式。Zoho 不给时只告诉本人，不改邮箱的连接状态。系统自己发的信（欢迎信、日期确认、安装完成通知、发票）不带个人签名。

### 7.2 手动记录

- 电话、现场拜访、即时通讯：销售手动添加一条 Activity（类型、时间、摘要、下一步）。开始跟进之后才能记录。
- 记录本身不改变阶段。第一次外发邮件或电话的时间记在订单上，用来算"首次响应时长"。
- 运营接受之后，销售仍可写备注，运营看得到；运营写的工单备注列在订单的 Operations 页，主管和管理员能看，销售看不到。

### 7.3 时间线

**平时只看到哪一步了，点开才看细节（2027-01-01）。** 原来订单概览上的时间线把每一条都整段列出来，一封信、一份文件各占一块，一张谈了几天的订单要翻好几屏，想知道到哪一步反而最慢。现在按订单走过的阶段分段：

- 每个阶段一行：名字、哪天到的、里面有几条。只有最近的一段开着，以前的收着，点一下展开。
- 开着的那一段里一件事一行：什么事、谁、什么时候，后面跟一小句内容，放不下就截掉。点这一行才看到全文、附件和文件。一段里超过 5 条的先列最近 5 条，其余写“还有几条更早的”，点了再看。
- 同一个人十分钟内一起做的事并成一行：签字版存档和那份签字文件，方案发出和那份方案，一次传的十几张照片。文件名列在这一行里面。
- 右上角有“显示全部”，把所有段落和全部条目一次摊开，客户来问旧事时用。
- “加到时间线”（电话、见面、短信）原来是卡片底下一直占着的一个表单，现在是卡片右上角的一个按钮，点开是窗口。
- 运营工单页和售后订单页的时间线分页用同一个写法，那里是专门来看的，一段先列 15 条。客户页把几张订单合在一起，不按阶段分，一件事一行。
- 分段和并行的规则在 `packages/core/src/domain/story.ts`，页面在 `apps/web/src/components/timeline.tsx`。条目本身怎么记没有变。

单个客户一条时间线，包含：邮件（收 / 发）、电话、备注、阶段变更、资料上传、系统事件（分派、回池、开始跟进、Pylon 事件、运营接受 / 拒绝 / 退回 / 更新工单 / 安装完成、定金与尾款），以及售后单的开单、转交、关单和单子里的往来。订单页上看这一张订单的，客户页上看所有订单合在一起的。

运营一侧的条目对销售隐藏：更新工单、运营备注、补贴、运营传的文件、运营的邮件、发票、系统发给客户的四封信。接受、拒绝、退回、安装完成、合规证书归档、尾款转给销售、销售说客户已付、尾款到账这些节点销售照常看到。规则见 11.7。

---

## 8. 资料、文件夹与保留策略

- 存储：服务器本地磁盘，路径按 `/{customerId}/{propertyId}/{orderId}/{documentId}.{ext}`，通过鉴权接口流式下发，不直接暴露目录。存储层做抽象，将来可切到 S3 兼容对象存储。
- 大小：业务上不限制；技术上设单文件 500 MB 的保护上限，防止误传。一个文件要在 5 分钟内传完：网页服务对一个请求只等这么久（Node.js 的默认值，没有改），Railway 的入口也是这个时限。上传先写进存储目录下的 `.tmp`，传完才挪到位。进程在上传中途被停掉时，那一半留在 `.tmp` 里：单容器镜像每次启动时清掉，Compose 那一套不清。
- 图片：生成缩略图；记录 EXIF 拍摄时间（`takenAt`）。HEIC 转换放到手机端阶段一起做。
- 上传时机：开始跟进之后任何阶段都可上传，不限于成交后。
- 运营补传：订单推送之后，运营可以自己往资料夹里加文件（缺什么直接问客户要，比退回销售快）。工单关闭之后也可以（2027-01-01 改）：尾款不等合规证书，证书和补贴的文件常常在尾款之后才到，在关闭的工单上照样归档，照样通知销售。运营只能替换和删除自己传的文件，销售归档的保持原样。退回销售期间资料夹归销售。默认多四个资料类型给运营用：Approvals and certificates（并网批复等手续文件，不自动删除）、Certificate of compliance（合规证书，单独一类，不自动删除）、Tax invoice（发票，系统生成，不能手工上传，不自动删除）和 Photos of the finished installation（安装完成照片）。运营传的文件属于运营一侧：销售在 Documents 页看不到，也不能打开、替换、删除、改类型或复用；合规证书是唯一的例外（见 11.7）。合规证书一归档，负责销售就收到通知，点开直接到这一类资料，由销售转给客户。Certificate of compliance 这一类不能停用，也不能在房产级和订单级之间改动，因为运营的提醒和给销售的通知都认这一类。
- 保留策略：默认 2 年，自订单终结之日起算。终结指工单关闭（尾款到账）、丢单或取消；进行中的订单没有到期日。丢单被恢复后重新变回进行中，再次终结时重新起算。客户明确拒绝的订单按丢单关闭，资料不立即删除，到期后按这里的规则处理。
  - 年数和提前提醒的天数在 Administration → Rules 里设置（默认 2 年、提前 30 天）。资料类型可以有自己的年数，留空则用标准年数。
  - 签字合同和定金凭证永不到期；`DocumentType.neverAutoDelete = true` 的类型同样不到期。
  - 到期前提醒负责销售和经理各一次。他们在订单的 Documents 页选择"再保留一年"或"现在删除"。经理另有一个 Documents to review 列表，导航里带数量。
  - 过期后没人处理：默认什么都不删，每周再提醒经理一次。管理员可以打开"到期自动删除"；打开后也必须等提醒发出满一个提前期才会删，而且只删提醒里说到的那一批：同一张订单里到期日更晚的资料先单独提醒。提醒没有任何人收到（订单没有在职的负责销售，也没有在用的经理账号）时不算提醒过。
  - 删除是软删除，每个文件一条操作日志。文件在删除 30 天后从磁盘移除，记录保留，此后打开该文件返回 410。这一条不看资料类型：`neverAutoDelete` 管的是保留期到了不自动删，有人手动删掉的文件（例如传错了客户）照样在 30 天后移除。签字文件和定金凭证本来就不能手动删除。同一个文件被同一房产的另一张订单复用时，磁盘上的文件保留到最后一个引用也被清理。经邮件收到并归档的文件，邮件区里的那份副本一并移除。
  - 不在范围内：邮件正文，以及从未归档进订单资料的邮件附件。
- 版本：在某个文件上点 Replace 上传的是它的新版本，旧版本保留可查；普通上传总是新增文件。同一订单同一类型下内容完全相同的文件（sha256 相同）拒绝重复上传。
- 作废的文件：签字版被移除或替换、定金记录被撤回时，当时的签字文件和付款凭证标记为"已作废"（No longer current）。它们留档可查，但不再算当前资料：不计入清单，不进运营的交接包，也不妨碍把同一个文件重新提交一遍。
- 签字文件和定金凭证不能从资料页删除，无论是提交里的第几页；报价、签字版、定金三类文件只能从订单的 Proposal & deposit 页进入。已经发给客户或被标为客户接受的报价版本，文件不能替换；当时没带文件的可以事后补一份（推送清单需要它）。
- 订单改挂到另一处房产时，本单自己上传的现场照片跟着走；从旧地址的订单复用来的照片留下，不带到新地址。

---

## 9. 方案与 Pylon 集成

以下依据 Pylon 开发者文档（2026-11 查阅），并已用 Bluven 的真实 Pylon 账号只读验证过：API 基址 `https://api.getpylon.com/v1`，JSON:API 格式，`Authorization: Bearer <token>`，`Accept: application/vnd.api+json`；限流每团队 50 次/秒、600 次/分钟；Webhook 签名为 HMAC-SHA256。

实测得到、文档里没写的三点：事件列表默认从最旧的排起，必须带 `sort=-created_at` 才是最新在前；每页固定 50 条，时间和名称过滤参数不生效；一个活跃账号每小时能产生几十条事件，绝大多数来自与 CRM 无关的项目。

### 9.0 使用前提：设计一定在 Pylon，发送和成交不一定

所有方案都在 Pylon 设计，所以报价版本（容量、电池、价格）始终通过 Pylon 事件自动进入 CRM。发给客户有两条路，CRM 两条都支持。**客户是否成交以定金为准**，签字不是流程里的一步。 连上 Pylon 之后，Proposal & deposit 页不再显示手工添加报价版本（Add quote version）的入口，报价只从 Pylon 来；没连 Pylon 时这个入口还在（2026-12-30）。

| 环节 | 路径 A：邮件（常见） | 路径 B：Pylon 网页报价 |
|---|---|---|
| 发方案 | 销售把 Pylon 方案 PDF 下载后只保留报价部分，从 CRM 用 Zoho 邮件发出；CRM 记录实际发送的文件和对应报价版本。发之前确认条款（T&Cs）在里面 | 客户在 Pylon 页面查看；`web_proposal_url` 存在 Quote 上 |
| 客户接受 | 销售记定金时选定客户接受的版本；客户签过字的文件可以存为签字版（可选） | Pylon 发 `web_proposals.signed`：签字 PDF 自动存为签字版，对应版本标为客户接受，并提醒销售记录定金 |
| 定金 | 销售上传转账截图，或贷款批准件 | Pylon 支付网关事件自动生成定金记录 |

路径 A 下 Pylon 不会发签约事件，CRM 不依赖它。

### 9.1 接入方式

**只需要一个 API token。** 在 Pylon 的 Settings → Integrations & API → API settings 创建 API token，权限 `Read` 即可（CRM 对 Pylon 只读不写）。token 只在创建时显示一次。

有了 token，worker 每分钟读一次 Pylon 的事件列表，新事件一分钟内进入 CRM。这条路不依赖 CRM 有没有公网地址，本地和上线前都能用。连续 5 次读不到（例如 token 被删）通知管理员一次，Administration → Pylon 页面显示最近一次成功读取的时间。

**Webhook 是可选的加速。** 同页添加 Webhook destination，URL 填 `https://crm.bluven.com.au/api/webhooks/pylon`，勾选 9.3 的事件，保存只显示一次的 secret。配置后事件几秒内到达；不配置，功能完全一样，只是慢到一分钟内。两条路收到的是同一批事件，按事件 id 只处理一次。

**订单怎么对上 Pylon 项目，有两种方式：**

1. 销售在订单页点 Design in Pylon 新建项目，CRM 订单号作为项目的 reference number 带过去（见 9.2）。
2. 项目已经在 Pylon 里了（没带订单号）：销售在订单的报价页点 Link Pylon project，粘贴该项目在 Pylon 里的地址。先点 Check 看到这是哪位客户、哪个地址的项目，确认无误再点 Link project。

无论哪种方式，对上的那一刻 CRM 会把这个项目完整读一遍：每个设计生成一个报价版本，订单进入设计方案阶段；客户已经在 Pylon 网页上签过字的，签字 PDF 直接存为签字版，对应版本标为客户接受；Pylon 里有而 CRM 房产上还空着的 NMI、零售商、供电相数、屋顶类型、楼层数和房产类型自动填上（已有内容不覆盖，并记入操作日志）；安装地址列在房产卡片上等人点一下确认；设计里的设备带进报价版本和设备目录（见 9.5）。之后也可以随时点 Refresh from Pylon 再读一遍，重复读取不会产生重复数据。

### 9.2 CRM → Pylon：从订单创建 / 打开 Pylon 项目

第一阶段用 **深链接**，不需要 write 权限，不消耗积分：

```
https://app.getpylon.com/map/address?search=<URL编码的完整地址>&country=AU
  &customer_name=<姓名>&customer_email=<邮箱>&customer_phone=<电话>
  &reference_number=<CRM 订单号，如 WA-0043>
```

销售在订单页点 "Design in Pylon"，Pylon 打开地图让其确认位置并创建项目。`reference_number` 是两边对账的唯一纽带。

后续可升级为 API 创建"未提交项目"（`POST /v1/solar_projects`，`is_committed=false`，带 `reference_number`、`site_address`、`customer_details`），由销售在 Pylon 里确认位置后才消耗积分。

### 9.3 Pylon → CRM：Webhook 事件与处理

| 事件 | CRM 动作 |
|---|---|
| `solar_projects.created` | 按 `project_reference_number` 找到订单，写入 Pylon 项目 id 和 `project_in_app_url`（订单页显示 "Open in Pylon"）。已开始跟进的订单进入 DESIGN；没开始跟进的仍是 NEW，开始跟进后直接显示为 DESIGN |
| `solar_designs.created` / `solar_designs.updated` | 调 `GET /v1/solar_designs/{id}`，`fields[solar_designs]` 要 `title,summary,pricing,proposal_quote,project`，和设备的几组（见 9.5）。写入或更新一条 Quote：`summary.dc_output_kw`、`summary.storage_kwh`、`pricing.total`（分）、`proposal_quote.deposit_amount_formatted`、`summary.web_proposal_url`，以及设备清单（`Quote.equipment`）。只记报价版本的数字、设备和网页报价链接，不改变订单阶段，也**不自动下载方案 PDF**：设计过程中 Pylon 会频繁触发更新事件，每次都存一份 PDF 没有意义；真正发给客户的那份文件由销售挂到这一版报价上（Attach file），或者在"标记为已发送"时附上。挂上之后从订单的 Email 页把它作为附件发出，这一版即记为已发送。若该设计对应的报价版本已经发给过客户而关键数字有变，则另建新版本，保留已发出的那版 |
| `web_proposals.signed`（仅路径 B 触发） | 调 `GET /v1/solar_projects/{id}` 取 `acceptance.latest_esignature_pdf_url`（有效期 1 小时，须立即下载）存为签字版；`latest_signed_design` 对应的 Quote 标为客户接受；生成一条提醒，请销售"客户付了定金就记录定金"。阶段不因签字改变 |
| `gateway_payments.created`，`purpose = "deposit"` | 自动创建 Deposit（`amount` 分、`currency`、`receipt_url`，method = gateway），订单进入 DEPOSIT_PAID；运营接收订单时确认到账。未使用 Pylon 网关时此步由销售手动上传凭证。其他用途的付款只在时间线上记一笔，不生成定金；订单上已经有定金记录时再来的付款也一样。这两种情况系统不改订单，但都发通知（2026-12-31），免得只有翻时间线的人才知道：财务（没有人做财务时是主管），工单在运营手里时的运营，以及负责销售，每人一次。工单已安装完成在等尾款的，通知里直接写“如果这笔就是尾款，请确认尾款到账”，财务的链接指到 Balances due 里的这一单 |
| `solar_projects.updated` | 若项目已有网页签字（`acceptance.latest_esignature`）而 CRM 尚无签字版，直接存入签字 PDF（签约事件丢了也能补上）；若只是在 Pylon 里手动标了已成交（`manually_sold`）而没有签字件，把对应版本标为客户接受，并提醒销售记录定金 |

Pylon 未提供 e-sign 单独事件或"报价被拒"事件，报价版本以设计的创建 / 更新为准。

**订单和 Pylon 项目是一对一绑定的。** 第一个带着这个订单号（或这张订单原来的编号）、并且是同一位客户的 Pylon 项目与订单绑定，之后以项目为准。编号相同而客户不同的项目不绑定，经理收到一次通知，怎么比对见 4.7。另一个项目再用同一个订单号，它的事件不会作用到订单上，经理会收到一次通知。原项目在 Pylon 里已删除时，新项目自动接替；否则由经理在订单的报价页点 Unlink from Pylon 解除绑定。绑定会在订单时间线上留一条记录。

**不能生效的签约和付款不会悄悄丢掉。** 订单已丢单、已取消或已在运营手里时，客户在 Pylon 上签字或付款：订单不变，但时间线上记一笔，并通知销售和经理；涉及钱的同时通知财务。客户签的版本与已存的签字版不是同一版时：保留签字件（存入 Other documents），生成一条提醒，请销售确认以哪份为准。

### 9.4 可靠性

- 校验签名：`hs256=HMAC_SHA256(secret, "<Pylon-Webhook-Timestamp>.<原始请求体>")`（十六进制）与 `Pylon-Webhook-Signature` 比对。时间戳允许 36 小时偏差：Pylon 的重试会持续约 31 小时，重试时可能沿用原时间戳；窗口内的重放无害，因为事件按 id 只入库一次。
- 10 秒内必须返回 2xx，否则 Pylon 视为失败并重试（共 5 次，最后一次约 31 小时后）。所以接口只做校验和入队，处理放到后台任务。
- 幂等：以事件 id 去重，重复投递不重复处理。
- 读取事件列表：worker 每分钟读一次 `GET /v1/events?sort=-created_at`，从最新往回读到已经有的为止，通常一页；另外每天做一次回看三天的完整核对。Pylon 只保留 30 天的事件。清空数据时已收到的事件留一行空的，免得这 30 天里又被当成新的读进来（见 16.1）。
- 与 CRM 无关的项目的事件：事件本身带着项目的 reference number（空的也带），所以不需要再向 Pylon 查询就能判断无关，直接记为不需处理。这类记录保留 35 天后自动清除；Administration → Pylon 页面默认只显示与订单有关、等待中或失败的事件。
- 处理失败的事件按 1 分钟、5 分钟、30 分钟、2 小时、6 小时退避重试，仍失败则标记 Failed 并通知管理员，管理员在 Administration → Pylon 页面查看原因并手动重试。
- 项目还没对上订单时到达的事件，在项目绑定后自动补处理；绑定时还会把整个项目读一遍（见 9.1），所以更早的设计也不会漏。这次完整读取如果失败，下一个事件到来时会重试。
- 订单已关闭（丢单、取消）或已在运营手里时，设计类事件只记录不生效；签约和付款事件见 9.3 的说明。
- 从 Pylon 下载文件只走 HTTPS，且地址必须解析到公网，跳转后同样检查；调用 API 不跟随跳转。
- **已用真实 Pylon 账号验证的部分**（只读）：读取事件列表、项目和设计；关联项目后生成报价版本（金额、定金、网页报价链接）；已签字项目的签字 PDF 下载并存档；每分钟读取与事件处理；token 无效时的报错。**尚未验证的部分**：Webhook 投递与签名（需要 CRM 有公网地址后才能在 Pylon 里添加目的地）；支付网关的付款事件（账号里近期没有这类事件）。设计里的设备、项目上的地址和房屋情况是按 Pylon 的公开文档接的，上线后第一次同步时核对（2027-01-01）。字段读取全部做了容错：少一组、多一组、写法不一样，都不影响报价本身的同步。
- 路径 A 不产生 Pylon 签约事件；客户是否成交以定金为准。签字版可在订单的 Proposal & deposit 页上传（source = upload），可选。

### 9.5 从 Pylon 带过来的地址和设备（2027-01-01）

业务方的两条意见：地址在 Pylon 和电费账单上都有，销售却每单手填；设备型号在 Pylon 的设计里都有，运营却要照着报价单一条条加进目录。

**地址：系统找出来，人点一下确认。**

- 来源两处：Pylon 项目的安装地址（`site_address`），助手从电费账单读出来的供电地址。两处说的是同一个地方，合成一条，写明是哪两处都这么写；不一样的各列一条。
- 房产上还缺街道，或者和房产上写的不一样，就在房产卡片和推送页上列出来：地址、来自哪里、按钮。
  - 房产上没有完整地址的：**确认**，一点就填好；想改一个字再存的点“先改一下”，窗口里已经填好。
  - 房产上已经有另一个地址的：**用这个**，先问一句“这就是这一单的安装地址吗？它会换掉现在的”。
  - 找到的地址自己也不完整（例如没有门牌）：**补全**，打开窗口，已有的部分填好。
- 不自动写进房产：账单可能是另一处房子的，项目也可能点错了位置。写进去之后照常记时间线和操作日志，账单也跟着重新核对一遍，原来因为“地址对不上”没填的 NMI 和零售商这时填上。
- 州在 Pylon 里写的是全称，存成缩写；账单上一整行大写的地址拆成街道、区、州、邮编，写成平常的大小写。同一个地址的不同写法（St 和 Street、Unit 3/12 和 3/12）认得出是同一个。
- 已经关联了项目的老订单，由后台补读一次（`Order.siteAddress` 空着的就是还没看过），不用谁去点刷新。
- 规则在 `packages/core/src/domain/address.ts`，找和确认在 `packages/integrations/src/address.ts`。

**设备：设计用了什么，目录里就有什么。**

- 每个设计里的组件（面板、逆变器、电池、支架和其他）连同数量存在那一版报价上（`Quote.equipment`）。报价版本发出去之后设计又改了的，新的一版带新的清单，旧的那一版不动。
- 后台每分钟看一次：报价里有、目录里还没有的组件，向 Pylon 问它的名称、厂家和型号（`/v1/solar_modules/{sku}`、`/v1/solar_inverters/{sku}`、`/v1/solar_batteries/{sku}` 等），加进 Equipment 目录。功率、容量从名称里认出来先填上。认不出厂家和型号的，用设计里的写法。
- 目录里已经有的不重复加：先按 Pylon 的组件编号（`Equipment.pylonSku`）认，再按名称和型号认。认出来的那一条补上厂家、型号和编号，运营自己写的名称、价格、重量、功率一个字不改。停用了的也不会又冒出来一条。
- 设计里的组件不带价格。公司自己在 Pylon 里给组件定过成本价的，2027-01-02 起每天读一次，见 9.6。
- Equipment 页头有按钮 Read from Pylon now 可以马上读一次。手工添加、修改、停用都照旧。设计里用到的型号就是公司在用的，自动带星（9.6）。
- 2027-01-02：真实账号上第一张设计的设备已经读进来，名称、厂家和型号都对。名称里带着的认证标准和功率（例如 `(AS4777-2 2020)`、`(465W)`）以后不再写进名称。
- **工单清单也用它。** 运营接受订单时写清单，型号和数量以客户接受的那一版设计为准，报价单的原话照留；设计里没有的（防撞柱、施工、运费）仍由助手从报价单读。没有报价文件可读、或者助手没开时，设计里的设备照样列出来。清单和以前一样标为要核对，人看一遍点“核对好了”。怎么合在一起见 11.8。
- 设备的字段在 Pylon 的文档里有一处说法不一（电池那一组只在示例里出现），所以请求分四档：要全部字段被拒绝时，少要一组再问，直到只要原来那几个。哪一档都不影响价格和方案的同步。

### 9.6 型号库：所有能装的型号都在目录里（2027-01-02）

业务方的要求：Pylon 里能搜到的产品型号都放进来，至少 AlphaESS 的全部产品和光伏板；库存是 0，但型号都要在；型号多了以后页面要重新排。

**为什么不能只从 Pylon 拿。** Pylon 的公开接口按编号读一个组件，没有“列出全部型号”的接口；能列出来的只有公司自己在 Pylon 里定过成本价的组件。Pylon 搜索里那些型号，连同名称后面的标准和日期，来自澳洲的官方认证名录，所以直接读那份名录。

**来源。** 清洁能源监管机构（Clean Energy Regulator）公布的三份名录：光伏板、逆变器、电池。

| 名录 | 给人看的页面 |
|---|---|
| 光伏板 | <https://cer.gov.au/document_page/cec-approved-pv-modules> |
| 逆变器 | <https://cer.gov.au/document_page/cec-approved-inverters> |
| 电池 | <https://cer.gov.au/document_page/cec-approved-solar-batteries> |

- 许可是知识共享署名 4.0（CC BY 4.0），要写明出处。Equipment 页最下面写着 “Based on Clean Energy Regulator material licensed under a Creative Commons Attribution 4.0 licence” 和三个链接。名录不放进代码仓库：服务器自己去下载，测试用编造的小样本。
- 2027-01-02 用真实名录试过：今天有效的约 12,000 行，合成 9,439 个型号（光伏板 4,120，逆变器 1,700，电池 3,619），AlphaESS 81 个全在。行数比型号多，是因为带逆变器的电池在两份名录上各有一行，同一型号换证时也有两行，都合成一条。第一次读入不到两秒，之后每天读一次，没有变化时不到一秒。

**怎么读。**

- 后台任务 `approved-products` 每十分钟看一次，从没读过或者上一次满一天就读；读失败的三小时后再试。页头有 Read them now（现在重新读取）。服务器连不上那个网站时，运营可以把三份文件下载下来，在 Take the files in by hand（手动导入文件）里交上去，可以只交其中一份。
- 认同一样东西的先后：名录里的那一行（`listKey`），Pylon 的编号，再是厂家加去掉空格和符号的型号（`modelKey`）。目录里已经有的认出来之后只补空着的，运营写的名称、价格、重量、功率一个字不改。
- 名称不带认证标准、年份和功率，写成“厂家 系列 型号”。功率和容量另有各自的栏。
- 下架的：认证到期、又没有在用的，不再出现在搜索里；在用、有库存或者在某张工单上的，照样在，旁边注明认证哪天到期。再次上架的自己回来。
- 一份名录比上一次少了五分之一以上，当作文件不完整，整份不收，保留原来的，并在页面上说明。
- **Pylon 的价格。** 公司在 Pylon 里定过成本价的组件每天读一次（任务 `pylon-prices`，接口 `/v1/component_prices`），这些型号算公司在用的；目录里没填进价的，用它的成本价填上，并记操作日志。运营填过的价格不动。接口没有权限或者没有价格时什么都不变，点 Read from Pylon now 会写明原因。

**常用型号。** 九千多个型号里公司真正用的只有几十个。`Equipment.inUse` 就是这一批，界面上是一颗星，运营点一下加上或去掉。自己有动静的也算在用，不用点：盘点过或者调过货，在某张工单的清单或订货单上，装在某位客户家，设计里用过。列表和每一处选型号的地方都把在用的排在最前，其余的在下面。自动把工单上的文字对到目录（11.8）时也先认在用的。

**页面重新排过。**

- **选型号的地方都是一个搜索框**（`components/model-picker.tsx`），原来的下拉框全部换掉：工单加货、对目录、订货单加一行、换设备、变更单加新东西。打几个字母就列出来，空格、横线和大小写都不影响；每条写着尺寸、是不是在用、有几件可用。每次只向服务器要 30 条，不会把整个目录送到浏览器。
- **Equipment（设备目录）**：上面是搜索、厂家、种类和“只看常用型号”，下面分“常用型号”和“其他认证型号”两段，每页 50 条，一行一个型号：尺寸、进价、重量、质保、厂家资料、用在几张工单上。进价没填的，只有在用的才标黄。
- **Stock（库存）**：一行一个型号，写着在库、留给工单、可用、在途和下一步，见 11.8（2027-01-02 起；原来是一个仓库一张卡，下面一张表一列一个仓库）。
- **每个仓库的页**：数字四格，下面三个分页：库存和盘点、给谁留着、进出流水。盘点的表单在有几十页型号时也能用：翻页、搜索之后已经填的数都还在，底下一直写着数了几个型号，别的页上数过的列成小标签，可以单独去掉。填的数存在浏览器里，点了 Save the count 才送出去，一次算一次盘点。
- 没有哪一页、哪一次给助手的请求会把整个目录读进来。规则在 `packages/core/src/domain/library.ts`，读入在 `services/library.ts` 和 `packages/integrations/src/approved-lists.ts`，查找在 `services/catalogue.ts`。

**清空数据时**（16.1）型号库跟供应商、仓库一起，勾选了才清；清掉之后当天就会重新读进来。

---

## 10. 定金、尾款与财务

**定金**

- 客户付了定金，销售在订单的 Proposal & deposit 页记录：金额、付款方式、付款凭证；订单有多个报价版本时选客户接受的是哪一版；只可能是一版的已经选好，金额也填好（已经标为接受的，或者前面几版都没发出去、都被要求改过的，就是最新发出的那一版）。订单随即进入"已付定金"。
- 定金金额默认取所选报价版本里的定金数，没有则按总价的建议比例（默认 10%，可改）。
- 付款方式：银行直接转账（销售上传截图，最常见）、Pylon 支付网关（用了就自动生成记录）、贷款 / 分期（上传贷款批准件）。
- 不需要合同，也不需要财务先确认。销售记错了可以撤回重记（推送之前）。
- **到账由运营在接受订单时人工核对并标记。** Accept order 窗口里有一个必须勾选的确认项，旁边列着销售记录的金额、备注和凭证。运营先看账户，钱到了再勾，这一勾就是到账的记录。钱没到就先不接受，订单留在 To accept 里等，不用拒绝。
- 系统不自己核实到账，不为此接银行或 Xero（2026-12-14 定）。用 Xero 生成发票是另一回事，见下面。
- 运营确认的同时，系统通知财务"定金已到账"，定金记录变为已确认，时间线和操作日志各记一笔。
- **确认过的定金可以更正（2026-12-31）。** 运营勾了到账，之后发现金额、到账日期或银行流水号记错了，运营或财务点 Correct the deposit 改：财务在定金页（Payments → Deposits → Open），运营在工单的 Customer & sale 分页。改的是实际到账的数，销售当初登记的金额原样留在旁边；原因选填，改前改后都进时间线和操作日志，定金上记下谁在什么时候更正的。之后各处都按更正后的数算：待收尾款、发票上的定金一栏、财务页旁边的付款情况。已经向客户要过尾款、要的正好是原来算出的数的，要的金额跟着改，通知里提醒把正确的数告诉客户。发票照尾款更正的办法处理：工单没关闭的只重写 PDF，等着发的那封邮件先拦下；工单已关闭的重新结算，对得上了就发给客户，之前发过的再发一份。只改流水号的，发票和邮件都不动。通知每人一次：财务，工单还在运营手里时的运营，以及负责销售（只说改成了多少）。还没确认的定金不在这里改，销售撤回重记。更正过的定金表示有人对过账，之后撤回接受（4.5）不再把它退回待确认。

**尾款**

- **安装完成时就向客户要尾款（2026-12-30 改）。** 运营点 Installation done 时确认要向客户要多少：预填接受的方案总价减定金，有增减项就改；填 0 表示没有待付的，留空表示信里不写金额。感谢和要尾款是同一封信：感谢客户选择 Bluven，写明尾款金额、最晚哪天付、怎么付（公司资料里的收款账户，订单号作附言）。信在安装完成 10 分钟后发出，这 10 分钟里点错了还来得及改。
- **合规证书不再卡尾款（2026-12-30 改）。** 证书什么时候办好什么时候上传，上传后照旧通知销售转给客户。要尾款、催尾款、确认到账都不等它。取代 2026-12-14“证书归档之后才要尾款”的做法。
- 付款期限是 N 个工作日（默认 5，管理员可改；周六周日不计，公共假期目前不识别），从安装完成那天算起。
- **到期没付，尾款自动转给销售。** 到期前一个工作日，系统提醒运营和财务查账。到期当天还没确认到账的，后台任务把尾款转给负责销售：销售收到一条“向客户要尾款”的提醒和一条通知，订单回到销售的默认列表，状态是“尾款由销售催收”。运营或财务可以提前点 Hand to sales now；提前转错了点 Take back from sales 收回，到期之后不能收回。
- **没有人向客户要过的，直接转给销售。** 感谢信关着、客户没有已确认的邮箱、信里有填不出来的内容，或者管理员把感谢信的文字改得不含 `{{balance}}`，都算没有人要过，安装完成时尾款就到销售手上，时间线和提醒上写明原因。信排了队但后来没发出去的，后台任务下一次检查时转给销售。这次改动之前安装完成的工单，感谢信里没有要过尾款，同样处理。
- **尾款先到、感谢信还没发出时，信拦下不发（2027-01-01）。** 感谢信等十分钟才发，也可能发送失败后搁着等人重发。这时尾款已经记到账的，信里还在请客户付尾款，所以系统把它拦下，邮件页上写明原因，也不能手动重发。已经发出的信不动；只表示感谢、没提尾款的信照常发出。到账被撤销（Take the payment back）时，拦下的信重新排队，过十分钟发出。
- **销售说“客户已付款”，由看得到账户的人核对。** 销售看不到账户，那条提醒不能直接勾完成。客户说付了，销售在订单上点 The customer says it is paid，可以写一句客户是怎么说的；订单离开销售的默认列表，状态变成“尾款待核对”。运营和财务收到通知去查账：到了就确认到账；没到点 Payment not arrived，尾款回到销售手上并给销售一条新提醒。销售点错了，点 Not paid after all 撤回。
- Ask sales again：尾款在销售手上、钱还没到时，运营或财务可以再提醒销售一次。销售那条提醒还开着时只发通知，不建第二条。
- **尾款到账。** 运营或财务点 Final payment received。实收金额必填，预填向客户要的金额；到账日期必填，不能晚于今天，也不能早于订单进来那天；备注选填。金额可以带千分位、`$`、`A$`、“元”或全角数字。安装完成之后随时可以确认。工单关闭，订单进入“已完成”，系统通知财务、负责销售和主管，要尾款的提醒自动完成，页面上出现一条绿色提示说明已经记下。
- **到账可以更正，也可以撤销（2026-12-30）。** Correct the payment 改金额、日期或备注：工单保持关闭，发票按改后的到账重新生成；改之前的发票已经发给客户的，再发一份并通知财务。Take the payment back 用于点错了的情况，必须写原因：工单重新打开，回到“已安装待尾款”；随这笔款自动开的发票作废，财务手开的发票保留并改回未付；还没发出的发票邮件拦下；到账时固定的单价清掉，下次到账时重新固定；到账时关掉的要尾款提醒重新打开；财务、负责销售和主管收到通知。发票已经发给客户的，通知里提醒财务写信向客户说明。
- **发票出问题不连累到账。** 系统先把到账记下并提交，再开发票、排发票邮件。发票这一步出错时到账照样成立，这一单标为发票待处理并通知财务。

**发票（2026-12-23）**

- 一张订单一张税务发票，PDF，英文。号码 `INV-2026-00001` 这样按年编，不重复，也不重用。
- **尾款确认到账时自动发给客户。** 运营或财务点 Final payment received，系统在同一步里把收到的定金和尾款写到发票上，写明已付清，再用邮件发给客户，附 PDF。还没有发票的，这时自动开一张。
- **自动开的前提是没有拿不准的地方：** 公司资料已填，客户接受的总价有记录，这一单没有补贴，名字和地址都能印，收到的款和总价对得上。有一样不满足就不开也不发，尾款照样确认、工单照样关闭；原因留在发票上，财务收到通知（没有人做财务时通知主管），Invoices 页最上面和菜单上的数字也算上它。
- **有补贴的订单要财务开。** 客户转让 STC 抵掉了多少，只写在方案里，系统不知道，所以不猜。财务在这一单的页面上填一次抵扣的数，之后尾款到账时照样自动发。页面旁边列出补贴申请时记的金额供对照。
- 财务也可以提前开、提前发：运营接受订单之后任何时候都行。发票上写还差多少，并印上公司的收款账号（填了才印）。
- **GST。** 按抵扣前的价格算，是它的十一分之一：系统 7,700 澳元，STC 抵 1,000，客户付 6,700，GST 是 700。这是税务局对 STC 折扣的说法，出处和要会计确认的几条见 `docs/xero-invoices.md`。
- **开好的发票不能改。** 错了就作废，写明原因，换一张新的，号码是新的；也可以只作废不换。作废的号码、PDF 和原因都留着，还在等着发的那封邮件不再发。收到新的款不算改，发票的内容不变，只重写 PDF 上收款的那一栏。
- 开票时抬头、地址和内容都已填好：内容是安装地址和工单清单上的货。中文名字印不出来，要换成拉丁字母，系统不自动开，也会写明是哪几个字。
- 公司资料在 Administration → Company details，只有管理员能改：公司名称和 ABN 必填，ABN 按校验位核对；地址、邮箱、电话、收款账号和页脚选填。没填名称和 ABN 之前开不了发票。
- 自动发的开关和邮件的文字在 Administration → Operations and customer e-mails 的 Tax invoice 一栏，默认开。
- Invoices 页在左边菜单里，两栏：Jobs without an invoice 列安装完成了还没有发票的，写明为什么要人来开；Invoices made 列全部发票，连同作废的。没送到客户手里的列在最上面，写明原因。财务和主管的菜单里有这一页，运营在订单的 Invoice 分页看，销售看不到。
- **成本和发票归财务（2026-12-23 定）。** 只有财务能开、发、更换和作废发票，也只有财务能录手填的成本；运营和主管只读。财务有一张每单的页面（`/finance/orders/…`），从 Costs、Invoices 和 Payments 点订单号进去，三页：Invoice、Cost 和 Pricing，前两页旁边是客户付款的情况：接受的方案总价、定金和尾款。主管能看这一页。一个人可以同时是运营和财务。
- **手动发送失败时当场写明原因（2026-12-31）。** 财务点 Send it to the customer，客户没有已确认的邮箱、或者邮件正文里有填不出的内容时，发不出去。这一次尝试和原因记在发票上，页面当场显示，提示里写明是哪一种；操作日志写“没能发给客户”，不再写成已排队。
- **拦下的发票开好之后，提示跟着变（2026-12-31）。** 尾款到账时因为拿不准而没有自动开的发票，原因里写着请手工开。财务开好之后，这条提示改成“已经开好，请发给客户”，发出去之后消失。

**发票同时建到 Xero（2027-01-02）**

业务方 2026-12-23 定了以后要接 Xero，2027-01-02 说已经登录进去，当天做好。怎么接、平时怎么用、要问会计什么，见 `docs/xero-invoices.md` 和 `docs/deployment-guide.md` 第 12 节。

- **分工。** 发票由 CRM 开、由 CRM 发给客户，Xero 里生成同样的一张供记账：编号、日期、客户、内容、金额和 GST 都一样。Xero 那张不发邮件。收款不写过去，银行流水照旧在 Xero 里对。
- **没接之前和现在一样。** 服务器上没有 `XERO_CLIENT_ID` 和 `XERO_CLIENT_SECRET`、没有人连接，或者管理员断开了，开发票的表格里就没有 Xero 这一项，什么都不记。
- **谁做什么。** 连接、选科目和税率、发票以什么状态过去，只有管理员能做（Administration → Xero）。某一张要不要建过去、拿掉、再试，由财务在那一单的发票卡片上点。运营、主管和售后只看得到状态。销售看不到发票。
- **两行，含 GST。** 系统的价格一行，STC 抵扣一行负数，各自的科目和税率由管理员照会计的说法选。选的时候核对过：价格那一行要用 10% 的税率，抵扣那一行要用不含 GST 的税率；不然发票上的 GST 和 CRM 算的对不上。付款到期日是客户的付款期限；还没安装的，按计划的安装日推算。
- **先记下，再由后台去做。** 开票、作废和财务的按钮只在同一个事务里记一笔“要它在”或“要它不在”，不等 Xero。后台任务 `xero-invoices` 每分钟看一次，一次最多办 10 张。连不上时隔 1、2、5、15、60 分钟再试，之后每小时一次，不会放弃。客户收发票不受影响。
- **不会有两张。** 建之前先按编号在 Xero 里找。找到的那张带着这一单的链接，或者参考号是这一单的编号，就认作自己上次建的（比如上次建成了、回答却丢了），不再建；不是自己的就停下，通知财务。
- **不动别人录的。** 只改、只去掉认得出是 CRM 建的发票。Xero 里已有的客户资料不改：同一个客户用过的联系人接着用；名字相同、邮箱也相同的用那一个，没有邮箱的看邮编；名字相同却对不上的，新建一个，名字后面带订单号。
- **作废跟着走。** CRM 里作废一张，Xero 里那张是草稿就删除，已批准的就作废。记了收款的、落在锁账期里的，Xero 不让动，停下来写明原因。
- **编号。** 用 CRM 的编号。Xero 里删掉或作废的发票仍然占着编号，所以拿掉之后再建的那一张，编号后面加“-2”，最多到“-9”。CRM 和 PDF 上的编号不变，卡片上写着它在 Xero 里叫什么。
- **停下来的要有人看。** 编号被别的发票占了、科目停用了、Xero 算出的金额和 CRM 不一样、要去掉的已经记了收款，这些再试也没用，状态变成 Needs a look 或 Still there，写明原因，财务收到通知，Invoices 页最上面、菜单上的数字和工作台都算上它。处理好之后点 Try again。
- **每张的状态。** 每 30 分钟问一次 Xero：草稿、等待批准、已批准、已付款，或者在那边被删了。在那边被删的只显示，不自己重建；财务可以点 Make it in Xero 再建一张。
- **只有新开的自己过去。** 连接之前开的发票不动，财务可以一张一张点 Make it in Xero。开票的表格里有一个勾 Make it in Xero as well，默认勾着，已经有人在 Xero 里手工录过的去掉。换一张发票时，原来那张没有建过去的，默认不勾。
- **权限失效。** Xero 的令牌每次更新都换新的，更新在一把锁里做，新的先存下再用。科目和税率每天重读一次，这一次也让 60 天不用就失效的权限一直有效。有人在 Xero 里收回权限时，页面写明要重新连接，管理员收到一次通知；这期间开的发票照样记下，接上之后补过去。
- **安全。** 连接走 OAuth 2.0 的授权码方式：发起时带一个随机数，回来时核对，并且必须还是同一个管理员。申请的权限是发票、联系人和读取设置，看不到银行。两个令牌加密存放，不进日志，也不显示。断开时同时在 Xero 一侧收回权限。
- 业务规则在 `packages/core/src/domain/xero.ts` 和 `packages/core/src/services/xero.ts`，和 Xero 说话的部分在 `packages/integrations/src/xero/`。

**定价（2026-12-23）**

业务方原来有一个网页版的零售定价计算器，整个搬进了 CRM。怎么算、每一单从哪些数字开始、还有哪些要和业务方对，写在 `docs/pricing-rules.md`，这里只写和系统有关的。

- 只有主管、管理员和财务能看、能改（`seesPricing`）。财务只看得到有定金记录的订单，和别处一样。时间线上不写，因为销售和运营读得到时间线；每次改动进操作日志。
- 三处入口：左边菜单的 Pricing，分 Calculator、Every order、Standard figures 三栏；主管在订单页、财务在自己那张每单页面上各有一个 Pricing 分页。
- 算法是 `packages/core/src/domain/pricing.ts` 里的纯函数，浏览器和服务端用同一套：页面边填边算，保存时服务端再算一遍，算不出结果的不收。算法和原来的网页对过一万个随机例子，一分不差；测试里留了 26 个（`packages/core/test/fixtures/pricing-cases.json`），答案是原来的网页给的。
- **公司的数字不进代码。** 仓库是公开的。进价、提成、目标利润这些存在设置里，由主管或财务填，或者从一个 JSON 文件填入。没填全时算不出结果，页面写明缺什么。测试里的数都是编的。
- 新安装和加装电池各有各的提成。有电池没有光伏的订单算作加装电池，可以改。
- 保存到某一单的计算留着当时用的全部数字，之后标准数字变了也不跟着变。
- 登记过的成本可以一键填进去：货按类别归到面板、电池和逆变器，其余归到其他；运费是分摊的进货运费加上送货费。没登记、或者缺单价和重量的几项不动，并写明是哪几项。

**财务的界面（Payments）**

- Deposits：已确认到账的定金，以及销售已记录、运营还没确认的定金。订单已取消的，订单号下面标出“已取消”和退款状态，不和正常收到的定金混在一起（2026-12-31）。点这一行开头的客户姓名进定金页（2027-01-01 起，原来是行尾的 Open），确认过的定金可以在那里更正（见上）。
- Balances due：已安装完成、等尾款的工单，带向客户要的尾款（安装完成时没填的显示接受的方案总价减定金）、安装完成日期，以及状态（Status，4.4，和运营、销售看到的是同一句）：已安装，待尾款并显示最晚付款日，尾款由销售催收并显示从哪天起，或者尾款待核对（销售说客户已付）。可在这里确认尾款到账。
- Final payments received：已到账的尾款。
- Refunds to pay：取消订单后标为"待退"的定金，财务付完后标记已退。下面的 Refunded 一栏列最近标为已退的 10 笔，标错了点 Not refunded after all 改回待退。定金标为已退之后，这张订单的取消不能撤回，要先在这里改回来（见 4.5）。其实不用退的点 No refund is due，从列表里拿掉并记为无需退；取消时标了无需退、其实要退的，财务在定金页点 A refund is due after all，列回待退（2026-12-31）。
- 财务看不到订单的其余内容。定金和尾款的到账都由人核对后标记，不经 Xero 或银行自动核实（2026-12-14 定）。
- 财务的菜单一共六项：Payments、Costs（数字是安装完成了还没填安装成本的工单）、Invoices（数字是要人来开的和没送到客户手里的发票）、Pricing、Delivery and collections（交付和回款的报表，见 14.2）、Order numbers（订单编号，见 4.7，只有财务有）。Costs 见 11.8。

---

## 11. 推送运营与运营的页面

### 11.1 交接包（Handoff Package）

推送时生成一份快照，运营接收前看到的就是它：

- 客户与联系方式、房产地址与房产信息（NMI、零售商、相位等已知项）
- 客户接受的方案（容量、电池、总价）；有签字版的话一并列出
- 销售记录的定金（金额、方式、备注、凭证）与应收尾款
- 全部资料（按类型分组，含房产级复用的照片及其拍摄日期）
- AI 生成的交接简报（见 12）
- 销售备注（施工注意事项、客户偏好时间等）
- 完整邮件时间线的访问权限（推送后运营可见）

### 11.2 运营的订单列表和工单页（Operations）

列表分五栏：

| 栏 | 内容 |
|---|---|
| To accept | 销售已推送、等运营接受或拒绝的订单，按推送时间排序 |
| Being arranged（安排中） | 已接收、安装前的工单。上面一排六个状态，每个写着有几张、几张过了日子，点一个只看那一种（2027-01-01，4.4）。安装日期近的在前，没定日期的在后；每行显示订单的状态（带补充说明和下一步轮到谁）和还差哪几项 |
| Installed, balance due | 已安装完成、等尾款的工单。状态一列（4.4）：已安装，待尾款（带最晚付款日）、尾款由销售催收（带从哪天起）、尾款待核对（销售说客户已付，或者没有待付的尾款），到了最晚付款日标红；证书没归档的另写一行。补贴一列：没有补贴、该申请了、已申请、已到账 |
| Back with sales | 被拒绝或退回、等销售重新推送的订单 |
| Closed | 已关闭的工单 |

**接受或拒绝。** 待接收的订单只有这两个操作（2026-12-14 定）。

- Accept order：窗口要求勾选"定金已到账"，这一勾就是到账的记录（见第 10 节）。接受之后：订单进入"运营处理中"，定金记为已确认并通知财务，销售和主管收到通知，客户收到欢迎邮件（每张订单只发一次，退回后再接受不重发）；首次接受时运营全体收到一条站内提醒：申请并网，或在工单上标明本单不需要。
- Refuse：原因必填，订单回到销售手里（见 11.3）。
- 钱还没到的订单留在 To accept 里等，不用拒绝。

**“安排中”分成六种（2027-01-01）。** 业务方说，几十张工单都叫“安排中”等于没说。未订货、等待送达仓库、等待送达客户家、等待安装未预约电工、等待安装已预约电工、正在安装，这六个就是订单的状态，运营列表上面那一排、工作台上面那一排、看板的列、每张工单的页头，用的都是它，数出来的张数也是同一个函数（`opsJobCounts`），所以哪里看都一样。选了一种，列表和工作台都只列那一种，地址里带着（`?status=`），刷新和转发都还在。

左边菜单的 Operations 下面一共七项，每一项都直接打开：Orders and jobs（上面这个列表，数字是等接收的订单数）、Schedule（排期，11.10）、Purchasing（订货和到货，数字是现在能订货的工单数：还有货要订、清单也核对过的。清单还没核对的工单不算在内，那一步先在工单的清单上办）、Stock（库存）、Equipment（设备目录）、Suppliers（供应商）、Electricians（电工名单）。Purchasing 到 Suppliers 四项见 11.8，型号库见 9.6。Installed equipment（已装设备）在 Customer care 一组里，运营、售后和主管都有（11.11）。Costs（每单成本）和 Invoices（发票）在财务和主管的菜单里，见 11.8 和第 10 节。

**订单页的分页（2026-12-23 起）。** 页头一直显示：客户、订单号、状态、地址、电话、销售、系统大小，右边是推进订单的那一步和一个 More（2027-01-01 改，见下面“页头”）。下面分九页，地址里用 `?tab=` 区分，只读取当前这一页要用的数据：

| 分页 | 内容 |
|---|---|
| Overview | 接受之前：报价单列了什么、卖了什么和定金、交接简报、销售备注，也就是决定接不接要看的。接受之后：工单各项一行一项，每行带着现在要办的事和办它的按钮；旁边是工单备注 |
| Goods（货） | 这张工单要用什么、每样在哪、还缺多少、怎么补。接受过的订单才有，见 11.8 |
| Formalities（手续） | 跟外面办的每一项：找谁、到哪一步、编号、哪天申请的、哪天办妥的（2027-01-02）。接受过的订单才有，见 11.11 |
| Cost（成本） | 这一单的成本（只读），单独一页（2027-01-01 起，原来和货挤在一起）。接受过的订单才有 |
| Invoice | 这一单的发票，只读；开、发和更换由财务来做。接受过的订单才有 |
| Documents | 资料夹 |
| Email | 和客户的往来邮件，系统自动发给客户的四封信 |
| Customer & sale | 客户、房产、账单、卖了什么、销售备注、交接简报、AI 总结、推送时的检查清单 |
| Timeline | 时间线 |

**页头（2027-01-01）。** 对照成熟的工程管理和现场服务系统之后，记录页统一成一种写法：页头说明这是谁的、到哪了，右边只放推动它往前走的那一步，少用的和往回退的都收进 More。

| 订单在哪 | 页头右边 | More 里 |
|---|---|---|
| 等接受 | Refuse、Accept order | 没有 More |
| 安排中 | 到了安装那天：Installation done（安装已完成），深色。那天之前没有按钮（2027-01-01），免得误点 | Installation done（那天之前它在这里，排第一，提前装完了用）、Return to sales、Not accepted after all、Cancel order |
| 已安装，待尾款 | Final payment received | Not done after all |
| 已关闭 | 没有按钮。更正到账和撤销到账在尾款那一行 | 没有 More |

从 More 里点的操作被拒绝时，原因用红色提示显示在页面上方：菜单这时已经收起，不能把原因留在按钮旁边。

**别的记录页也用这个页头（2027-01-01）。** 财务看的订单页、售后看的订单页、售后单、客户页、订货单页、定金页原来各是一行标题加一句话，句子里用“·”连着电话、地址、销售。现在都是同一种页头：名字或标题，后面是编号和状态标签，下面一行带小图标的要点（地址、电话、销售、供应商、下单日、登记人等，按这一页是什么来取），右边是这一页的主按钮。订货单的“删除这张订货单”少用又收不回来，收进 More，用红字。各页的内容、权限和按钮能不能点都没有变。

**页头里的相关记录（Related，2027-01-01）。** 成熟的系统在记录页顶上有一排带数字的入口，通到和这条记录有关、各有自己页面的东西。这里这些东西原来散在各个分页的卡片里：从一张工单到它的订货单要点三下；一个人兼几个角色时，同一张订单的销售页、工单页和财务页之间没有直接的路。现在四个订单页（销售的订单页、运营的工单页、财务的订单页、售后的订单页）的页头在要点下面多一行小的入口，只列确实有的，而且只列这个人打得开的：

| 入口 | 写什么 | 点了去哪 | 谁看得到 |
|---|---|---|---|
| Purchase orders（订货单） | 带这张工单的货的订货单有几张，几张还没到齐，或者都到了 | 只有一张就打开它；有几张就到工单的 Goods 分页里列着它们的地方 | 只有运营。别的角色打不开订货单，销售不看货是向谁订的 |
| Requests（售后单） | 客户就这张订单找过售后几次，几张没结 | 只有一张就打开它；有几张就到客户页的售后单一栏 | 打得开这些售后单的人：售后和主管是全部，运营是转到运营的和已推送订单的，销售是转给自己的 |
| Other orders of this customer（这位客户的其他订单） | 还有几张 | 客户页 | 能看客户的人。数的是这个人在客户页上看得到的订单 |
| Sales page、Job page、Invoice and cost（销售页、工单页、发票和成本） | 不带数字 | 同一张订单在另一个团队那里的页面 | 这个人打得开的那几页，正在看的这一页不列。销售页给负责销售和主管；工单页给运营，从第一次推送起；发票和成本给财务和主管，从运营接受起 |

什么都没有时这一行不出现，所以一条新线索的页头和原来一样。数量和现状都是当场读出来的，不另存（`getOrderRelated`，`packages/core/src/services/related.ts`）。分页上原有的卡片不动：这一行是入口，细节还在原处。

**工单各项，一行一项（The job, line by line，2027-01-01）。** 接受之后的第一页。原来是三栏：最上面“现在要办”列着链接，下面一张表单一次填六项，再下面是安装完成之后的补贴和尾款；要办的事和办它的地方是分开的，表单一保存就把六项一起写回去。现在工单是八行（有别的上门和手续时再多两行，见 11.11），每行一盏灯、现在记着什么、要办什么或在等什么，右边就是办这一项的按钮：

| 组 | 行 | 按钮 |
|---|---|---|
| 安装之前 | 货 | See the goods（看货的情况），去货分页 |
| | 并网申请 | Update，办妥后是 Change |
| | 派单平台 | Record the platform |
| | 送到客户家（Delivery） | Arrange the delivery（安排送货），定好了是 Change，方式定了还没日子的是 Set the day；旁边是 Delivered（已送达），点过之后是链接 Not delivered after all（其实还没送到）。见 11.8。关闭的工单没有按钮 |
| | 安装 | Book the installation，日期和电工都有了是 Move or change，安装完成之后是 Record the electrician 或 Change；另有 Add an electrician。和客户确认日期的那一块排在这一行下面 |
| 安装之后 | 补贴 | Rebate applied for、Rebate details、Rebate received；往回退的两步在行尾的 More 里 |
| | 合规证书 | File it，去资料分页；归档之后是 Open the folder |
| | 尾款 | Hand to sales now 或 Ask sales again；销售说客户已付时是 Final payment received 和 Payment not arrived；Take back from sales、Correct the payment、Take the payment back 在行尾的 More 里 |

- **灯有五种**：红是先办，黄是现在要办，蓝是在等别人或等货，绿是已办妥，灰是还没轮到。一行上有几件事时按最急的那件亮灯。规则在 `packages/core/src/domain/operations.ts` 的 `jobTracks`，它不另立一套判断：灯是按下面“会列出的事”算出来的，要办的事一件也不多、一件也不少，每件归到它所在的行（`TRACK_OF_TODO`）。没发出去的客户邮件不属于哪一行，在卡片最上面单独一条红色提示。
- **行的顺序和要办的事的顺序一致**（货、并网、平台、到货、安装、补贴、证书、尾款），所以从上往下第一行有事要办的，就是工作台给这张工单列的第一件事。整张卡片只有这一行的按钮是深色的，红的排在黄的前面。
- **每行在自己的窗口里保存，只发这一行的字段。** `updateOpsJob` 没收到的字段保持原样，所以两个人同时改两行互不覆盖；时间线上只记改了的那一项。平台清空时平台工单号一起清掉，改成自取时送货日一起清掉，规则没变。
- 卡片右上角是几件要办、几件在等，都没有时显示 All settled。分页名旁边的数字是要办的件数。
- 工作台、通知和邮件里的链接落在对应的行上，那一行带底色。改版前的通知指向原来“安装之后”那一栏的，仍然落在这一组上。
- **谁读工单都是这几行（2027-01-01）。** 原来同一张工单有三种写法：运营是一行一项带灯，主管的 Operations 分页和售后看的订单页是一张打勾的清单加一张“安装之后”的表，销售的 Progress 页是三张卡片。现在都是这一张卡片：主管和售后读到的是运营这八行，不带按钮，每行下面照样写着在等什么；销售读到的是其中七行（见第 8 节“销售看得到的进度”）。运营工单页的分页里原来的只读卡片也是它。行的名字、记着什么、空着时的说法只写在一处（`apps/web/src/components/job-lines.tsx` 的 `jobLineWords`），各处不会再各说各的。
- **不在运营手里的工单。** 已完成、取消、暂缓或者退回销售的工单没有“要办”，灯按办到哪算：办妥了的是绿灯，没办的是灰灯，叫“未办”，右上角不数件数（`jobTracksAtRest`）。在运营手里时右上角照旧数几件要办、几件在等。

**会列出的事。** 由系统按工单的记录算出来，不用人维护。

| 阶段 | 会列出的事 |
|---|---|
| 安装前 | 列清单或核对清单、订货或调货、申请并网、平台派单；货到齐之后：安排送到客户家、定送货的日子、到了日子确认送到了（第二天起标为先办），选电工、定日期、和客户确认日期（客户同意之后，只有发过的日期邮件里送货安排变了才再提醒告诉客户）；到了安装那天：标为安装已完成，过了那天还没标的从第二天起排在最前 |
| 安装完成后 | 还没申请的并网、还没派的单、没选的电工、申请补贴、归档合规证书；销售说客户已付时核对尾款是否到账；没有待付尾款时关闭工单 |
| 关闭后 | 尾款只了结尾款这一件事，别的没办完的照旧列着（2027-01-01 改）：还没批下来的并网、还没派的单、没记的电工、没申请或没到账的补贴、没归档的合规证书 |

- 标"先办"（Do this first）的排在最前：补贴到了该申请的那天还没申请、销售说客户已付等着查账、到了安装那天日期还没和客户确认、送货的日子过了还没人说送到、自动发给客户的邮件没发出去，以及等过了期限的（2027-01-01，见 4.4）：货过了预计到货日、订了货供应商一直没给到货日、日期邮件没有答复、并网没批下来、补贴没到账。发票和成本归财务，不列在这里。
- 轮不到运营办的是在等，亮蓝灯，写作 Waiting for …：已申请待批的并网、在路上的货、定好了日子的送货、要等货到齐才能约的电工和日期、日期邮件已发出还没答复的客户、已申请待到账的补贴、已要未到期的尾款。并网和补贴的那一行写着最晚哪天（Expected by …）。除了等货到齐才能约的电工和日期，每一种都有期限；过了期限，这一行由蓝灯变红灯，要办的事换成去问：问供应商、给客户打电话、问电网公司、查补贴。
- 关闭的工单上还能办的（2027-01-01）：并网批准、平台派单和电工可以补记或更正，合规证书和别的文件可以归档，补贴可以记申请和到账，“有没有补贴”记错了可以改。安装日期和送货方式不能再动，它们已经是历史；运营也不再从这张工单上给客户写信。
- 规则在 `packages/core/src/domain/operations.ts` 的 `opsTodo`。它只管显示，不发通知，通知见 11.5。
- 分页之前发出的通知和邮件里的链接（例如 `#mail`）打开后自动转到对应的分页。

**工单上记的六项。** 安装工和安装日期要等货到齐才能约（见 11.8），这之前安装那一行没有按钮；其余各项并行推进，互不等待：

| 项 | 记录什么 | 何时算办妥 |
|---|---|---|
| Connection approval（并网申请，CA） | 状态：未申请 / 已申请 / 已批准 / 本单不需要；申请编号 | 已批准，或本单不需要 |
| Job assigned（STC 平台派单） | 平台：Formbay / GreenDeal / Bridge Select / 其他；平台上的工单号 | 选了平台 |
| Installer（安装工） | 从电工名单里选一位 | 选了人 |
| Installation date（安装日期） | 日期，以及是否已和客户确认 | 填了日期，并且已和客户确认 |
| Delivery（送到客户家） | 我们送并填哪天送，或电工来仓库取；送到了点“已送达” | 已送达，或电工自取，或没有东西要送，或安装已经完成。只定了日子不算办妥（2027-01-01） |
| Goods（货） | 工单清单（What this job needs），以及为它留的、调的、订的货，见 11.8 | 清单核对过，上面的货全部到齐、从库存出或另有来源 |

每次保存，改动的项写进时间线，属于运营一侧。安装日期定下或改期不再通知销售（2026-12-14 起，见 11.7）。

**电工名单。** 安装工不再手填，从名单里选。名单在左边菜单的 Electricians，由运营维护：姓名或公司、电话或邮箱、执照号，后两项选填。在工单上也可以当场加一位（Add an electrician），加完直接选到这张工单上。不再合作的电工可以停用：下拉里不再出现，已经选了这位电工的工单不变。改版前工单上手填过的名字已由迁移脚本各建成名单里的一条。

**和客户确认日期。** 问客户只问一次，两条路并排放在日期下面，走哪条都行：

- 发日期邮件（Send the dates to the customer）：邮件写明安装日期、送货安排和电工，请客户在日期不合适时回信。要等安装日期和送货方式都定了才能发。发出之后，这一项从“现在要办”挪到“在等”，等客户答复；客户同意了，点 The customer has confirmed the date。
- 用别的方式问：自己写邮件或打电话问过、客户同意了，直接点 The customer has confirmed the date。这时不用再发日期邮件，系统也不再催；页面上留着一个次要的按钮，想补发仍然可以。

确认时记下谁在什么时候确认的；改了日期，确认自动作废，要重新确认。客户同意之后，只有一种情况还会提醒：发过的日期邮件里写的送货安排后来变了，这时“现在要办”里出现一条，让运营把新的安排告诉客户。没确认的日期在列表里仍算"还差一项"，但不拦任何操作：标为安装已完成不等它；到了安装那天还没确认的，标“先办”。发给客户的日期邮件里，没确认的日期会注明还没有和客户最后确认。

**其他操作：**

- 补传资料（见第 8 节）、写工单备注（主管和管理员在订单的 Operations 页可见，销售看不到）。
- Installation done：标为安装已完成。点开是一个窗口：投入使用的日子（2027-01-02，预填电工说的那天，没有就是安装日，质保和补贴按它算，见 11.11），要向客户要的尾款（预填接受的方案总价加上客户同意的变更、减去定金，可改；0 表示没有待付的，留空表示信里不写金额），下面列出工单上还没办妥的项；为这张工单订的货还有没到的，也一并列出（Still on order for this job: …），说明安装完成之后它们改记为给库存，其实送到了现场的要先标到货（见 11.8）。确认后客户收到感谢并要尾款的信，负责销售和主管收到通知，申请补贴的提醒和尾款的期限开始计时。
- 补贴：按销售推送时答的分两种。没有补贴的订单，安装完成后不显示申请补贴的操作，也不提醒。有补贴的订单，运营点 Rebate applied for 标记已申请，可以同时记金额和申请方式（Standard 或 Next day，都选填），可撤销；钱到了再点 Rebate received。销售答错了，运营可以在工单上改这个答案。推送时还没有这一问的旧订单按有补贴处理。
- Hand to sales now、Take back from sales、Ask sales again、Payment not arrived、Final payment received、Correct the payment、Take the payment back：见第 10 节。
- Return to sales：接受之后、安装完成之前，见 11.3。
- Cancel order：工单做不下去时取消，需填原因和退款状态；安装完成之后不能取消。取消之后页面顶上写着原因，旁边是 Take the cancellation back。
- Not accepted after all、Not done after all：接受和“安装已完成”点错了的退回，排在按钮栏最前面，样子比别的按钮轻。各在下一步之前有效，见 4.5。

- 给客户写信：运营订单页的 Email 分页，见 7.1。

主管和管理员在订单的 Operations 页只读地看到以上全部：六项的现状、工单清单和为它订的货、这一单的成本、发票、运营备注、发给客户的邮件、安装完成后的尾款与补贴。销售没有这一页，见 11.7。

### 11.3 拒绝与退回

两个操作的结果相同：订单进入 RETURNED，回到销售手里。原因必填，可勾选涉及的清单项；负责销售和主管收到通知，销售名下生成一条提醒。

- **拒绝（Refuse）**：待接收的订单，运营接不了。接收时只有接受和拒绝两个选择。
- **退回销售（Return to sales）**：已经接受、安装完成之前的工单，运营自己解决不了、必须销售参与时用，例如联系不上客户。已经安排的各项保留。安装完成之后不能退回。退回时订单上已经有开好的、没作废的发票的，财务收到一条通知（`payment.invoice_stands`）：发票是按当时接受的内容开的，系统不会自己改它，价格或卖的东西变了，由财务作废，等运营重新接受之后再开。
- 两者都不是常规路径。资料不够由运营自己跟进，直接向客户要并补传；工单做不下去由运营取消。
- 销售处理完重新推送（Handoff 页的 Push to operations again），运营再次接受；接受后原先安排的各项还在，只是工单清单要对照这次新提交的报价重新核对（见 11.8），核对完之前不能订货，也不能换电工和日期。接受之前 What the quote lists 一栏就写明这一点，核对的提示也说明清单是为前一次提交列的。确实做不了的，销售取消订单。
- 客户换了方案也走这条路：订单在运营手里（待接收或已接受）时销售不能推送，要运营先拒绝或退回；销售把新的一版标为客户接受（Customer accepted），再推送。
- 订单回到销售手里之后，运营此前留下的内容对销售仍然隐藏（见 11.7）。
- 拒绝或退回点错了，运营在工单页顶上那条说明里点 Take the refusal back 或 Take the return back，订单回到拒绝或退回之前的样子。销售已经再次推送的不能撤回。销售推送得太早，在运营决定之前可以自己撤回（Handoff 页的 Withdraw the push）。见 4.5。

### 11.4 自动发给客户的邮件

| 邮件 | 何时发 | 内容 |
|---|---|---|
| Welcome | 运营首次接收订单，10 分钟后发出 | 欢迎，说明定金已收到、接下来会发生什么。各州可以有自己的文字 |
| Installation and delivery dates | 运营点"Send the dates to the customer" | 安装日期（没和客户确认的会注明）、送货方式与日期、电工 |
| Thank you and balance | 运营点 Installation done，10 分钟后发出 | 感谢选择 Bluven；尾款金额和最晚哪天付（`{{balance}}`）；怎么付：公司资料里的收款账户，订单号作附言（`{{payment_details}}`）；发票在款到之后发，合规证书办好之后发。没有待付尾款时写明已付清 |
| Tax invoice | 尾款确认到账时自动发；财务也可以在这一单的发票页点 Send it to the customer | 发票号、总额、是否付清，附发票的 PDF。见第 10 节 |

- 模板由管理员在 Administration → Operations and customer e-mails 维护，每封可单独关闭。可用字段：`{{first_name}}`、`{{full_name}}`、`{{address}}`、`{{order_no}}`、`{{salesperson}}`、`{{install_date}}`、`{{delivery}}`、`{{installer}}`、`{{balance_days}}`、`{{customer_page}}`；发票那一封另有 `{{invoice_no}}`、`{{invoice_total}}`、`{{invoice_balance}}`，别的信里不能用。拼错的字段在保存时被拒绝。
- `{{customer_page}}`（2027-01-02）是一句话，带着客户自己的进度页的地址（11.11）。四封信的默认文字里都有；公司自己改过的文字一个字不动，要放进去由管理员加这个字段。第一封用到它的信同时把页面建好；页面被停用的，信里改写“想知道进度，回复这封邮件就行”，不会自己再打开。
- 欢迎信按州：同一页的 Welcome 下面，每个州可以另写一套标题和正文，按安装地址所在的州选用。某个州没写就用通用的那一套；标题和正文要么都写要么都空。开关只有通用的那一个，关了各州的也不发。
- 正文在操作发生的那一刻定稿并排队，后台任务每分钟发送一次。之后再改模板不影响已经排队的邮件。
- 发件邮箱：管理员在同一页选一个已连接到 CRM 的邮箱（建议用运营的公共邮箱）；没选则用执行该操作的人自己连接的邮箱，点 Send again 的人就算执行的人。没有邮箱可发时，Send again 当场拒绝并说明去哪里连接。客户的回信会回到这个邮箱，并出现在订单的 Email 页。
- 只发到已确认的客户邮箱。客户没有邮箱或邮箱未确认时不发，订单上留一条记录说明原因；运营确认地址后可以在订单页点 Send again。
- 发送失败按 5 分钟、30 分钟、3 小时重试，仍失败则标为未发送，通知运营，可手动重发。服务器没有配置 Zoho 时，邮件照样写好留在订单上并注明未发送，由运营自己联系客户。
- 还没发出的邮件在订单上显示 On its way，下面写着在等什么：一两分钟内发出、Zoho 要求暂停到几点、几分钟后重试，或者早该发出而没有发，请管理员去看。有这样的邮件时订单页每 15 秒自己更新一次，最多 5 分钟。
- Zoho 已经收下的邮件一律算已发送。随后在订单上留档失败时不重发，读已发送文件夹时会补上那一份。
- 订单取消时，还没发出的邮件不再发。取消撤回之后，这次取消拦下的邮件重新排上，10 分钟后发出，结果和时间线上写明；取消之前就没发出去的（发送失败、缺地址）不动。
- 欢迎信和感谢信在那一步之后 10 分钟才发（`NOTICE_DELAY_MINUTES`）。这 10 分钟里订单上写着几点发出，以及在那之前退回这一步就不发了。接受或“安装已完成”被退回时，这一步的邮件还没发出的标为 Not sent 并写明原因，之后不能点 Send again；这一步重新走时另写一封。接受被退回过的订单，下次接受时照样发欢迎信。
- 信里的安装地址只写一遍。客户把整条地址填进街道一栏、又另填了区、州和邮编时，街道后面重复的部分在显示时去掉，资料里存的原样不动。
- 四封信都属于运营一侧，销售的时间线和 Email 页上没有（见 11.7）。
- 发票从选定的发件邮箱发出；没选的话，运营确认尾款的用这位运营的邮箱，财务确认尾款或点发送的用接受这张订单的那位运营的邮箱。发不出去时通知财务，由财务在这一单的发票页重新发送。

### 11.5 给运营的提醒

- 申请并网：订单首次被接收的那一刻，运营全体收到一条站内提醒，包括点接收的那个人。只在 CRM 里显示，不发邮件。
- 申请补贴：安装完成后满 N 个工作日（默认 2，可改）而补贴还没标为已申请，提醒运营一次。没有补贴的订单不提醒。
- 尾款：到期前一个工作日提醒运营和财务查账；到期当天还没到账的转给销售。见第 10 节。
- 付款给供应商：订货单最晚付款日的前一天提醒运营一次，见 11.8。
- 每个提醒只发一次，由后台任务每 10 分钟检查。
- 等待过了期限（4.4）不发提醒：它在工作台上排到最前，工单页上那一行变红，主管在总览里看得到。该天天看的地方已经写着，就不再多一条通知。

### 11.6 通知

推送、接受、拒绝或退回、合规证书归档、安装完成、尾款转给销售、销售说客户已付、尾款没到退回销售、尾款到账、到账被更正或撤销、发票没能自动发出（只通知财务），都发站内通知，同时发邮件（可改为每日摘要）。安装完成通知负责销售和主管。退回一步也通知（见 4.5）：推送被撤回通知运营；拒绝、退回、接受、“安装已完成”被撤回通知负责销售和主管；接受被撤回而定金因此不再算已确认的，另通知财务；取消被撤回通知负责销售和主管，订单回到运营手里的通知运营，原先待退定金的通知财务。安装日期确定不再通知销售。申请并网的提醒、货到齐的提醒和客户来信给运营的通知只在站内。给运营的通知发给运营角色全体，给财务的发给财务角色全体。售后单的通知见 11.9。

### 11.7 推送之后销售看得到什么

2026-12-14 定：订单交到运营手里之后，销售不再跟运营的进度。**2026-12-30 改：销售只读地看得到工单进度。** 客户来问货发了没有、哪天安装，销售得答得上来。运营的备注、成本、订货明细、运营的文件和邮件仍然不给销售看。主管和管理员照常看全部。

- **销售看得到的进度（Progress 页，2026-12-30）。** 运营接受之后，销售的订单页多一个 Progress 分页，只读：工单要用的每样货和它的现状（还没订、在路上、在仓库、在客户家），在路上的预计哪天到；哪天送到客户家、送到了没有；并网申请的状态；电工的名字；安装日期和客户是否已确认；送货方式；安装完成日期；合规证书是否已上传；补贴是否已申请、已到账；尾款的金额、最晚付款日、现在在谁手上、是否到账。页头的节点线和状态（见 4.4）同样看得到。
  - **2027-01-01 起和运营的写法一样。** 原来这一页是三张卡片，各是一张两栏的表，和运营工单页上的“一行一项”对不上，销售接到客户电话时还得自己把两种写法对起来。现在是同一张卡片 The job, line by line：安装之前四行（货、并网申请、送到客户家、安装），安装之后三行（补贴、合规证书、尾款），每行一盏灯，灯就是运营页上这一行的灯，由同一个函数算出来（`jobTracksOf`，经 `getOrderProgress` 带出，只带哪一行和什么灯）。货那一行下面列出每样货和它到了哪里；从哪个仓库来、向谁订的不写。派单平台那一行不给销售：是哪家平台是运营的事。灯的叫法对销售换了说法：黄是“运营要办”，红是“运营要办，已过期”；尾款到了销售手里时，尾款那一行是黄灯，写“你要办”，卡片右上角把它单独数出来。行上没有按钮，也不写运营要办的是哪件事。等过了期限的那一行（4.4）对销售同样是红灯，所以客户来问时，销售看得出是哪一项卡住了。
- **仍然不给销售看的。** 成本和进价、供应商、采购单、仓库、运营备注、并网和 STC 的编号、补贴金额、运营传的文件、运营邮箱的往来、时间线上运营一侧的条目。Progress 页由单独的读取函数供数，里面本来就不带这些。
- **怎么分。** 时间线条目、文件、邮件各带一个"运营一侧"标记（`opsSide`），写入时按来路定：运营改工单、列和核对工单清单、订货和到货、出库、写备注、记补贴、补传文件，财务记成本、开发票，从运营邮箱收发的信，系统发给客户的四封信。标记不随订单之后的阶段变化。
- **谁读得到。** 运营、售后、主管、管理员和后台任务读全部，其中售后看不到成本。只有销售角色的人读不到带标记的内容：时间线、Documents 页、Email 页都不列出；直接打开、替换、删除、改类型、复用、回复、认领，一律按不存在处理。销售的订单页没有 Operations 这一页，只有上面说的 Progress 页。
- **销售仍然看得到的。** 时间线上：运营接受了，或者拒绝、退回了，连同原因；安装完成这一条，连同向客户要了多少尾款、哪天到期；合规证书的通知和文件；尾款转到销售手上的通知和提醒；尾款到账、到账被更正或撤销、工单关闭。销售自己的信、文件和备注照常在，运营也看得到。
- **合规证书是文件里唯一的例外**，因为要由销售交给客户。
- **两边都收到的信。** 客户同时写给运营和销售的信，从销售的邮箱读到之后去掉标记，销售看得到。
- **2027-01-02 加的。** 推送之后，销售的页头有 The customer’s page，可以把客户的进度页发给客户；订单有变更单的，方案和定金那一页最上面列出来，只读；变更单客户同意了、拒绝了或者收回了，通知负责销售。手续的名字和到哪一步看得到，编号看不到；补贴会少多少只写给运营和主管。
- **不再通知销售的。** 安装日期定下或改期；只进了运营邮箱的客户来信；运营传的账单读出的地址与订单不符。
- **AI。** 订单总结、回信草稿和交接简报销售都读得到，所以写这三样时送给模型的材料不含运营一侧，只带接受、安装完成、尾款转给销售、尾款到账几个节点（见第 12 节）。只有运营一侧有新动作时，总结不标为过期，也不重写。
- **回到销售手里之后。** 运营留下的内容仍然隐藏。销售再传一份内容相同的文件不会被判为重复。
- **售后单。** 订单推送之后，单子里的往来同样算运营一侧，销售看不到；转给销售办的那一张，销售能打开整张单子。订单还在销售手里时，客户对售后说的话销售看得到。
- **不变的。** 推送清单照常把全部文件算进去；财务的可见范围不变。
- 升级时，已有的数据按同样的规则补了标记。

### 11.8 订货、到货、库存和成本

这个模块分三步做：订货和到货，库存，成本，在 2026-12-15 到 12-16 做完；其间按业务方的答复，把工单清单扩到报价单上的全部内容，并让助手从报价单读出来。全部属于运营一侧：只有运营能改，其中手填的成本由财务录（2026-12-23 起），主管和管理员在订单的 Operations 页只读，销售看不到（见 11.7）。Purchasing 和 Stock 这几页只有运营能进：仓库和库存只有运营看得到，主管在订单上看到这一单的货和成本。

**三张名单。** 都在左边的菜单里：Suppliers、Equipment，仓库在 Stock。

- Suppliers（供应商）：名称、账期天数、联系方式（选填）。账期从下单日算，0 表示下单即付。停用后新订货单不能再选，已有的订货单不变。改账期只影响之后录入的订货单。
- Equipment（目录）：Pylon 设计里用到的组件由系统自己加进来（2027-01-01，见 9.5），也可以手工加、改。类别（Panels、Inverters、Batteries、Other equipment）、品牌型号、单价（不含 GST）、单件重量（kg）。光伏板另填额定功率（W），电池另填可用容量和标称容量（kWh）；名称里写着“440 W”“13.5 kWh”这样的，新建或修改时系统先填上，由运营对照规格书核对。定价页用这几项算系统容量和每瓦成本，见 `docs/pricing-rules.md` 第 3 节。一个型号一条，同一款电池的两个容量是两条。单价和重量由运营填，可以先空着，缺了的地方成本页会提示。停用后不能再选，已经用了它的工单和订货单不变。
- Stock（仓库）：第一次用时由运营手动加仓库，之后到货、出库都从名单里选。名称不能重复（不分大小写）。仓库可以勾它供哪几个州的工单（Serves the jobs in，2027-01-01 起是一排勾选框，可以勾几个，原来只能选一个），一个都不勾就是所有地方的工单都供。架子上和为工单留的都清零、也没有货在来这里的路上，才能停用。

**工单清单（What this job needs，原来叫 What the customer bought）。** 运营工单页 Goods 分页上最主要的一张卡，列客户在报价单上买的全部内容，不只是设备。每行是三种之一：

| 种类 | 例子 | 怎么处理 |
|---|---|---|
| Goods（货） | 面板、逆变器、电池、电池防撞柱 | 要到货。每行写需要几件、几件另有来源（电工自带、客户已有、随别的货来）。库存里可用的、已经在来仓库的路上还没人要的，由系统自己留给这张工单，剩下的从别的仓库调来或者订货 |
| Work on site（施工） | 备用电路（backup） | 现场做，不订货 |
| Fee on the quote（费用） | 运费、报批费 | 报价单上的收费项，不订货 |

- 货要对上目录里的一条才能订货、调货或从库存出。**平时不用人动手（2027-01-01）**：业务方问“我有库存，为什么还要填订货单？对应目录不应该是自动的吗”，那一单的三样货仓库里都有，只因为报价单上的写法和目录差几个字，系统就当成没对上，于是让人去订。现在写清单时、目录加了或改了一条之后、盘点之后，以及后台每五分钟，系统都拿没对上的行去找目录：写法一样的（不计大小写、空格和标点），或者原话里带着某一条的型号、而且只有一条带得上的，就对上，然后照常留库存。有两条都像的、一条都不像的，不猜，留给人。人手动拆开过的行（Not this entry）不再自动对回去。
- 手动对上（Match）在工单的清单上和 Purchasing 的 To order 一栏都有，目录里没有的可以在同一个窗口加进去，加目录和对上在一个事务里完成。暂时对不上的先留着原话。同一张工单里一个型号只有一行。
- 对错了的，在这一行的菜单里点 Not this entry：这一行不再对着这个型号，留着报价单的原话（没有原话的留型号名）、数量和另有来源的件数，等重新 Match。原话留着，重新对上之后和报价单比对时它仍是报价单的那一项，不会多出差异；删掉重列就会。已经为这张工单按这个型号订了货、或者从库存留了货的行也可以，点之前页面会问一句：订的货留在订货单上，和删掉一行时一样改记为给库存；从库存留给它的都放开，回到可用。时间线写明这几样（Not … after all: …；What was ordered for this job is for stock now: …；Back in free stock: …）。已经有货到了现场、或者已经从仓库为它出过库的行就是这个型号，不能这样做（Some of these arrived on site for this job, so the line stays that entry.；Some of these left a warehouse for this job, so the line stays that entry.）：这样的行点 Not this entry 时页面不先问，点了就在按钮下面显示这个原因。订过货或从库存留过货的行要先点 Not this entry，才能对成别的型号。
- 对上了型号的行，Change 里写明对上了目录里的哪一条（Matched to … in the catalogue.）。原话和型号名写法不同的，从报价单写的行接着写报价单上的原话（…, from “…” on the quote.），运营自己加的行写这一行的说明（…, listed as “…”.），比如运营加的一行点了 Not this entry、再 Match 成别的型号。清单上这样的行，型号名下面也写一行：从报价单写的写 On the quote: …，运营加的写 Listed as: …。运营的工单页（能改和只读的时候都是）和主管的 Operations 页都这样写。一行是从报价单写的还是运营加的，建这一行时定下，之后不变。
- 从报价单写的行，说明就是报价单上的原话，不能改：和报价单比对时，型号对不上就靠原话认出这是报价单的哪一项，改了就会多出两条差异（Add to the list 和 Take off）。这样的行没对上目录时，Change 里 Description 下面只显示原话，再写一句 A line from the quote keeps the quote’s words.；不经过这个页面硬改的，服务端照样拒绝，说的也是这一句；原话不变的照收。运营自己加的行没对上目录时，可以在 Change 里改说明。
- 没对上目录的行可以在 Change 的 What it is 里改种类，比如助手把备用电路（backup）当成了货：货要订到了才能排期，现场的活不用。对上了的是货，不能改种类。从报价单写的行改了种类，一般靠原话照样认得出是报价单的哪一项（见下面怎么对，也写了对不准的情况），重读时报价单上写成哪一种都一样，不会多出 Add to the list 和 Take off。
- 工单处于"运营处理中"时可以增、改、删，安装完成之后只读。增有两种（Add an item 菜单）：从目录里选一样货，选的时候就写着每个仓库各有几件可用；或者写目录里没有的东西，例如施工和费用。
- 删掉一行时，已经为这张工单订的货留在订货单上，改记为给库存：供应商照样会送来。已经有货送到现场、或者已经从仓库发给这张工单的行不能删。

**从报价单读出清单。** 销售推送之后，助手读这一单客户接受的报价（报价版本自己的文件，没有就读那一版的签字合同），列出上面的全部内容：每项原话、数量、种类，货顺带猜一个目录里的型号。读的结果存在这次提交上：读到了、没有文件可读、读不出来、文件不是报价单，四种之一。见第 12 节。

- 货和目录的对应：原话和目录里某个在用型号的名字，不计大小写、空格和标点之后一样的，就是这个型号（报价单上的 "6kW Hybrid Inverter" 对得上目录里的 "6 kW hybrid inverter"）；没有这样的，用助手猜的型号，前提是它还在用；都没有就留着原话，等运营 Match。
- 同一样东西报价单上写了几行（同一个型号，或者同一种类、原话相同，原话怎么比见下面；没对上型号的货，和对上了型号的某一行原话相同的，也算同一样），合成一项，每一行都记着：其中一行的数正好是其余几行之和的（合计加明细，或者同一行写了两遍），取这一行的数；否则几行相加（比如两面屋顶各一行面板），最多 9999。What the quote lists 和时间线上写明报价单上是怎么分行写的（Listed twice on the quote: …）；取了其中一行的数的，还写明取了几、几行各是各的话是几（Taken as 8, as one line seems to cover the others; if they are all separate, it is 16）：两行一样的数，可能是同一行写了两遍，也可能是两面屋顶各一行。
- 接收之前：运营订单页有 What the quote lists 一栏，只读，先看看这一单要做什么。退回之后再推送来、工单已经有清单的，这一栏写明接受时保留清单，并标为要对照这次的报价核对（This job already has a list: accepting the order keeps it, and marks it to be checked against this quote before anything more is ordered.）。
- 第一次接收时：工单清单还是空的，就按读的结果写进去（来源记为报价单），标"要核对"；还没读完的，读完再写。退回之后再次接收时，已经有清单的，不管新的这次提交读没读、读出来什么，都标"要核对"：清单是对着上一次提交的报价核对的。时间线写一条 Accepted again: the list is to be checked，已经读到的，连同差异和拿不准的数一起列出。
- 运营也可以在订单页点 Read the quote / Read it again 重读一次，替换这次提交原来的结果。已经读过的再读，先问一句确认，说明这次读到的会替换上次的、读得不一样时清单要重新核对；第一次读不问。工单已经有清单时，读完（第一次读的、接收之后才读完的、重读的都一样）和清单对不上，或者有拿不准的数（见下面），清单标"要核对"，时间线写一条 The quote reads differently from the list，列出差异和拿不准的数，再写 Go through the list before ordering.。读出来的和运营上一次核对清单时报价单读出来的一样（工单照助手存下的原样记着那次读出来的各项，见 3.2 的 listCheckedItems；那时还没读、读不出来或一项都没列出来的不记；订单再次接收时就不记了，不管清单上有没有东西，因为清单是对着前一次提交的报价单核对的），或者和这次提交上一次读的一样的，不再标，核对过的清单不会因此又要核对一遍。比的时候两边都按目录现在的样子对型号。在这之前，助手没给型号的项，借用两边合起来给同一种类、同样原话的项的型号，两边都借，前提是两边合起来只给了一个型号；给了两个或更多不同型号的，不管是在同一边还是两边各一个，都不借。这只为这次比较，存着的不改。所以之后目录里加了、改了名或停用了型号，只要助手两次给同样原话的项合起来只有一个型号、或者都没给，不会因此又要核对：比如报价单上两行防撞柱，当时没对上目录，拿不准的数运营核对过了，之后目录里才加了这个型号，不管叫不叫这个名字，再读出来同样的两行，助手两行都认成了它也好、只认了一行也好、没认也好，都不会又标。助手把同样的原话认成了两个不同的型号的，不借，各按各的对，就可能又要核对：比如报价单上两行防撞柱，一次助手把第一行认成一个型号、第二行没认，重读时把其中一行认成另一个型号、另一行没认。一样指同样的东西（对上型号的按型号，没对上的按种类和原话）、取的数也一样：各行的先后不算；对上型号的，原话怎么写也不算；没对上型号的按原话认，原话的比法和下一条一样，"440W" 和 "440 W" 算不同的写法；几行相加的只看加起来是几，10 和 6 两行、一行 16、5、5 和 6 三行都一样；拿不准的数（一行像是盖住了其余几行，见下面）分行也要一样，一样东西从一行变成两行（8 变成 8 和 8），或者分行的数变了（16 加 8 和 8，变成 16 加 10 和 6），取的数没变也不算一样。清单已经在"要核对"的，不另写一条。读到了报价单、却一项都没列出来的，不和清单比：不标"要核对"，页面上也不列差异。
- 清单和读的结果怎么对，分三轮：先按型号，每一项都先找同一型号的行；然后在同一种类的行里找，原话是这一项某一行的原话（不管运营把它对成了哪个型号，以运营的为准），或者型号名就是这一项某一行的原话（两边都有型号而且不同的除外），也算这一项；每一项都在自己的种类里找过之后，还没找到的项再找原话是它某一行原话的行，种类不同也算，因为运营可能改过种类（见上面）。按型号名认的，仍然要同一种类。同样的原话两种都有的（比如施工和费用各有一项 Connection），各自先拿自己种类的那一行。每一轮里，一项能拿的行不止一行时，先拿数量和它对得上的（怎么算对得上见下面），没有才按清单上的先后拿第一行：比如报价单上货和施工各有一项 Backup circuit，1 和 2，接收时写成两行，运营又把货的那一行改成了施工，两项各拿数量和自己对得上的那一行，清单上两行谁先谁后都一样，不会两行都列为不一样。比原话（合成同一样东西时也是这样比）不计大小写，标点和连续的空格都当作一个分隔，但分隔本身要对得上："440W" 和 "440 W" 算不同的写法。数量等于取的数或几行之和，才算对得上。几行各是各的（比如两面屋顶各一行，10 和 6），这两个数是同一个，清单上只有其中一行的数时列为不一样（Set to 16）；一行像是盖住了其余几行的（合计加明细，或者同一个数写了两遍），报价单没说是哪一种，取的数和几行之和（最多 9999）都算对得上。别的数都列为不一样，Set to N 改成取的数。这样对有一处对不准：同样的原话两种都有（比如货和施工）、其中一项又分几行写、一行像是盖住了其余几行时，取的数和几行之和都算和这一项对得上，另一项那一行的数可能也对得上，运营改了一行的种类之后，这一项就可能按清单的先后先拿走另一项的那一行，另一项拿剩下的行对不上，多列出一条清单其实不用改的差异，比如报价单上货一项 Backup circuit 2、施工分两行各 1（取 1，各是各的话是 2），清单上货的 2 改成了施工、排在施工的 1 前面，就会列出 Set to 2；改成先拿和取的数一样的行，只会把问题挪到反过来的情况，所以规则不改，这样的差异留着不改就行。
- 拿不准的数：一行像是盖住了其余几行，清单上又是取的那个数，不是几行之和，几行要是各是各的就少了。清单要核对的时候，页面在差异下面另列一栏 Where the quote is not clear，每条是清单这一行的名字加上报价单上怎么分行写的（…: Listed twice on the quote: 8 (…), 8 (…). Taken as 8, as one line seems to cover the others; if they are all separate, it is 16），带一个 Set to N 按钮，N 是几行之和（最多 9999），点的时候不先问，和别的改数一样写进时间线。下面一句：Leave it as it is where one line covers the others. Marking the list as checked settles it.。清单上已经是几行之和的、报价单上只写了一行的、几行相加的（10 和 6），都不算拿不准。清单核对过就不再列：不然报价单上有合计加明细的，会一直列着。
- 要核对时，清单上方 Check this list against the quote 的提示先说为什么要核对：从报价单写的（It was taken from the quote the customer accepted. …）、报价单读出来和清单不一样（The quote reads differently from this list. …）、用后一次提交再次接收（The order was accepted again with a later submission, and this list was made for an earlier one. …）。工单记着是哪一种：先标的不变，从报价单写的清单没核对又读出不一样，仍说是从报价单写的；再次接收的一律说再次接收；核对后清掉。页面上在 Where the quote and the list differ 下面列出差异，每条一个按钮：Add to the list（报价单有、清单没有）、Set to N（数量不同）、Take off（清单有、报价单没有）；拿不准的数另列（见上一条）。提示再按下面两栏列着什么指过去。读出来不一样的：有差异就说 Go through the differences below.，只有拿不准的数说 Go through the points below.，两样都没有说 Make sure it says what the quote says.。再次接收的：有差异就接着说 The differences are below.，只有拿不准的数接着说 Go through the points below.，两样都没有就不加。从报价单写的：两栏有一栏有内容就接着说 Go through the points below.。不用每条都照改，比如电工自带的货清单上可以留着。核对完点 The list is right。
- 助手的话（notes）：要运营知道、清单上又看不出来的，比如哪一项的数量读不清、成交附带的条件；还有没读的文件，各写明原因（一份报价最多读 8 个文件，太大的、不是 PDF 或图片的也不读）。显示在 From the assistant 下面：接收前在 What the quote lists 里，核对时在 Check this list against the quote 的提示里，平时在清单最下面 The assistant read the quote … 那一行下面；上面几条时间线记录的末尾也带上。点 Read it again 之后的提示会说有几个文件没读。
- 核对之前，这张工单不能下订货单（To order 栏里那几行是灰的）、不能调货，也不能约电工和定日期。库存里可用的照样先给它留着，清单上看得到（2027-01-01）：留错了不费什么，核对时改了清单，多留的自己放回去。核对就是一次点击（The list is right，核对好了），原来的按钮叫 Mark the list as checked。
- 核对点错了可以改回：核对之后，货这一栏底下写着哪天谁核对的（List checked against the quote on … by …），旁边是 Not checked after all。清单回到点之前的样子（见 4.5）；点的时候系统把原先的原因、上一次核对的时间和人记在 `listCheckBefore` 里，改回时照它恢复。
- 助手没开时，清单由运营照着报价单手工列。

**货源状态。** 不单独存，由工单清单、订货单行和库存记录推出来，一张工单一个：

| 状态 | 含义 |
|---|---|
| Nothing listed yet | 清单还是空的 |
| List to check | 清单是从报价单写的、和报价单对不上，或者订单退回之后又接收了，运营还没核对 |
| To order | 有货没着落：库存里没有可用的，也不另有来源，又没为它订够、调够 |
| On the way（在路上） | 都有着落了，还有没到的：为它订的、为它调的，或者从路上的库存里留给它的 |
| In the warehouse（在仓库） | 全部到齐，还有在我们仓库里、没送到客户家的。全部在客户家的显示 At the customer’s（在客户家），没有要到的货的显示 Nothing to order |

原来最后一种叫 Goods arrived（货已到）。业务方问：“货只是在仓库，又没有送到客户家，为什么会显示货已到？”所以 2027-01-01 起只说货在哪里，“到货”一词只用在订的、调的货到了的时候。

它是运营一侧的状态，不是订单主线上的阶段。订单的状态（4.4）里货的那几步就是按它判断的：未订货、等待送达仓库、等待送达客户家。Being arranged 列表每行显示订单的状态，工单页的 Goods 分页仍直接显示货源状态。工单六项里的 Goods 一项也按它算，到齐才算办妥。

**已安装完成或已取消的工单不再有货源状态**（2026-12-31）。安装完成时没到的订货改记为给库存，留着没用的货回到可用；取消时全部放回。之后这张工单不再缺货，所以页面上不再显示 To order 之类的标签，清单每一行也不再显示还要订几件，只写货当时是怎么来的（从哪个仓库出了几件、订了几件、到了几件）。工单六项里的 Goods 算已办妥，写 Settled when the job was marked done 或 Released when the order was cancelled。原来这类工单会一直显示 To order，像是还有货要订。“安装已完成”或取消被退回之后，状态照常算。

**货到了才排期。** 工单处于"运营处理中"而货没到齐时，不能选安装工，不能填安装日期，也不能换成别的人或别的日期。页面上这两个框是灰的，服务端同样拦住；清单还要核对时，页面的提示和服务端的拒绝说的都是先核对清单（Once the list is checked against the quote and everything has arrived.；Check this job’s list against the quote first.），不是货没到。已经填了的可以清空。并网、STC 派单、送货方式不受影响。到齐指的是每一件都在我们的仓库或者客户家：还没送到客户家，不拦着约电工和定日子。货到齐的那一刻，运营全体收到一条站内提醒：这张工单可以约电工和客户了。

**订货单（Purchase order）。** 在供应商那里下完单之后录入，不存草稿。

- 必填：供应商、我方订货单号（不能重复）、供应商报价单号、下单日期（不能晚于当天）。备注选填。之后改订货单时，下单日期也不能晚于已经记下的最早到货日和付款日，这两个日子录入时本来就要对着下单日期查。
- 最晚付款日：不填就按下单日加供应商的账期天数算，可以手改。
- 预计到货日（Goods expected on）：选填，供应商给的日子，不能早于下单日，之后可以在订货单上改或清空。等这批货的工单在订货单那一行写着它，订货单列表也写；订单的状态“等货”和销售的 Progress 页用的也是它，过了这一天货还没到齐，状态标红。货到齐之后不再显示。
- 送到哪里（The goods go to，2027-01-01）：选填，供应商把货送到我们的哪个仓库，还是直接送到客户家，不知道就写不知道。等这批货的工单按它显示“等待送达仓库”或“等待送达客户家”，不知道的按仓库算；到货时地点也先按它选好。它不改工单自己的送货安排：送到仓库之后哪天送到客户家，仍在工单上定。给库存的行，写了送到哪个仓库的，还在路上就由系统留给那个仓库所供的、等货的工单，见下面“库存”；没写的、写直接送到客户家的，不留，也不在工单的“换来源”里列出来，先写上送到哪个仓库。改成送到别的仓库、而那个仓库不供某张工单的，留给它的放开。（2027-01-02）
- 行：型号、数量、给哪张工单或者给库存，不记单价。录入时勾选"待订货"里的若干行，系统按每行还缺的数量生成订货单行，挂到对应的工单上。只勾一张工单的行就是一客一单，勾几张工单的行就是并批订货，用的是同一张表。订货单是向供应商下了单之后才录的，所以录进来的要和下的单一致：页面带着每一行打开时还缺的件数一起提交，勾选的行里只要有一行变了（已经不在清单上、那张工单不在安排中了、没有要订的了，或者要订的件数和页面打开时不一样），整张订货单不收，提示里写明是哪张工单的哪一样货，页面同时换成现在的数，再点一次就按现在的录。多订出来的，在订货单页加一行给库存。
- 给库存的行在订货单页上加。给工单加行时，那个型号必须在那张工单的清单上。
- 没到货的行可以改数量（Change），也可以删。数量填错了，或者供应商改了数量，用 Change：只改件数，那张工单马上按新的数算，时间线上记一笔（Changed on PO …），操作日志记 `purchase.line_update`。改少之后工单又缺的那几件，仓库里有可用的，系统照常留给它。给库存的行已经留给了几张工单的，改少、删掉或者整张订货单删掉时，最后接收的工单先让出来，时间线写明原因，运营收到通知（2027-01-02）。换型号，或者改成给另一张工单、给库存，没有做，仍是删掉这一行重新加。到了的行不能改，要先撤回到货。改多并不放回已经为这张工单留的库存，多出来的在安装完成时回到可用。
- 整张订货单在没有任何到货、也没标已付时可以删除，录错了用。

**到货。** 在订货单页勾选到了的行，填到货日期和到了哪里，点 Mark the ticked lines as arrived。可以整单一次标完，也可以分几次。还有不止一行没到时，页面不预先勾任何一行：标成到货的，就是人勾上的那几行，表头有一个勾选框可以一次全选或全不选。只剩一行没到时，那一行预先勾着。一行都没勾就点，不收（Tick what has arrived.）。

- 地点按工单分：每张工单的货选到某个仓库，或者直接到客户现场；给库存的货只能到仓库。默认选订货单上写的那个地方；没写的，选供这个州的工单的仓库，没有就是第一个仓库（2027-01-01，原来按工单的送货方式选）。名单上还没有仓库时，给库存的行即使只剩它一行也不预先勾上，页面提示先加一个仓库；勾上了也不收（Goods for stock come in at a warehouse: add one, or untick them.）。
- 运费：一张订货单记一个数，不含 GST，可以之后补。
- 标错了可以按行撤回（Not arrived after all），对应的工单回到"已订货"。到了仓库的货要还在架子上才能撤回：为还开着的工单来的，那张工单在那个仓库还留着整行的件数；给库存的，那个仓库里可用的和还留在架上的合起来还有整行的件数。给库存的货到了之后留给了工单的，撤回时先动架子上可用的，不够的从留给工单的里面转：那几件改成在路上、仍留给那几张工单，时间线写明其实没到（系统留的先转，最后接收的工单先转，再转人定的；2027-01-02，原来是收回来，工单又变成缺货）。已经离开架子的转不了，剩下的盖不住整行时撤不了。到现场的、为还开着的工单来的，可以撤。工单安装完成或取消之后，还记在它名下的到货不能撤，页面上也不显示这个按钮：到仓库的那时已经用掉或回到可用，货其实没来的按盘点数改；到现场的已经算进这一单的成本，货其实没来的找供应商。取消时改记为给库存的行，按给库存的规则撤。到货标错了仓库的，也是先撤回、再按对的仓库重新标。为工单订、后来改记为给库存的行，撤回和重新标都不改它改成库存的那一刻（见下面的成本）。
- 到货靠人工标记，系统不跟踪物流。

**库存。** 2027-01-02 起按业务方的要求重新做，分四批上线（业务方：“库存管理系统还是太糙了，整体的逻辑，还需要再次调整一下”）。这一节写的是第一批之后的样子，后面三批见本节末尾。

- **进出流水（`StockMovement`）。** 货每上一次架子、每离开一次架子，都写一条：哪一天、什么事、哪个仓库、几件、哪张单据、哪张工单、谁办的。架子上有几件，就是这个型号在这个仓库的流水加起来，别处不另存数。什么事有八种：

  | 什么事 | 页面上的字 | 什么时候写 |
  |---|---|---|
  | COUNT | Stock count（盘点） | 盘点数出来和记录不一样，写差的那几件 |
  | RECEIVED | Came in（到货） | 订货单的一行标了到某个仓库 |
  | MOVED_OUT、MOVED_IN | Moved out、Moved in（调出、调入） | 开一张调货；调的货到了另一个仓库 |
  | SENT | Delivered to the customer（送到客户家） | 点 Delivered，或者记了先送去一部分 |
  | USED | Used by the job（工单用掉） | 安装完成时还在仓库里的 |
  | LOST | Damaged or lost（损坏或丢失） | 在工单上写掉的 |
  | PASSED | Passed between jobs（转给别的工单） | 到了仓库的一行订货只转了一部分给别的工单，两行各写一条，一减一加，架子上的数不变 |

  写了不改也不删，数据库里一条最多撤回一次。点错了退回，是再写一条相反的，页面上叫 Not arrived after all、Not moved after all、Not delivered after all、Job not done after all、Not damaged or lost after all，原来那条还在。每一条后面写着这一条之后还剩几件（Balance，结存）。货实际到的日子和录入的日子不同时，两个都写。
- 其中为工单留的：工单从这个仓库的库存里留的件数，加上为它到了这个仓库的货（订的和调来的），减去已经为它出库的。只在工单还开着时留：安装完成或取消之后，剩下的回到可用。
- 可用 = 架子上的 − 留给工单的。工单在一个仓库多拿的件数不能超过那里的可用数；一行在原来的仓库拿得一样多或者更少时不比，所以记录上的可用小于零时，这一行的数量等别的内容照样能改。已经为它出库的件数以下不能减。
- **在途（2027-01-02）。** 给库存订的、给库存调的，还没到的那些，也分“已经留给工单的”和“没人要的”。没人要的和架子上可用的一样，会留给等货的工单：订了一批给库存、正在路上，又来一张缺货的工单，就不用再订。货到了自动转到架子上，仍然留给那几张工单，不用人再分一次。到的地方和原来写的不是同一个仓库、而那个仓库不供某张工单时，留给它的放开，人定的那几行照样留着。
- **可用的库存由系统自己留给等货的工单**（2026-12-30 起），所以待订货里只剩架子上和路上都没有的部分。
  - 给谁留：正在安排的工单（接收了、没安装完、没取消、没退回销售），清单有没有核对过都一样（2027-01-01，原来要核对过）；行是对上了目录的货，还有件数没着落（库存里没留、没有另外的来源、也没订、也不在调来的路上），并且没有交给人来定。
  - 先后：运营先接收的工单先留，按第一次接收的时间，退回销售之后再接收的位置不变；同一张工单按清单上的顺序。
  - 什么时候留：一步保存之后，系统看这一步动到的型号。让工单开始等货的步骤：接收时写好清单、清单核对完，加了货、改了件数、对上了目录，为工单订的行从订货单上删了，留着的货写掉了。让货变成可用的步骤：盘点多出来，给库存订了货、开了调货，给库存的货到了仓库，调货撤回了，别的工单少要了、删了行、安装完成、取消，仓库改成供更多的工单。
  - 留货单独进行，在那一步保存之后；它出了错不影响那一步。后台每五分钟把所有等货的工单和所有型号对一遍（任务 `stock-for-jobs`，先对目录再留货），漏掉的、升级之前就在架子上的，最多五分钟补上。原来 Purchasing 上要人点的按钮 Keep free stock for the jobs that wait 因此去掉了（2027-01-01）：该系统做的事不该等人去点。
  - 系统留了货，在那张工单的时间线上记一条 Stock kept for the job（记在系统名下，运营一侧），写明在哪里留了几件什么，架子上的写仓库，路上的写订货单号；工单因此货齐了的，照常通知运营可以约电工。
  - 从哪里留：先架子上的，再路上的，两处都没有的才要订。只用供这张工单的仓库：设了州的只供地址在那个州的工单，没设的都供；路上的货看它要去的仓库。能把这一行整个盖住的仓库优先，这样货少放几处；都盖得住时，已经从那里留了的先用，再是本州的仓库先于都供的，再看谁可用的多。**没有哪个仓库盖得住时，从可用最多的那个拿，剩下的从下一个拿**（2027-01-02，原来一行只能从一个仓库出）。路上的先用最早到的。还差的在这一行写明几件，旁边就是补的办法（见下面“不够的时候”）。
  - 已经留了路上的货，后来架子上有了可用的：换成架子上的，路上的那几件放开，最晚到的先放，留给下一张等货的工单。
  - 要的件数减少、或者另有来源的增加时，这一行多留的件数自己放回可用，再留给下一张等货的工单。
- **交给人来定。** 行上的 Change source（换来源）打开一个小窗口，两种选法：What is free is kept for this job by itself（可用的由系统自己留，默认），或者 I say how many, and from where（我来定几件、从哪里出）。选了后一种，下面列出每一个有货的地方：各仓库的架子上、路上的每一批（要去哪个仓库、订货单号、哪天到），各写着可用几件、这张工单已经有几件，一个地方填一个数，所以可以几处一起拿（2027-01-02，原来是一个件数加一个仓库）。存了之后这一行就按填的来：系统不再给它留货，也不从它那里收回。业务方问过“为什么手动设置系统不会给流出库存来”：设成手动而件数是 0，系统就真的一件不留，所以还差货的这种行下面写着来源是手动定的、系统不会自己留。要交回系统，在同一个窗口选回第一种，可用的货马上留给它。专门为这张工单订的货不在这个窗口里，它们跟着订货单走。规则不变：对上目录才能留，不能超过那个地方的可用数，从库存留的和另有来源的加起来不能超过要的件数（写掉的件数除外）。
- **不够的时候（2027-01-01）。** 业务方举的例子：西澳的仓库只剩 1 件，这一单要 2 件，那么可以从南澳调一件，也可以只订一件，原来的系统只认“这一行整个去订”。现在一行写着每一件在哪里：几件在哪个仓库、留给这张工单，几件在路上、哪天到，几件在客户家，还差几件。还差的那几件后面就是能做的事，件数都已经算好：
  - Take N from …（留用某仓库的 N 件）、Take N of PO …（留用路上那一批的 N 件）：有可用的，而这一行是人手动定的，点一下就留。
  - Bring N over from …（从某仓库调 N 件）：别的仓库有可用的，开一张调货，见下面“调货”。
  - Order N（订 N 件）：打开录入订货单的页面，这一行已经勾好，件数就是还差的那几件。只在这一行还有别的办法、或者差的不止一样时才出现；只有这一样差、也只能订时，按钮在最上面的卡片里。
  - 几样可以合着用：先留现有的，调一部分，再订一部分。
- **最上面一张卡（2027-01-02）。** 货还没齐时，Goods 分页最上面一句话说清楚：几样还没着落，或者都在路上、哪天到齐；有的过了日子还没到、有的还没有日子的，照直说，并写该做什么。下面一句给客户来问时用：货齐了才约电工，可以告诉客户大约哪一周。差的货只能订时，按钮 Order what is missing（去订缺的货）把差的一次带进订货单；别的仓库有的，写明先从下面调。货齐了，这张卡就没有了。
- **每一行的货在哪里。** 清单一行一样货，写几件在哪个仓库的架子上、几件在路上、哪张订货单、哪天到，几件在客户家，还缺几件；右边一栏是这一样的状态：有了、在客户家、等 n、缺 n、不用订。
- **工单之间转货（2027-01-02，`services/passing.ts`）。** 一张工单往后推了，另一张等不了：在那一行的菜单点 Pass to another job（转给别的工单），或者在等货的那张上点 Take from another job（从别的工单转来），型号页上每张工单旁边也有。窗口里先选哪一批（架子上的，或者路上的哪一批），再选给哪张工单，再定几件，件数先按对方缺的填好。
  - 转多少：对方缺几件就能转几件。对方自己订的还在路上的，还能再多转，那是**对换**：对方拿走现在的，它自己那几件到了归让出来的这一张，最晚到的先换；窗口里写明其中几件是换。
  - 谁能给、谁能要：给的那张，只要工单还开着就行，暂缓的也可以。要的那张，必须是正在安排、清单核对过、清单上有这个型号的。直接送到客户家的那批不能转，先改它送到哪里。
  - 专门为一张工单订的货也能转：整行转的，那一行订货从此是对方的，单价跟着走；只转一部分的，那一行分成两行，单价一样；转回来又合成一行。已经到了的货转一部分时，流水写一减一加两条，两行的到货以后仍能各自撤回。调来的货只转一部分时，这一批改成给库存，两张工单各留各的。
  - 两张工单的时间线各记一条（Goods passed on to …、Goods had from …），写着转了几件、在哪里、换回来什么；操作日志也各一条（`ops.goods_passed`）。让出来的那张又缺的，可用的库存照常由系统留给它，没有的列进要订的货。
  - 点错了，从对方那里转回来就是退回。
- **调货（2027-01-01，`StockTransfer`）。** 货从一个仓库到另一个仓库，或者从仓库直接到客户家。
  - 在工单的货上或者 Purchasing 的 To order 一栏开，为这张工单调；或者在某个仓库的页上开，给另一个仓库补库存。填从哪里、到哪里、几件、预计哪天到、备注。
  - 只能调可用的，不能调留给别的工单的；为工单调的，不能多过它还差的。清单还没核对的工单不能调。给库存调的，在路上就由系统留给要去的那个仓库所供的工单，和给库存订的一样（2027-01-02）。
  - 开了就从原来的架子上减掉，货算在路上；对这张工单，它和订的货一样算有了着落，状态是等待送达仓库或等待送达客户家，预计哪天到写在旁边，过了日子标红。
  - 到了点 Arrived（到了），填哪天到的：到仓库的上那里的架子，为工单调的仍留给它；直接到客户家的算送到了客户家。
  - 改日子、没送出去（Not sent after all）、其实没到（Not arrived after all）各有一步，见 4.5。
  - 工单安装完成时还在路上的：去仓库的改成给库存，直接去客户家的算已经到了。取消时还在路上的都改成给库存，去客户家的改为回原来的仓库。退回那一步时照原样放回。
  - 运费不从调货上算：从仓库到仓库、到客户家的运费，由财务照旧在成本页手填。
- **送到客户家（2027-01-01）。** 货在仓库，不等于在客户家。业务方说：“我选择明天送达，但是系统不显示等待货物送达。”所以工单概览里原来的“到货”一行改成“送到客户家”，分三步：
  - Arrange the delivery（安排送货）：我们送，填哪天送（可以先不填）；或者电工来仓库取。
  - 货都到齐、还没送到的，订单状态就是“等待送达客户家”，写着哪天送，或者还没安排；工作台列出来，送货那天过了还没人说送到，标为先办。
  - Delivered（已送达）：填哪天送到的。为这张工单留在各个仓库的货，按工单要的件数从架子上减掉，算在客户家。货没到齐不能点。点错了用 Not delivered after all 退回（4.5）。
  - 供应商直接送到客户家的，在订货单上标到货时地点就是客户家，不用再点一次。电工来取的，没有这一步。
  - 送没送到，不拦约电工、定日子和“安装已完成”。安装完成时还在仓库的，照旧算用掉。
- 盘点：运营在仓库页数架子上的全部，包括为工单留的，没数的型号空着。和记录不一样的部分记一条调整，计入可用；多出来的马上留给等货的工单。第一次盘点就是期初库存。
  - 数出来比留给工单的还少时不收。多半是货已经送到客户家而没有登记，那要先在工单上点 Delivered，只送了一部分的用 Some went to the customer already，坏了丢了的用 Damaged or lost。
  - 系统分不清货是送到了客户家，还是确实不在了，所以由盘点的人说。留着的货里有系统自己留的，不收的同时表单里出现一个勾选项（None of them went to a customer…）；勾上再保存，差的件数从系统留的货里收回：最后接收的工单先收回，已经离开架子的不收。这些工单的时间线记一条 Stock no longer kept for the job，写明原因和件数，运营收到通知（…: stock kept for it is not there after all），它们缺的部分回到待订货。保存后的提示里也写着收回了几件。
  - 人手动留给工单的货，和为工单到了仓库的货，是那张工单的，不收回：数出来比这部分还少的，勾不勾都不收。
- 为工单留的货离开仓库，平时就是上面的 Delivered。只有一部分先送过去的，在那一行的菜单里记 Some went to the customer already；坏了丢了的记 Damaged or lost，必须写原因。记错了，在货分页最下面折叠的 Records of the goods 里那条记录旁边点 Not with the customer after all 或 Not lost after all 撤回（见 4.5）。损坏丢失的件数工单要重新补：可用的库存由系统留给它，没有的回到 To order。从库存补时，这一行从库存留的和另有来源的加起来，可以比要的件数多出写掉的件数，手动定件数的窗口里写着可以多出几件。写掉的件数算进这一单的成本（见下面）。
- 安装完成时，还留在仓库里的按工单需要的件数算用掉，多出来的回到可用。工单要的件数里，先算已经到现场的、另有来源的和已经发去现场的，不够的由留着的货补：先用这一行留了货的那几个仓库的，留得多的先用，再按名称用别的仓库的。还没到的订货单行改记为给库存，从路上的库存里留给它的放开。时间线上写明用了哪个仓库的什么（Used from …）、哪些回到可用（Back in free stock at …）、哪些还在订货单上、改记为给库存（Still on order, now for stock: …）。成本仍按工单需要的件数算：这些货以后到了，从库存拿它们的工单还要再算一次货价（见下面成本里"和实际付的对不上的地方"）。点 Installation done 时，确认的提示里列出为这张工单订、还没到的货（Still on order for this job: 6 × … on PO …）：同一型号的几行合成一条，件数相加，后面是它在的几张订货单，按下单先后，用逗号和 and 连起来（on PO …, PO … and PO …）；不同型号之间用分号隔开。接着说明安装完成之后它们改记为给库存，送到了现场的要先标到货（Once it is done, they are for stock. If they went to the site, mark them as arrived there first.）：其实已经送到现场却没标的，不先标，库存就多出了这些货。
- 取消订单时，留给它的货回到可用：从库存留给它的都放开，架子上的和路上的都算，为它订的货凡是没到现场的（没到的和到了仓库的）都改记为给库存，以后按给库存的规则走。到了现场的、发去现场的和写掉的，还记在这张订单上。时间线写一条 Stock after the cancellation，运营收到的取消通知里也有同样几行：回到可用的（Back in free stock，以这一单从那个仓库出的件数为限）、改成库存的（Now free stock，为它到了仓库的货）、还在订货单上改记为给库存的、已经在现场的、已经写掉的。
- **“安装已完成”或取消被退回时，货回到工单名下**（2026-12-31 起，见 4.5）。安装完成和取消这两步各在订单上留一份记录，退回时照它办，时间线上记一条 Stock after the job was opened again 或 Stock after the order was opened again：
  - 安装完成时算用掉的那几条流水各多一条相反的：货回到架子上，仍然留给这张工单（Held for the job again at …）。
  - 那一步放开的库存按记录恢复，架子上的仍从原来那个仓库留，路上的仍留原来那一批；那一批这期间到了的，改从它到的仓库留。仓库已经停用、这一行已经删掉的，不恢复；这一行已经另外留了货的，只补到它还要的件数。路上的那几件系统已经留给了别的工单的，先让出来，人定的不动。
  - 那一步改记为给库存、还没到的订货单行，重新记给这张工单（On order for the job again: …）。
  - 这段时间里别的工单可能已经拿到了这些货。架子上的数盖不住各张工单留的总数时，先让系统自己留给别的工单的让出来，后接收的工单先让，那张工单的时间线上记一条，运营收到通知。人手动留给别的工单的不动；这时重新打开的工单自己让：先减它从库存留的件数，再把为它到了仓库的订货单行改回库存（Taken for other jobs since, and no longer held for this one: …），清单上这些件数回到待订货。
  - 那一步改记为库存、已经到了仓库的订货单行：架子上还有这么多可用的（不够时同样让系统留给别的工单的让出来），重新记给这张工单（Held for the job again: …）；还是不够的留作库存（Taken for other jobs since, and still stock: …）。
  - 退回不会因为货而被拒绝，对不上的部分都写在时间线上。退回之后这张工单和别的正在安排的工单一样，由系统接着留货。
  - 那一步和退回之间做过盘点的，盘点记下的调整不跟着改。例如“安装已完成”点错了，货其实还在架子上，中间盘点时多出来的已经记成可用，退回之后记录上就多了这几件。这时退回的结果里提示有仓库要重新盘点，时间线上写明是哪个仓库的什么（Counted since the job was marked done, to be counted again: …），再盘一次就对上了。
- **库存的三个页面（2027-01-02 重排）。**
  - Stock（库存）：上面三个数：要订的货、路上的订货单、调货在路上；下面一行一个型号，型号下面写着各仓库几件，右边是在库、已留给工单、可用、在途（其中几件已经有工单要了、最早哪天到）、下一步。下一步只有三种：够用，缺几件、可以调，缺几件、要订；后两种写着是哪几张工单缺。公司在用的型号都列着，按种类分段，每一段里有库存、有货在路上、有工单缺的排在前面；名录里没用过的九千多个不列，写着还有几个，搜索就找得到。可以按种类、仓库筛，也可以只看有库存的。再下面是调货，在路上，以及各仓库，点“打开和盘点”进去。
  - 一个型号的页：上面在库、留给工单、可用、在途四个数。中间“给谁留着”，一行一张工单：有几件、在哪里、还缺几件、哪天安装，旁边就能转货；“路上的”，一行一批：哪张订货单或从哪个仓库来、要去哪里、哪天到、给谁的。下面是进出流水，一行一条，写着结存，可以只看一个仓库。这张页上能把可用的调到别的仓库，或者去订缺的。
  - 一个仓库的页：库存和盘点、给谁留着、进出流水三个分页。盘点、改名、勾它供哪几个州的工单、停用都在这里。还有货在来这里的路上，不能停用。

**成本。** 运营工单页的 Cost 分页、主管的 Operations 页和财务这一单的页面上各有一栏 What this job costs us，销售看不到。金额都不含 GST，只算成本，不算毛利。

- 货：目录单价 × 件数。件数是要的件数（减去另有来源的），送到现场的比这还多时按送到现场的算，再加上在仓库写掉的。送到现场的是到了现场的、从仓库发去现场的和安装完成时用掉的：送去了就不会回来，清单上写多少都是这一单的。为它留在仓库、比要的多的不算，安装完成时回到可用。写掉的也是为它买的，补它们的货同样要算。安装完成之前这是预计的数。那一行注明写掉了几件、比要的多送到现场几件（1 written off, 2 more than needed went to the site）：要的是清单上的数减去另有来源的，比如清单上 10 件、其中 2 件另有来源、送到现场 10 件，注明多了 2 件。单价在尾款到账、工单关闭的那一刻固定下来，之后改目录不影响；那时目录里还没有单价的，之后补上仍会算进去。
- 进货运费：每张订货单的运费按重量分到它的每一行，包括给别的工单和给库存的行：总运费 ÷ 这张订货单的总重量 × 这一行的重量。按分算：每行先舍到分，剩下的几分按舍掉的零头从大到小各补一分，零头一样的先补前面的行，各行加起来正好是总运费。为工单订的行，整行的份额都算这张工单的，多订的备件、补写掉的也一样；给库存的行的份额进这个型号的库存平均运费。运费没填、或者单上有型号没填重量的，先不分，成本页提示缺什么。
- 从库存出的货：工单自己的订货单行（到没到、到了哪里都算）先算，盖不到的件数才算从库存出的，最多到这一行从库存出的件数；这几件按这个型号给库存订的、已经到了的货平均每件分到的运费算（From stock: n × 型号）。从库存多拿了、用不上的，安装完成时回到可用，运费由以后拿它的工单承担。期初库存没有进货运费，不进这个平均数。系统不记拿的是哪一件，每一件都按这个平均数算，所以各单加起来和实际付的有出入，见下面"和实际付的对不上的地方"。没有平均数可算时（这个型号给库存订的货，还没有到过一张分得了运费的订货单：运费填了，单上每个型号都有重量），这几件不算运费，成本页注明，并说明按的是哪一刻的库存。还开着的工单按现在：n × 型号 from stock carry no freight: no stock order of it with its freight shared out has come in.。安装完成的工单按安装完成那一刻：… was in stock when the job was done.。取消的订单按取消那一刻：… was in stock when the order was cancelled.。安装完成或取消的工单按关闭那一刻的库存算（见下一条）：关闭那天之后才到的货、关闭那一刻之后才改成库存的货，都不改变它，这一句也就不变。到货只记到天，关闭那天晚些时候才标到货、到货日是那天的照样算：比如一张工单 12 点安装完成，5 块面板从期初库存出，这时注明这几件不算运费；当天 15 点有 10 块给库存的面板标了到货，运费 1,000 澳元，这张工单就算 500，这一句也不再写。
- 库存的平均运费算到什么时候：还开着的工单按现在的全部库存算，到了的给库存的行都算，不管是什么时候改成库存的。安装完成或取消的工单按它关闭那一刻的库存算：安装完成的是点 Installation done 的那一刻，取消的是取消的那一刻。一行给库存的货要两条都满足才算：到货日不晚于它关闭的那一天（到货日只记到天）；为工单订、后来改记为给库存的（订单取消、这一行从清单上删掉、点了 Not this entry 时，还没到的和到了仓库的；安装完成时还没到的），改的那一刻要在关闭的那一刻之前（按时刻比）。一开始就给库存的行只看到货日。所以别的工单的货后来改成库存，哪怕就在同一天晚些时候，也不会改变一张已经安装完成或取消的工单的数；之后再按更早的日子标到货，或者撤回再重新标，也不会。比如一张工单 10 日 12 点安装完成，另一张工单当天 18 点取消，为后者订、到了仓库的货这时改成库存，不算进前者的数；要是当天 9 点就改成了库存，就算进去。工单安装完成或取消时自己改成库存的行，改的那一刻就是它关闭的那一刻。安装完成的工单要早于这一刻，同一刻不算：安装完成时还没到的货不是为它到的，不算进它自己的数，之后关闭的工单才算。取消的订单同一刻也算：它取消时改成库存的行算进它自己的数，从仓库为它发出去的本来就是这些货。
- 安装完成或取消的工单，关闭之后运费还会变的只有三样：关闭那天和之前的到货或运费后来补录或改正了，比如那张给库存的订货单的运费后来改了；目录里改了某个型号的重量；订货单上加了一行或删了一行，这张订货单的运费要重新分。运费每次算成本时都按目录里现在的重量重新分，不在关闭时固定，所以工单自己订的货分到的运费和库存的平均运费都会跟着变。
- 取消的订单：只算到了现场的、发去现场的和写掉的货，以及手填的成本，成本页注明这一点。运费只算还记在它名下的订货单行（到了现场的）的份额；发去现场和写掉的，按取消那一刻的库存平均运费算（见上面），这一单自己在取消时改成库存的行（到了仓库的和还没到的）也在里面：到了仓库的照算；当时还没到的，以后标的到货日不晚于取消那天才算，晚于取消那天的不算。其余的货回了库存，由以后从库存拿它的工单承担。
- 和实际付的对不上的地方：系统不跟哪一件去了哪张工单，从库存出的每一件都按平均运费算，安装完成的工单按清单要的件数算货；要完全对上，得按时间先后一笔一笔算（移动平均：每张工单用掉的，连同它们的运费，从库存里减掉），改动较大，本期没做。这样算，下面几种情况所有工单算进去的加起来和实际付的不一样：
  - 期初库存和盘点多出来的货没有进货运费，拿它们的工单照样按平均数算，算多了；盘点少了的货，运费付过了，却不算进哪张工单。
  - 工单关闭那天之后，又到了每件运费不一样的给库存的货：关闭的工单保留它原来的平均数，之后的工单按到过的全部货平均，连同关闭的工单拿走的那几件。加起来可能多，也可能少。比如 10 块面板给库存，运费 1,000 澳元；工单 A 拿了 5 块后安装完成，算 500。又到了 10 块，运费 3,000；工单 B 拿 15 块，算 15 × 4,000 ÷ 20 = 3,000。一共算了 3,500，实际付了 4,000。
  - 工单为自己订的货，整行的运费都算它的，多订的备件也一样；安装完成时备件留在仓库里，回到可用，之后拿它们的工单又按平均数算一次。比如工单 A 订了 12 件，运费 12,000 澳元，用了 10 件；工单 B 从这个仓库拿 12 件，这个型号给库存的只到过一行 10 件、运费 1,000，B 算 1,200。一共算了 13,200，实际付了 13,000。
  - 安装完成时为它订的货还有没到的，这张工单仍按清单要的件数算货价；这些货改记为给库存，到了以后，从库存拿它们的工单再算一次货价。点 Installation done 时的确认提示会列出这些货（Still on order for this job: …）。
- 财务手填的（运营和主管只看）：从我们仓库送到客户的运费（Delivery from our warehouse to the customer）、安装费（Installation）、其他（Other），每条一个金额和一句备注，随时可以补、改、删，工单关闭之后也可以。安装完成之后还没有安装费的，成本页提示。
- 缺的数一律列出来，不估，也不计入合计。
- **Costs 页（2026-12-23）** 在左边菜单里，把每张工单的成本列在一处，分 Under way、Installation cost missing（安装完成了还没填安装成本的）、Closed、Cancelled 四栏。每行是货、进货运费、送货、安装、其他和合计，缺什么写在合计下面；安装完成了还没填安装费的标黄。上面一排是这一栏的合计。Closed 按尾款到账的日期选一段时间，默认最近 90 天。财务在这一页可以直接补一笔成本，主管只看，点订单号进这一单的明细。一栏最多列 300 张，超过时写明。数字和订单上的成本栏用同一套算法。安装成本填 0 也算填过：这一栏显示 $0.00，不再显示 Not entered（2026-12-31）。

**付款提醒。** 最晚付款日的前一天，运营全体收到提醒，站内加邮件，每张订货单一次。在订货单上点 Mark as paid 并填付款日期之后不再提醒；撤回已付，或者改了最晚付款日，提醒重新生效。付款本身在银行做，系统只记已付。

**订货单行的单价（2027-01-02）。** 每一行可以记这一次的进价，不含 GST，选填。

- 空着就按目录里的单价算，和以前一样；填了的，为哪张工单订的，那张工单的成本就按它算。
- 录订货单时逐行填，也可以以后在那一行点 Change；货到了之后仍然能改（Change the price），因为价格常常跟着账单来。几行是同一个型号的，可以一次改掉。
- 和目录里不一样时，行上写着目录里是多少，点一下 Use it there too 就把这个价写进目录，之后从库存出的、没另填单价的都按它算。
- 订货单上写着货款合计；有没填价的行时写明是到目前为止，几行没有价。价格不写进时间线，看得到订货单的人才看得到。

**Purchasing 页三栏。** To order：各工单还缺的货，勾选后录入订货单；清单要核对、或者还没对上目录的行是灰的，不能勾。哪个仓库有可用的，行上写着有几件，旁边的按钮直接开调货。Purchase orders：货没到齐或还没付款的订货单，付款日近的在前。Finished：货到齐并且已付的。

**时间线和日志。** 清单的改动、核对、订货、到货、出库、盘点、成本都写进对应工单的时间线（盘点只进日志），属于运营一侧；每一步都进操作日志。

**改版前的工单。** 升级时已经存在的工单不受新规则约束：原来手选的备货状态保留，只读显示，安装工和日期照常可填。给这样的工单列了第一行之后，它就按新规则走，已经填好的安装工和日期保留。升级前已经标了到货的订货单行：工单已安装完成或已取消的，记为到了现场；其余的，连同工单从库存出的件数，记到升级时新建的仓库 Warehouse（只在有这样的行时才建，可以改名）。开着的工单从库存拿的件数，在那里记成一条期初盘点（Opening stock: what jobs had taken from stock before stock was kept per warehouse.），所以那里的可用数从给库存到的货算起，不会是负数。2027-01-02 那次升级（迁移 `20270102120000_stock_ledger`）把已有的记录转过来：到过仓库的订货单行和调货各补一条流水，日子是当时的日子；工单从库存拿的件数变成 `JobStock` 里的一条。每个架子上的数和升级前一样。升级之后几分钟内，已经在路上的给库存的货由系统留给等货的工单。

**业务方的答复（2026-12-15）。**

1. 清单要覆盖报价单上的全部内容：设备之外，防撞柱这类配件、backup 这类施工、运费这类收费都要列；系统要自己从报价单认出这一单客户买了什么。
2. 订货单行只记型号和数量：当时照此。2027-01-02 业务方改了：每一行可以记单价，选填，见下面“订货单行的单价”。
3. 付款提醒发给运营全体：未提意见，暂按现在的做法。
4. 到货要分清到了仓库还是现场。
5. 货没到齐硬性拦住排期：照此。
6. 运费一张订货单记一个数：照此。
7. 库存分仓库，第一次手动加仓库，之后选；期初库存由运营盘；进价由运营提供。
8. 运费按重量分摊到各单；一批货从仓库发给不同客户的运费，由运营手动加到各单上。
9. 成本给运营和主管看。

**按默认做法处理、等业务方确认的：**

1. 报价单在推送后由助手读一次，运营也可以重读；接收时据此写清单，运营核对之后才能订货和排期。助手没开时运营手工列。报价单上同一样东西写了几行的合成一项：一行是其余几行之和的取这一行，页面上写明几行各是各的话是几；否则几行相加。清单上的数是取的数或几行之和，才算对得上。清单上是取的数、而几行也可能各是各的，算拿不准：读出来有这样的，清单也标要核对；核对时另外列出来，一点就改成几行之和；核对过就不再列。退回之后再次接收的，清单一律重新核对。
2. 单价在尾款到账时固定。为这张工单订的行记了单价的，用那个单价（2027-01-02）；没记的用目录里的。
3. 从库存出的货，工单自己订的货盖不到的那几件，按该型号库存订货的平均进货运费计；多拿了用不上的，安装完成时回到可用，运费不算这一单的。安装完成或取消的工单只算到它关闭那一刻的库存：为工单订的货后来才改成库存的，只有改的那一刻在它关闭之前才算，同一天晚些时候改的不算；安装完成的工单自己在安装完成时改成库存的不算，取消的订单自己在取消时改成库存的算。之后只有三样会让它变：关闭那天和之前的到货和运费后来补录或改正，目录里改了重量，订货单上加了或删了一行。期初库存不带运费，不进平均数（这样算和实际付的有出入，见第 11 条）。为工单订的订货单行，整行的运费份额都算这张工单的，多订的和补写掉的也一样。
4. 运费要等订货单上每个型号都有重量才分摊，缺了就提示，不估。
5. 金额都不含 GST，不算毛利。
6. 仓库里为工单留的货，送到现场时出库，或者安装完成时按工单需要的件数算用掉，多出来的回到可用。
7. 盘点数的是架子上的全部，包括为工单留的。
8. 单件重量和单价一样，由运营填在目录里。
9. 在仓库写掉（损坏丢失）的货算进留它的那张工单的成本，补它们的货也算；补的可以再订，也可以从库存留。比需要的多、送到了现场的货也算这张工单的：送去了就不会回来。
10. 订单取消时，只有到了现场、发去现场和写掉的货算进它的成本；其余的回到库存，连同运费由以后从库存拿它的工单承担。
11. 库存的运费每件按平均数算，不跟哪一件去了哪张工单；安装完成的工单按清单要的件数算货。所以下面几种情况，所有工单算进去的加起来和实际付的不一样：期初库存和盘点多出来的货没有运费，拿它们的工单照样按平均数算，盘点少了的货付过的运费不算进哪张工单；工单关闭那天之后又到了每件运费不一样的给库存的货，关闭的工单保留原来的平均数，之后的工单按到过的全部货平均，连同关闭的工单拿走的那几件；安装完成时留在仓库、回到可用的备件，运费已经整行算进自己的工单，拿它们的工单又按平均数算一次；安装完成时为它订的货还没到的，这张工单仍按清单要的件数算货价，这些货改成库存后，拿它们的工单再算一次。要完全对上，得按时间先后算（移动平均：每张工单用掉的，连同运费，从库存里减掉），改动较大。

**库存后面的三批（业务方 2027-01-02 同意，按这个顺序做）：**

1. 第二批：要订的货按供应商自动列好；订货单分草稿、在路上、到齐了；能从系统里把订货单发给供应商，也能在别处订好再录进来；到货按实际收到的数量收，少了的、坏了的、发错的分别写。
2. 第三批：备货单和出库，货交出去那一刻才离开库存；没用上的退回仓库；一次调几样货；盘点分成开始、核对、确认三步。
3. 第四批：逆变器和电池到货时登记序列号，光伏板不用；坏件另放，退给供应商；每个型号设常备数量，低了提醒；库存值多少钱给主管和财务看。

仓库先由运营管，没有另设仓库的角色。

**还没做的：**

- 安装费目前由财务按单手填，不从电工的账单自动带。
- 成本页上只有成本。毛利和贡献利润在 Pricing 里看，见第 10 节的定价。
- 设计里没有的那几项（防撞柱、施工、运费这类）仍要等助手读报价单，或者手工加。设备的型号和数量从 2027-01-01 起直接取自 Pylon 的设计（9.5），是按公开文档接的，上线后用真实账号核对第一张。
- 供应商和我们仓库之间、仓库和客户家之间的运输，系统只记人说的：哪天送、到没到。不接物流公司的单号。

### 11.9 客户页和售后

2026-12-23 业务方要的两样：一个页面，把所有做过的和正在做的客户放在一起；一个售后账号，客户联系 support 之后 CRM 里看得到，能找到这位客户、看以前的订单、直接联系客户把事情解决。现在客户是写信到 support 邮箱，以后热线按销售、运营、售后三条线分，电话也进同一个地方。

**客户页（Customers）**

- 左边菜单 Customer care 一组里。一位客户一行：姓名、电话和邮箱、每张订单的编号、阶段和地址、装了多大的系统、哪位销售、装完或关单的日期，还有没关的售后单几张。分五栏：做过和正在做的（默认）、正在做、做完的、还在谈的、全部，各带人数。可以按姓名、电话、邮箱、地址、订单号搜索。
- 推送给运营之后算正在做，工单关闭算做完，丢单和取消的只在"全部"里。一位客户有几张订单时，每一栏按其中任何一张算。
- 点进去是这位客户的一页，分三个分页：Overview 是联系方式、所有订单和售后单，Email 和 Timeline 是把各张订单和售后单合在一起的往来和经过。从这里可以登记一张售后单，售后和主管还可以加电话和邮箱。
- 谁看得到哪些：主管和管理员看到全部客户；售后看到付过定金的和联系过售后的；销售只看到自己名下有订单的，运营只看到推送过来的。页上的订单、邮件和时间线再按各自平时的范围过滤，不会因为多了这一页就多看到东西。财务没有这一页。
- 售后与还在谈的客户（2026-12-25 业务方定）：平时不显示，列表、各栏的人数和按姓名、地址的搜索里都没有。对方打电话来，报出完整的电话、邮箱或订单号就找得到，固定电话不带区号也行；售后单上找客户时同样如此。找到之后可以登记一张售后单，转给负责的销售，对方的报价和订单内容仍然打不开。从登记那一刻起，这位客户算联系过售后，以后按姓名也找得到，单关了也一样。写信或从网站来的人不用搜，售后单上照旧给出可能是谁。付过定金之后订单取消了的客户仍然在列。一个人兼有几个角色时，看到的是各个角色加起来的；兼主管或管理员的看到全部。

**售后单（After-sales）**

- 一件事一张单，编号 `SR-2026-00001`。来源五种：客户写到售后邮箱的信，网站的售后表单和聊天，客户在自己的进度页上写的（2027-01-02，11.11），电话，其他。前三种自动开单，电话和上门由人登记；以后热线来电也开成这样的单。
- 列表分四栏：待处理、转给同事的、等客户回复、已关闭。待处理的按等得最久的排在最前。菜单上带自己要办的张数。
- 客户来信，单子变成待处理，关了的也会重新打开；我们回了信，变成等客户回复。也可以手动改。关单要写一句做了什么。
- 同一段往来的后续来信进同一张单。不在任何已知往来里的信，如果这位客户有没关的单，就进那一张，不另开；没有才开新的。不在客户资料上的人按地址认，只留了电话的按电话认。
- 自动回复留在它所属的往来里，不开单，也不改状态。

**对上客户和订单**

- 来信的地址在客户资料上，直接对上这位客户；只有一张还在办的订单就挂那一张，都办完了挂最近的一张，有几张在办的由人选。
- 地址不在资料上的，单子先不属于任何客户，页上列出可能是谁和理由：信里有订单号、电话相同、信里有登记过的邮箱、信里有安装地址、姓名相同。只是建议，由人点一下确认，不自动对，因为名字和电话谁都可以写。确认时可以把这个地址加进客户资料，以后就认得出来；同一地址的其他未认单子一起移过去。
- 选错了可以改，整段往来跟着走，因为选错而加上的地址会从那位客户名下拿掉。
- 不是客户的，点 This is no customer：单子连同信和附件删掉，这个地址以后不再收，在售后页下面可以放回来。已经在客户资料上的人不能这样处理。

**谁来办**

- 单子在三条线中的一条上：售后、运营、销售。售后和主管每一张都能办；转给运营的，运营全体都能办；转给销售的，由那一位销售办，没选人或者那个人已经不在岗时归主管。转交可以带一句话，对方收到通知。
- 转给运营或销售的单子，办完可以由他们关，也可以转回来。登记人不是办事人时，关单会通知登记人。
- 还没有人有 After-sales 角色时，单子由主管办，通知也发给主管。
- 运营还看得到推送过的订单上的全部售后单；销售只看得到转给自己的和自己登记的。看得到但不办的人可以加备注，不能改状态。

**回信**

- 不管谁在写，都从售后邮箱发出，客户看到的始终是同一个地址。连了几个售后邮箱时，用收到这封信的那一个。还没有人连接售后邮箱时，用写信的人自己的邮箱；两样都没有就不能写，页上说明原因。售后邮箱要重新连接时先不能写，不会悄悄换成别的地址。
- 可以带附件，从订单资料里勾选或者从电脑选；从电脑选的同时存进订单资料。售后可以往推送过的订单里加文件，关闭多年的也可以；这样的文件算运营一侧。
- 网站转来的信，答复是另起的一封，不引用网站的那一封。

**派人上门（2027-01-02）**

- 在售后单上点 Arrange a visit：去做什么、哪天、哪位电工、说的哪一台设备。这一趟进同一张排期（11.10），电工有自己的页面，客户在进度页上答应这一天。
- 定了日子的单子算在等那一天；最后一趟结束之后，单子回到待处理，由人看结果再决定关不关。有没结束的上门时，单子不能关，也不能换到别的客户或订单上。
- 去一趟花的钱照旧由财务记在原来那张订单的成本上。

**售后看订单**

- 售后点开订单，看到的是只读的一页：客户买了什么、运营安排了什么、安装完成之后的情况、运营的备注，还有发票、资料、邮件和时间线几个分页。看不到成本和定价，也没有全公司的发票清单。
- 工单上的事售后一律不能改，要改什么就把单子转给运营。例外是售后自己的事：从售后单派的上门、已装设备的序列号和更换、给客户看哪些文件（11.11）。

**按默认做、可以改的**：客户的电话号码相同时不自动对上，只作建议；关了的单客户再来信就重新打开，不另开一张；客户有没关的单时，另一件事的来信也进这一张；还在谈的客户售后平时看不到，按完整的电话、邮箱或订单号找得到，但打不开他们的订单；主管不设售后邮箱也能办全部售后单。

### 11.10 安装排期（Schedule，2027-01-01）

对照成熟的工程管理和光伏安装管理系统后补上的一页。这类系统都有一处把“可以排的工单”排到人和日子上；原来这里只能一张张打开工单看安装日期，看不出哪一天排了几单、谁那天已经排满。

**谁能用。** 页面在运营菜单里，排在 Orders and jobs 下面，地址 `/ops/schedule`。运营在上面约日期、改期；主管只读，菜单的运营一组里只有这一项。售后从 2027-01-02 起也打得开：看得到全部安排，能约、能改的是售后单派的上门。销售和财务没有这一页，直接打开地址得到 404。

**日历。** 从今天所在那一周的周一起，一行一周，共四周；Earlier、Today、Later 一次翻四周。每个有安装日期的工单是当天格子里的一张小卡片，写客户、电工和地区，左边一条颜色表示它现在怎么样：

| 颜色 | 意思 | 来自订单的哪个状态（4.4） |
|---|---|---|
| 绿 | 已安装（Installed） | 工单已安装完成，不论后面尾款到没到 |
| 蓝 | 客户已确认（Agreed with the customer） | 已约好 |
| 黄 | 还没和客户确认，或已发邮件问客户、对方还没答复 | 待确认日期 |
| 红 | 日子到了，待标为安装已完成（To mark as done） | 到安装日 |
| 灰 | 已约，但工单被卡住 | 其余，例如到货被撤回后又在等货 |

状态现算，不另外存。取消和暂缓的订单不上日历；安装完成的工单留在它安装的那一天。日历下面只列出这四周里出现的颜色。

**点一张卡片**开一个小窗口：日期、电工、状态、安装内容，和一条去工单的链接（运营去工单页，主管去订单页）。卡片上的状态除了颜色也写成字，给看不到颜色的人和读屏软件。运营在同一个窗口里改期或换电工。安装内容取自工单清单上已经对上设备目录的货：有光伏板、有电池，或者两样都有；清单上都没有时写明没有。

**所有上门在一张日历上（2027-01-02）。** 安装之外，回去收尾和售后上门也是卡片，紫色，写着是哪一种、去做什么。还没定日子的排在 Ready for a day 里。电工或客户在自己的页面上要求换一天的，卡片标出来。同一位电工一天的安装数照旧只数安装。

**旁边两栏。** Ready for a day 列出货已到齐、现在就能约日期的工单，按运营接收的先后排，等得最久的在最前，每行一个 Book 按钮。Not ready for a day yet 列出还在核对清单、订货或等货的工单，带状态和预计到货日，只看不约。

**规则和工单页是同一套，走同一段代码。** 从日历上约和在工单页上填是一回事（`bookInstallation` 与 `updateOpsJob` 共用保存的那一段）：先货后期，货没到齐时约不了；日期一改，客户确认过的作废，要重新确认；停用的电工不能新约。区别只有一处：这里只改安装日期和电工两项，工单上并网申请、派单平台、送货方式等其余各项原样不动。电工可以先空着，只定日子。

**一天的申报上限，只提示不拦。** 清洁能源监管机构规定，一位安装人员一天最多为两项安装申报证书：两套光伏，或两套电池，或一套光伏加一套电池。所以同一位电工同一天排的安装超过两项时，约的那一刻提示一句，日历当天的格子里也标出来。光伏和电池各算一项，清单上两样都没有的工单算一项。不拦，是因为名单上的“电工”可以是一家有几位安装人员的公司，人够就做得完。

**按电工看。** 日历上方一排标签，每位电工带这四周里的安装数，点一位只看这一位的；是否超过上限仍按当天全部安装来算。

**没有做的。** 拖动卡片改期：日期一动就牵涉客户的确认，所以改期走一个明确的窗口。按小时排：工单上只有日期。给电工本人的日历：电工没有账号，每一趟各有一个不用登录的页面（11.11）。

### 11.11 上门、变更、手续、已装设备和两个对外页面（2027-01-02）

对照成熟的同类系统后列出的九项（`docs/comparable-systems-research.md`），业务方全部同意做。九项是一件事的几面：订单在公司外面发生的那一半，原来系统里只有几个日期，现在每一趟、每一件、每一份都有自己的记录，客户和电工各有一页能看、能答。

| 项 | 在哪里 | 规则和服务 |
|---|---|---|
| 上门预约记录，从售后单派上门 | 工单的安装那一行和 Visits 那一行、售后单、Schedule | `domain/visits.ts`，`services/visits.ts` |
| 变更单 | 工单的 Goods 分页 | `domain/variations.ts`，`services/variations.ts` |
| 对外手续 | 工单的 Formalities 分页 | `domain/formalities.ts`，`services/formalities.ts` |
| 已装设备登记 | 工单的 Goods 分页、客户页、售后单、Installed equipment | `domain/devices.ts`，`services/devices.ts` |
| 客户的进度页和交付资料包，电工的工单页 | `/c/…` 和 `/j/…`，不用登录 | `domain/outside.ts`，`services/links.ts` |
| 实际调试日期和补贴期提醒 | 安装完成的窗口、安装那一行 | `domain/rebate-period.ts`，`services/rebate-period.ts` |
| 订货单行加单价 | 订货单 | 见 11.8 |

**上门（Visit）。**

- 三种：安装、回去收尾、售后上门。每一趟有哪天、哪位电工、客户同意没有、结果，和给电工的说明。安装那一趟和工单上的安装日期、电工是同一件事，从哪边改都一样。
- 改期要留得下来：每改一次记一条，从哪天到哪天，原因从六个里选（客户要求、电工要求、货没到、并网没批、天气、其他），可以不选。报表（14.2）数得出来。
- 客户或电工在自己的页面上说要换一天，工单上这一行变红，写着谁、想要哪天、为什么，旁边三个做法：改到那天（窗口里已经填好）、改到别的日子、日子不变。在人决定之前，约好的日子照旧。
- 电工说做完了，不会自己变成安装已完成：工单上写着他说的哪天、有没有留下什么，运营看过再点。说“还要再来一趟”的，旁边就是安排下一趟。
- 点错都能退：取消的重新打开，做完的退回“没做完”，客户同意的改回没同意。

**变更单（Variation）。**

- 成交之后要多两块板、换一块电池、加一个配电箱，原来只能改工单清单，客户同没同意、差价多少没有地方写。现在每一处改动一张，按订单编号 1、2、3：谁提出的、哪几样从几件改到几件、加什么、差价（含 GST，可以是减）。
- 客户怎么同意：在自己的页面上看到，写上姓名点同意；或者书面同意（可以附文件）；或者口头同意，由运营记下是哪天、怎么说的。没同意之前什么都不跟着变。
- 同意之后自己跟着变的：工单清单、客户应付的总价、尾款。清单上已经订了或者到了的行跟不上的，写出来是哪一行，由人处理后点 Seen to。已经开好的发票和新的总价对不上的，发票卡上写明，并通知财务，系统不改发票。
- 点错了有 They did not agree after all：清单、总价和尾款退回同意之前的样子，中间被人另外改过的行不动，并写明。

**对外手续（Formality）。**

- 分页上固定四行是原来就有的：并网申请（加上电网公司和批下来的日期）、派单平台、补贴、合规证书。下面是这一单另外要办的，一项一行：电气施工申请（EWR）、换电表、州补贴、向电气监管机构报备、通知电力零售商，或者自己写一项。
- 每项四种状态：待申请、已申请、已办妥、不需要。申请之后有期限（4.4）。EWR、换电表、州补贴和报备要等安装完成才轮到，在那之前只列着，不催。
- 各州接受订单时自动带哪几项，由管理员在设置里按州勾。起步只有昆士兰州带 EWR，其他州是空的：各州和各电网公司的要求不一样，由公司按自己的做法勾，系统不猜。

**已装设备（InstalledDevice）。**

- 点了安装完成，系统从工单清单写出装了什么：逆变器和电池一台一条，光伏板一个型号一批一条。以前装完的工单由后台补登。退回“没完成”时，还没有人改过的跟着收回。
- 每条记序列号、投入使用的日子和三个质保：厂家质保和性能质保的年限取自型号，施工质保是公司自己的一个数，起步 5 年，在设置里改。序列号可以从派单平台的清单整段粘贴。
- 更换时两条都留着：旧的写明哪天、为什么、被哪台换掉，新的接着算原来剩下的质保，或者按厂家的说法重新算。拆走、删掉各有一步，都能退回。
- **Installed equipment** 一页按序列号、型号、客户、地址找，按种类和是否在保筛选。哪个型号有问题要召回，在这里一搜就是装了它的全部客户。
- 售后单上选这次说的是哪一台，页上就写着它的序列号和还在不在保。

**客户的进度页。** 一张订单一页，地址是 `https://<网址>/c/<随机串>`，推送给运营之后才有。内容：有没有要他回答的（变更单、哪天上门）、要付多少和怎么付、办到哪一步、系统有什么和质保到哪天、资料、价格和变更、写给我们。

- 接受方案、签字、付定金仍然在 Pylon，不在这里重做。
- **交付资料包**：工单的 Documents 分页最上面一张卡，列客户手里应该有的七样：合规证书、使用说明书、质保条款、报废处理和预期寿命、序列号、安装照片、发票，各写着有没有、缺哪个型号的。厂家的几份存在型号上，传一次，以后每一单都有。
- 每个文件有两个开关，给客户看和给电工看。默认给客户的是签字的合同、发票和合规证书，其中发票要等发票的邮件发出之后；默认给电工的是安装位置、电表箱、现场照片和并网批复。其他文件要人打开。
- 他写来的成为一张售后单，来源写“在自己的页面上”。一页一天最多十条。

**电工的工单页。** 一趟一页，地址是 `https://<网址>/j/<随机串>`。上面是哪天、去哪里（带地图）、联系谁、我们留的话、装什么、现场的照片和资料、说明书；电工自己来取货的，写着去哪个仓库取几件什么。他能做四件事：答应来、要求换一天、说货取到了、说做完了。序列号、自拍和签名仍在派单平台上做，不在这里重做。

- 页上没有任何价格，也没有客户的价格和付款。
- 换了电工，原来那一页马上失效；上门结束 14 天后也失效。

**两个页面共同的规矩。**

- 地址里 32 个字符的随机串就是钥匙，猜不到，搜索引擎不收。谁拿到地址谁就能打开，所以上面不放我们内部的东西：没有供应商、仓库（电工取货除外）、成本、内部备注和别的客户。
- 随时可以换一个新地址，旧的马上打不开；也可以停用。订单取消时两个页面都停。
- 公司的人登录着打开只能看，不能替客户或电工回答，打开也不计数。
- 有次数上限：同一个网络十分钟 200 次打开、60 次回答、600 个文件，同一页十分钟 30 次回答。
- 上面说的每一句进时间线，写在“客户（在进度页上）”或“电工（在工单页上）”名下。
- 页面是英文的，和发给客户的信一样。

**实际调试日期和补贴期。**

- 补贴（STC）按系统投入使用的那天算，张数随年份和区间变少。点安装完成时记哪天投入使用，质保和补贴都从那天起。
- 有补贴、还没装的订单：安装日落进下一个补贴期、张数会变少时，约日期那一刻就提示少多少，工单的安装那一行写着，并通知主管；运营看过可以点 就按这天装，改了日子重新提示。张数按这一单保存过的定价计算，没有保存过的按标准数字和客户接受的那一版算，规则和定价页（第 10 节）是同一套。

**按默认做法处理、等业务方确认的。**

1. 施工质保 5 年。没有查到哪一条规定写明是 5 年，这是起步的数，在 Administration → Operations and customer e-mails 里改。
2. 只有昆士兰州自动带 EWR，其他州空着等公司勾。
3. 其他对外手续默认等 10 个工作日。
4. 两个页面默认给看哪些文件，如上面所列。
5. 电工的页面在上门结束 14 天后失效。

---

## 12. AI 能力

实现方式：默认用 Google 的 Gemini 接口（2026-12-16 定），官方 TypeScript SDK `@google/genai`，默认模型 `gemini-4-hydrogen`（可用 `AI_MODEL` 更换，便宜一档是 `gemini-3.5-flash-lite`）。思考深度用 thinkingLevel 控制：附件识别用 low，其余用 medium（Gemini 2 系列的型号改用相应的思考预算）；最多输出 32,768 个 token，思考和回答共用，给思考留出余地。所有任务都把请求里的 JSON Schema 原样作为回答的格式（responseJsonSchema），返回 JSON，返回后再逐字段校验一遍；各任务用到的关键字 Gemini 都支持，不用改写，测试里有检查。只读 finishReason 为 STOP 的回答，只取文字部分，不读思考部分；请求被拦或因安全原因停下，记为模型拒绝，Gemini 没有备用模型。账单和照片以 inline data 直接送入模型，一次请求按发送时的大小估超过 20 MB 时改走 Files API，用完即删，失败时也删；图片先缩到长边 2000 像素以内。每次请求都带 store=false，不进 Google 项目的日志。发给 Gemini 4 型号的请求还带 cacheControl，mode 设为 OFF：不写缓存，读缓存照常。原因是 2027 年 1 月 12 日起写缓存要另收费，回答里又不报告写了多少。等待的时间按步骤算：上传文件的每一段、等文件处理好、等回答，各自最多等 90 秒（有人在页面上等着）或 300 秒（后台的）；超时、连不上或服务忙时再试一次。另一个选择是 Anthropic 的接口：设 `AI_PROVIDER=anthropic` 和 `ANTHROPIC_API_KEY`，用 Anthropic 官方 TypeScript SDK，默认模型 `claude-opus-5-5`，思考深度由模型自行决定，用 effort 控制（档位同上），用 structured outputs 返回 JSON，账单和照片以 PDF / 图片内容块送入，模型因安全策略拒绝时由服务端自动换推荐的备用模型重试一次。`AI_PROVIDER` 不设时，设了 `GEMINI_API_KEY` 就用 Gemini，否则设了 `ANTHROPIC_API_KEY` 就用 Anthropic。所选服务没有密钥，或者 `AI_PROVIDER` 写了这两个以外的值时，整套功能关闭，页面上不出现相关按钮。所选服务的密钥中间有空格或换行、有 ASCII 以外的字符，或者整个值在尖括号里时，也一样关闭，页面上写明原因。

| 能力 | 触发 | 输出 |
|---|---|---|
| 订单总结 | **自己保持最新（2027-01-01，可关）**：推送给运营之后马上重写，客户来信两分钟后，其余的改动在订单安静十分钟之后；销售和运营也可以随时点一下重写 | 一句话现状、来龙去脉、客户想要什么、顾虑与未决问题、我们承诺过什么、建议下一步、值得知道的细节（各带出处）。按订单生成。有新动作、而新的一份还没写好的时候标为 Being brought up to date（正在更新）；自动更新关掉了的，标为 Not up to date |
| 关键信息抽取 | 随总结一起 | 房产类型、供电相位、屋顶、楼层四项：记录里明确提到而房产资料还空着时给出建议，销售点 Use 才写入，点 Dismiss 则不再提示。NMI 和零售商只从账单来 |
| 附件识别 | 客户来信的附件落库后（可关） | 判断属于哪个资料类型或"不属于任何资料夹"，附一句说明和把握程度。Email 页预选该类型，销售点 File 才归档。识别为签字文件时突出 Signed copy 按钮，存档仍需人选报价版本和日期。小于 20 KB 的图片视为签名图标，不调用模型。贴在正文里的照片和附件一样处理 |
| 账单读取 | 文件进入 Electricity bill 资料夹后（可关），或销售点 Read now / Read again | NMI、零售商、户名、供电地址、账期、用电量、日均用电、金额、费率类型、上网电量。NMI 和零售商只在房产资料为空且账单地址与订单地址相符时自动填入；已有值不同则提示，由销售决定是否采用；地址不符则什么都不填并通知负责销售；账单上读不出地址、或订单还没有地址时同样不填，销售核对后可在账单卡片上点 Use the bill’s 采用 |
| 回信草稿 | 销售在写信 / 回信窗口点 Write a draft，可先写一句想说什么 | 填进主题和正文输入框的草稿，语言跟随客户来信。记录里没有的日期、价格用方括号留空。不保存，不发送 |
| 交接简报 | 推送给运营后一两分钟内自动写（可关）；销售和运营都可点 Write it now / Write again | 概述、要装什么、现场要点、客户沟通偏好、销售承诺过什么、预约前要核实的事。存在该次提交上 |
| 报价单读取 | 推送给运营后一两分钟内自动读（可关），只读订单最新的、等运营接收或已接收的那次提交，推送两周之后不再补读；文件和更早一次提交读过的完全一样的不再读，照抄那一次的结果。运营在订单页点 Read the quote / Read it again，读的是最新那次提交，替换原来的结果 | 客户接受的那一版报价的文件（没有就读那一版签字合同的各页，最多 8 个文件）上客户买的每一项：原话、数量、种类（货、施工、费用），货顺带对上目录里的一条，拿不准就不对；不是报价单时写明是什么文件。另有几句给运营的话（notes）：清单上看不出来的事，以及没读的文件和原因。不记价格、折扣、补贴和付款条件。存在该次提交上；提交已被接收的，读完就按 11.8 写进工单清单或标"要核对"，并记下是哪一种；读出来和运营上一次核对清单时的那次一样、或者和它替换的那次一样的，不再标（助手没给型号的项先借用两边合起来给同一种类、同样原话的项的那一个型号，给了不止一个的不借，再两边都按目录现在的样子对型号来比；一样指同样的东西、同样的数，几行相加的只看加起来是几，拿不准的数分行也要一样；订单再次接收之后，上一次核对时的那次不再算）；读到了却一项都没列出来的，不和清单比 |

原则：

- AI 写的、读的内容，页面上一律标明 Written by AI / Read by AI，并提示可能有错。
- AI 填进房产资料的值带来源标记（from the bill / from the summary），有人手动改过之后标记消失；填入和修改都有操作日志。
- AI 不替人做决定：不发信、不归档、不改阶段。系统自动发给客户的四封邮件（见 11.4）用的是管理员写好的模板，不经过 AI。
- 每次只把当前这一张订单的资料送给模型，不含其他客户的任何内容。写总结、回信草稿和交接简报时，送出去的是这张订单销售一侧的全部记录，包括客户姓名、安装地址、NMI、零售商、线索来源、定金数字；运营一侧的内容不送（工单各项、运营备注、补贴、运营传的文件和邮件），只带接受、安装完成、尾款到账几个节点，见 11.7。读账单和认附件时送的是那一个文件；读报价单时送的是客户接受的那一版报价文件或签字合同，以及目录里各型号的名称；客户资料上登记的电话不送，登记的邮箱一般不送，但写回信草稿时，来信如果没有显示名，发件地址会随来信送出。客户写的内容用定界符包起来，并要求模型把它当材料而不是指令。
- 客户数据会经由 Gemini 接口交给 Google 处理（改用 Anthropic 时经由 Anthropic API 交给 Anthropic），可能在境外处理，Google 不承诺处理地点，隐私政策需有相应条款。Gemini 只能用付费服务：密钥所在的 Google Cloud 项目要关联有效的结算账号，否则按免费服务的条款，发过去的内容可能被人工审阅，条款也写明不要发个人信息。
- 每次调用记一条 AiRun：用途、订单、谁触发、模型、token 数、耗时、成败及原因。Administration → AI assistant 页显示 30 天用量、按标价估算的金额和失败记录。
- 花费的几道闸：
  - 自动任务有 24 小时请求上限（默认 300），其中同一张订单 24 小时内最多 25 次，一位客户一次发来几十个附件不会把所有人的额度用光，超出的第二天继续。
  - 每人每小时最多 60 次按钮请求。每次请求在发出之前先登记，同一个人的登记逐个排队，所以同时发出再多请求也过不了这个上限。服务器中途停止留下的未完成记录，15 分钟后记为失败，对应的对象会重新排队。
  - 失败后的重试分两类。**问题出在这个对象身上**（答案不可用、答案存不进库、服务不接受这次请求、模型拒绝）：按 10、30、90 分钟退避，一天四次后当天不再试。**问题出在服务身上**（连不上、过载、超时）：不占这四次机会，只把重试隔开，10、30 分钟，之后每小时一次，一天八次后当天不再试；一个每次都超时的文件看起来和服务故障一样，所以仍然要隔开。密钥或账户的问题不记在任何对象头上。
  - 服务本身出问题时整轮停下：密钥或账户有问题暂停 15 分钟，连不上暂停 5 分钟，期间只要有一次请求成功就恢复。一轮里遇到第一次这类失败就不再往下试。暂停和上一条的间隔都从失败的那次请求结束时算起，不从发出时算：后台请求超时后再试一次，前后要十分钟。
  - 排队不被卡住：每类任务从等待的对象里挑当下可以试的，正在等重试的不占名额。总结按客户来信等得最久的先写。
  - 服务不接受某个文件的请求（HTTP 400 一类）不会马上判定为"文件读不了"：Anthropic 的账户达到自设的花费上限时就是这样回答的（Gemini 到了上限回 429 或 402，分别按连不上和账户有问题处理），请求普遍出了问题时任何服务也会这样回答。只有同一个文件之前被拒过一次、此后又有别的请求成功过，才认定是文件本身的问题并不再尝试。模型明确拒绝的仍然立即了结。
- 写给同事看的内容默认一次写英文和中文两份：总结、简报、附件说明、账单的费率类型和备注、读报价单的备注。每人看到的是自己界面语言的那一份。管理员可以在 Administration → AI assistant 改成只写英文或只写中文。回信草稿不在其中，它跟随客户来信的语言。报价单上的原话、型号、姓名和地址两份里都保持原样。以前只写了一种语言的总结和简报照原样显示，并提示点 Write again 就有另一份。

---

## 13. 提醒与通知

- **没有待办页（2027-01-01）。** 该办什么只看一个地方：工作台（14.1）。原来的 Tasks 页去掉了，旧地址 `/tasks` 转到工作台。什么时候该联系客户由系统算（4.6），不用人建待办。
- 销售自己要记的事，在订单页右边的 Reminders 卡上加一条提醒（Add reminder）：提醒什么、哪天几点。到那天订单出现在工作台，订单页最上面的卡片也列出这条，点 Done 勾掉；到点时发站内通知和邮件。它和跟进的日子并行，不会把跟进往后推；两个在同一天时，先说自己写的那条。订单结束之后加的提醒照样会到工作台。
- 系统为几件事建的提醒：暂缓到期回访（订单不在跟进的阶段时）、闲置提醒（同上，见第 6 节）、运营拒绝或退回、Pylon 上客户已接受（提醒记录定金）、Pylon 上签了另一版待确认、向客户要尾款（尾款转到销售手里时）。其中四种在起因解决后自动完成，不会一直挂着显示逾期：运营退回（运营再次接收后）、Pylon 上客户已接受（记录定金后）、闲置提醒（订单上有动作后）、要尾款（尾款确认到账后）。暂缓到期回访和版本确认由销售自己勾掉。
- 点错了 Done 的提醒可以重新打开（2027-01-01）：订单页的提醒卡上，已完成的提醒旁边有 Open it again，时间线记一笔。这只对人自己勾的提醒：系统为它自己盯着的事建的那几类（收尾款、被运营退回、闲置提醒、定金被退和 Pylon 上客户已接受）跟着事情走，事情办了系统关掉，事情回来了系统再打开，旁边没有这个按钮，服务端也拒绝。
- 重新打开的提醒归订单现在的负责人。
- 通知中心：未读计数；可按类型筛选（线索与分派、闲置提醒、客户邮件、售后、定金与尾款、运营、提醒、资料、Pylon、其他），各类型带未读数；可只看未读。
- 售后的通知：新开的单、单子里客户的来信、同事加的备注，发给单子所在的那一方；转交发给接手的人；关单发给登记的同事。转交和人登记的新单同时发邮件，其余只在站内，因为看售后邮箱的人已经有那封信。两天以前的旧信补读进来时只进列表，不通知。来信被判为不是客户（This is no customer）、售后单删掉时，关于它的通知一并删掉，不留在铃铛里。
- 每日摘要：每人可以自己选择"每天早上一封摘要"代替"每条通知一封邮件"。摘要在业务时区早上 7 点后发出，按类型列出上一次摘要之后新产生、仍未读的通知，没有新的就不发；发送失败下一轮重试。关掉摘要时，已经在等摘要的通知不会一次性补发。
- 通知邮件：产生两分钟后发，已在系统里读过的不发。发送失败按 2 分钟、10 分钟、30 分钟、2 小时、6 小时、12 小时的间隔重试，约一天后放弃。可直接走 SMTP，也可经网站的 HTTPS 邮件中继发送（Railway 屏蔽外发 SMTP）。

### 13.1 客户来消息时怎么提醒

2026-12-26 加。在这之前通知是写了的，但只是左侧菜单靠下的一个灰色数字变了，一分钟刷新一次；角色多的账号，这一项还在屏幕下沿之外。业务方的要求是：客户回复了，至少要让销售、运营或售后知道。

**哪些算客户的消息。** 客户做了什么的通知：订单上的来信、等着认领的来信、同一位客户再次询价、在 Pylon 上签字或接受、签了另一版、签字或付款没能生效、经支付网关付了定金；售后单上的新单和客户的来信。同事做的事和系统自己的提醒不算，例如分派、运营退回、同事的备注、提醒到期。清单在 `packages/core/src/domain/notifications.ts` 的 `ORDER_NEWS_TYPES` 和 `REQUEST_NEWS_TYPES`。

**每个页面上。**

- 页头右上角有铃铛，红色数字是本人未读通知的条数。点开列出最新的 6 条，每条点开就是那条通知要去的地方，同时记为已读；下面是全部通知的入口和"全部标为已读"。
- CRM 开着时有新通知，在右下角弹出，最多叠三条，多的写成"还有 N 条"。客户的消息标着"客户消息"，不会自己消失，要关掉或点开；其他通知 12 秒后自己收起，标签页不在前面时不计时。在别处读过的，弹出的那条跟着消失。
- 浏览器标签的标题前面带未读条数，例如 `(2) Orders · Bluven CRM`。
- 左侧菜单的 Notifications 排在最上面，数字是红色的。
- 浏览器每 30 秒问一次有没有新的；标签页回到前面、切到别的页面时也问。问的是 `/api/me/news`，不算一次操作，不延长登录。新到的通知如果和眼前的页面有关（同一张订单、同一张售后单，或者几个列表页），页面自己刷新一次；正开着弹窗或标签页不在前面时，等关掉或回来再刷。
- 一个标签页刚打开时，已有的未读只显示在铃铛上，不再弹出；弹过的记在这个标签页里，刷新页面不会再弹一遍。铃铛每次只取最新的 20 条未读，未读更多的人读掉一条，更早的一条就进到这 20 条里：它不是刚到的，不弹出。浏览器只弹出写下的时间晚于标签页打开那一刻的，往前留一分钟的余地，时间都按服务器的钟算，不用电脑自己的。规则在 `packages/core/src/domain/notifications.ts` 的 `toAnnounce`。

**列表和订单上。**

- Orders、Unassigned leads、Operations 的各个列表和 Customer care 的售后单列表上，客户有新消息的那一行有蓝色的标记，写着有几条。Operations 的每个分页上另有一个蓝色数字，是那一栏里有几张订单的客户来了消息，因为来信的订单多半不在默认打开的那一栏。
- 打开订单（销售的、运营的、售后看的）或售后单，顶部写明最新一条是什么、什么时候来的，有来信时带"看邮件"的按钮，Email 分页上有新来信的条数。
- **打开就算看过。** 进到这张订单或售后单的页面，关于它的客户消息记为已读，列表上的标记和铃铛上的数字随之减少。只在人真的进到页面时才算：浏览器预先加载不算，标签页在后台打开的，等到它被看到才算。页面开着时新到的不会自动算看过：顶部的提示留着，点"知道了"，或者在这张订单里再点开一个分页（比如去看邮件），才记为已读。
- 标记是按人的：只有收到那条通知的人看得到。主管在别人的订单上看不到标记，除非订单没有销售、通知发给了主管。

**电脑桌面上的提醒。** Notifications 页可以打开，按浏览器各自设置，记在浏览器里，不记在账号上。打开之后，CRM 的标签页不在前面时，新通知由浏览器在桌面上弹出，点它回到 CRM。浏览器不允许时页面会说明。CRM 的标签页都关了就收不到，这不是推送。

**怎么做的。** 没有改数据库。标记是从本人未读的通知里算出来的：订单按通知上的 `orderId`，售后单按通知的链接（售后单的通知也带着订单号，而那张订单并没有被写到）。查询在 `packages/core/src/services/news.ts`，页面上的部分在 `apps/web/src/components/news.tsx` 和 `customer-news.tsx`。客户来信的通知仍然只在系统内，不发通知邮件，因为邮箱的主人手里已经有那封信。

---

## 14. 工作台与报表

### 14.1 工作台（Workbench，2026-12-31）

业务方的意见是系统看起来臃杂，看不出主次，每个角色不知道下一步该干什么。工作台是对这条意见的回答：它是登录后的第一页，左侧菜单里排在 Notifications 下面，地址 `/work`。它不存任何东西，每一行都是从订单的现状按规则算出来的，用的就是订单自己页面上的那套规则，所以两处不会说出不同的话。

页面从上到下三部分（排法在 2027-01-01 按调研结论改过，见下面“数字和两张清单”）：

- **一排数字。** 一个框里并排几格，每格是一个名字、订单的张数，下面小字写其中几张过期、几件要办。销售、运营两侧和主管的总览按节点数，财务一侧按事情的种类数，售后一侧没有。点一格只看这一格的订单，点 Everything 看回全部。
- **To do now（现在要办）。** 该自己动手的订单，一行一张：第一件要办的事写在最前面，其余的写在 Also 后面；中间是客户、订单号和地点，后面是状态和负责销售。整行是一个链接，直接到办这件事的地方。最急的排最前，标 Do this first。
- **Waiting（在等）。** 在现在要办的下面，是下一步在别人手里、或者已经约好日子的订单：状态、补充说明、下一步轮到谁、已经安排的下一件事。

每种工作在工作台上有自己的一侧，所以每个有角色的人登录后都到这里。一个人有几种工作的（比如主管兼销售兼运营兼财务），页面上方有分栏 Overview、Sales、Operations、Finance、After-sales，各带现在要办的条数；只有一种的不显示分栏。

| 哪一侧 | 谁看得到 | 列的是什么 | 现在要办 | 在等 |
|---|---|---|---|---|
| Sales | 销售；名下有订单的主管 | 自己名下还没结束的订单，包括交给运营之后的 | 按下面的规则 | 按下面的规则 |
| Operations | 运营 | 等接受的订单、运营处理中和已安装待尾款的全部工单、退回销售的订单，以及已经关闭但还有事没办完的工单（证书没归档、补贴没到账等，状态写 Completed，办完就离开）。运营的订单不分个人，每位运营看到的一样 | 等接受的订单：Accept or refuse the order，过了接收期限的标为先办，并写明应在哪天前接收。工单：工单页“现在要办”里的那几件，原样照搬 | 只剩等别人或等货、而且没过期限的工单；退回销售的订单 |
| Finance | 财务 | 已安装待尾款的工单、取消后定金待退的订单，以及安装完成后发票或安装费还没办的工单，付没付清都算 | 按下面的规则 | 已经安装完成、尾款还在客户或销售手里的工单 |
| After-sales | 售后 | 售后单，不是订单，所以这一侧没有上面那排数字 | 等售后答复的售后单，等得最久的排最前 | 转给运营或销售的售后单，以及在等客户回复的 |
| Overview | 主管、管理员 | 全公司有人负责、还没结束的订单 | 标题是 To look at（需要过问）：定好的日子过了的、等过了期限的（4.4，包括并网和补贴这两种不改状态的）、被运营退回的、闲置到了提醒主管那一档的，每行写明原因；另外是没人能接的售后单 | 标题是 Running as planned（按计划进行）：其余全部 |

**销售一侧的规则。** 一句话：下一步在自己手里的订单算现在要办，在别人手里的算在等。正在跟进的订单（了解需求、方案已发），从下次跟进那天起算在自己手里，之前算在客户手里（4.6）。

| 情况 | 现在要办里写什么 |
|---|---|
| 被运营退回 | Sort out what operations sent back，最急 |
| 客户来了消息还没看 | Read what the customer wrote |
| 客户来信看过了还没回，或者来电没接到、还没回电话 | Answer the customer，或 Call the customer back；过了一天还没回的最急 |
| 有提醒到期或过期 | 提醒的标题；过期的最急 |
| 新线索 | Open the job |
| 了解需求，到了该联系客户的日子 | Contact the customer，联系过的写 Contact the customer again，注明联系过几次；过了那天最急 |
| 方案已发，到了跟进的日子 | Follow-up 1、2、3，注明几天没回复；过了那天最急 |
| 跟进 3 次没有结果，日子也到了 | Decide how to go on |
| 设计方案 | Finish the design and send the proposal；客户要改的写 Finish version 2 and send it to the customer |
| 客户同意了，等定金，到了该问的日子 | Ask about the deposit，注明问过几次；过了那天最急。没到那天在“在等”里，写着等客户付定金 |
| 已付定金 | Complete the handover and push the order |
| 尾款转到了销售手里 | Collect the balance from the customer；到了付款日最急 |
| 闲置到了提醒销售那一档 | 新线索、设计方案、已付定金：原来那一条上注明几天没动。到了提醒主管那一档最急，正在跟进的订单也一样 |

- 点一下联系的结果，订单就从“现在要办”挪到“在等”，写着 Planned 和下次的日子；到了那天自己回来。设计方案这一步没有固定的日子，要先放一放的，加一条以后日子的提醒，到那天之前它在“在等”里；闲置到了提醒那一档的除外。
- 还没到跟进日子的、已推送运营、运营处理中、已安装待尾款、暂缓的订单在“在等”里，写着状态和轮到谁。客户来问货到没到、哪天安装，销售在这里一眼看得到。
- 系统自己建的几种提醒（运营退回、要尾款、闲置提醒、暂缓到期）说的是状态、跟进和闲置天数已经说了的事，工作台上不重复列。
- 结束的订单（已完成、丢单、取消）不在工作台上，除非有人给它写了提醒，例如补寄保修卡：到那天它出现，勾掉就离开。

**运营一侧**直接用工单页的规则（11.2 的“会列出的事”），所以工作台上的第一件事就是工单页上从上往下第一行要办的事，链接落在那一行；工单页上亮蓝灯在等的，工作台也写在等什么。

**财务一侧的规则。** 财务管的是每张订单的钱，所以这一侧只列钱上还有事的订单。

| 情况 | 现在要办里写什么 | 点进去到哪 |
|---|---|---|
| 订单取消了，定金登记为待退 | Pay the deposit back，注明哪天取消的，最急 | Payments 页 Refunds to pay 分栏里这张订单的那一行 |
| 销售说客户已经付了尾款 | Check whether the balance has arrived，最急 | Payments 页 Balances due 分栏里这张订单的那一行，确认到账就在那里点 |
| 安装完成了，而且没有待付的尾款 | Close the job | 同上 |
| 发票开了，但没送到客户手里 | Get the invoice to the customer，注明原因，最急 | 财务看的订单页的发票分栏 |
| 发票在 Xero 里建不过去，或者去不掉 | Get the invoice into Xero 或 Take the invoice out of Xero，注明原因 | 同上 |
| 安装完成了还没有发票，而且系统不会自己开 | Make the invoice，注明为什么系统不自己开 | 同上 |
| 安装完成了还没填安装费 | Enter what the installation cost | 财务看的订单页的成本分栏 |

- 这几件事就是菜单上 Payments、Invoices、Costs 三处的数字所数的那些，工作台把它们按订单合在一起：一张订单有几件事，第一件写在前面，其余写在 Also 后面。
- 尾款还在客户或销售手里、别的都办完了的工单在“在等”里，写着状态和轮到谁。系统会自己随尾款开发票的工单，财务不用管发票，也在“在等”里。
- Payments 页上的行有了自己的位置：从工作台点进去，页面直接停在这张订单的那一行，并且标出来。

**数字和两张清单（2027-01-01）。** 调研里成熟的工单软件，首页都是“一排数字，每个数字是一张清单”，清单是默认的看法，位置定下来就不动。工作台原来在最上面列出每个状态有几张，订单一多就是二十来个小标签，而且每天都不一样；两张清单左右并排，右边那张又窄又长，一行要三四行字。这一版改的是排法，规则和每一行说的话没有变。

- **节点的数字。** 销售、运营两侧和主管的总览，数字就是看板的那几列（见下面“看板”）：销售和总览从 Proposal 到 Balance 六格，运营从 Handover 开始四格，没有订单的格子也留在原位，数字写成灰色；不在节点线上的订单（暂缓的，关闭后还有事没办完的）有的时候在最后多一格 Other。每格的三个数是朝这个节点走的订单有几张、其中几张过了定好的日子、几张有事要这一侧办（总览上写的是几张要过问）。节点和订单页、看板用的是同一组，所以一张订单在三处的位置是同一个。
- **状态那一排（2027-01-01 晚些时候加回来）。** 业务方要工作台和订单、工单的状态同步。销售和运营两侧，数字下面直接列出手上的订单现在有的各个状态，每个前面是它自己颜色的圆点，后面是几张，有过了日子的是红点。点一个只看这个状态，不用先点格子。主管的总览是所有人的订单，状态太多，仍然先点一格再出现。名字、顺序、颜色和运营列表上那一排是同一份（4.4）。
- **点一格。** 地址带上 `at`，两张清单只留这一格的订单，数字下面的状态只剩这一格里的（第一个是 Every status）。再点一个状态，地址带上 `status`，清单只留这个状态；看板上状态小组的链接到的也是这里。选了状态，它所在的那一格也亮着。
- **财务的数字**不是节点，财务办的事不在节点线上。固定四格：Refunds、Balances、Invoices、Costs。一张订单有两种事，两格都数它。Balances 数的是尾款还没收到的工单，不管上面还有没有别的事要办，其中要办的是销售说客户已付、等查账的；只有尾款有“过期”。点一格之后，现在要办是这一种要办的事，行上先写这一种；只是算在这一格里的工单在“在等”里。比如尾款还在客户手里、发票还没开的工单，在 Balances 这一格里是在等，在 Invoices 这一格里是要办。
- **清单上下排。** 先是现在要办，再是在等，各占整行的宽度。宽屏上每一行三列，两张清单的列上下对齐：这一行说的事；客户、订单号和地点；状态和负责销售。在等的行把状态放在最前面，紧跟着是最能说明在等什么的那句话：状态自己带的日子或原因，没有就是已经安排的下一件事，再没有就是在等什么、轮到谁；其余的用小字写在下面。屏幕窄时客户挪到第一列下面，手机上状态排在最后。
- **筛过之后清单是空的**，写的是“这一项里现在没有要办的”，不写“现在没有要办的事”，因为别的格子里可能有。

**售后单在工作台上。** 售后单不是订单，但它是一件有人在等答复的事，所以它出现在轮到的那一侧的现在要办里，排在订单前面，写着 Answer what the customer asked、客户的原话或者接电话的人记下的标题、客户、售后单号和订单号，点进去是售后单。

| 售后单在谁手里 | 出现在哪一侧的现在要办 | 谁在“在等”里跟着 |
|---|---|---|
| 售后 | After-sales | |
| 转给了运营 | Operations | After-sales，写着 With Operations |
| 转给了某位销售 | 这位销售的 Sales | After-sales，写着 With 和这位销售的名字 |
| 转给销售但没说给谁，或者那位销售已经停用；没有任何人有售后角色时，售后手里的也算 | Overview 的 To look at | |
| 在等客户回复 | 不在任何人的现在要办里 | 当时办这张单的那一侧，以及 After-sales |

按上面的数字或状态筛选时只看订单，售后单不显示。超过一侧列得下的条数时，下面有一句话和到 After-sales 页的链接。

**主管的总览**上方另有一排数字：下一步在销售、运营、运营或财务、客户、供应商手里的各有几张，其中几张过期，还有几张在等约好的日子；以及未分派线索数，口径和 Unassigned leads 页一样，点进去就是那一页。每一行点进去是订单，行上写着为什么要过问：过期的写明过的是哪个日子，即尾款过了付款日还没到账、货过了预计到货日还没到、安装日已过而工单还没标为安装已完成；被运营退回的和闲置的各有一句。按计划进行的写着销售约了哪天办什么。主管在这里不办事，只看哪里卡住了。

**看板（Board）。** 销售、运营两侧和主管的总览除了上面的清单，还可以换成看板来看。页面右上角有 List 和 Board 两个按钮，选了哪个记在这台电脑的浏览器里（cookie `workview`，一年），下次打开工作台还是这个样子。财务和售后两侧只有清单：财务那一侧列的是钱上的事，售后那一侧列的是售后单，都不是沿着节点线走的。

- **列是节点。** 一列是节点线上的一个节点，放的是正朝这个节点走的订单，所以订单在看板上的位置和它自己页面上点亮的节点是同一个。销售和总览从 Proposal 到 Balance 共六列（Lead 是起点，没有订单朝它走），运营从 Handover 开始四列。这几列即使是空的也留着位置，只是窄一些，看得出哪一段没有订单。暂缓的订单不在线上，放在最后一列 Other，有才显示。
- **列里按状态分小组。** 每个小组前面是状态的名字和张数，点它回到清单并只看这个状态。一个小组最多列 12 张，再多的用同一个链接去清单看。列头写着这一列共几张、其中几张现在要办。
- **卡片。** 一张订单一张卡片：客户、地点、谁的订单，下面是第一件要办的事，或者它在等什么和已经安排的下一件事。带点的是现在要办的，红点和红框是最急的，没有点的是在等的；过了定好的日子的，等什么那一行是红字。整张卡片是链接，去的地方和清单里那一行一样。给主管看的卡片先写销售的名字，给运营看的先写地点。
- **不能拖。** 订单走到哪一步是按事实算出来的，比如定金到没到账、货到没到，不是谁把卡片拖过去就算的，所以看板只用来看。要推进一张订单，点卡片进去办那件事。
- 这一侧的售后单不是订单，列在看板上方：等这一侧答复的在前，转给别人或在等客户回复的在后，点进去是售后单。
- 地址里写了 `view=list` 或 `view=board` 时以地址为准，并且在各侧之间切换时带着走；没写时用上次选的。

原来主管的 Dashboard 改名 **Reports**（报表），内容不变，见下一节。

### 14.2 报表

经理视角（销售只看自己的那部分）：

- 所选区间内：新线索数、付定金数（占新线索的比例、从进线到付定金的平均天数）、运营接收数、完成工单数、丢单数
- 此刻：未分派线索、已付定金待推送、被运营退回、闲置订单三档（提醒销售 / 提醒主管 / 回池日之后）
- 按接入渠道（Leads by intake channel）：各渠道线索数，以及其中已开始跟进、已发方案、已付定金、丢单的数量和进线到定金的天数
- **按线索来源（By lead source）**：订单上的线索来源，自动填的和销售选的一样算。各来源的开始跟进的张数、付定金数、这些成交的方案总价合计、完成工单数。合作方按这张表结算。每一列按自己的日期统计：区间内开始跟进的、区间内付定金的、区间内完成的
- 各销售：在手订单数、各阶段分布、区间内付定金数、平均首次响应时长（分派到第一次外发邮件 / 电话）、闲置数
- 丢单原因分布
- 最近八周趋势（线索、定金），最近十二个自然月趋势（线索、定金、运营接收、完成、丢单）
- 导出：所选区间内进线的订单明细 CSV，每张订单一行，带线索来源、接入渠道和到达各阶段的日期（开始跟进、开始设计、方案发出、定金、推送、运营接收、安装日期、安装完成、关闭），以及方案总价、定金和尾款。经理导出全部，销售导出自己的；导出写入操作日志

口径：**成交按定金记录的日期算**。漏斗逐级包含（付了定金的一定算发过方案，发过方案的一定算开过工，即使当时没人点）；日期区间按业务时区的自然日计算，夏令时切换日也准确。

闲置只有一个口径：距上一次员工动作的天数，对照 Rules 里的三个天数。报表的三档数字、按人的闲置数、订单列表的筛选和徽标都用它，每个数字点进去就是它数的那些订单。这个口径不依赖提醒是否已经发出。

订单列表（All orders / My orders）可按"在谁手里"、线索来源和接入渠道筛选，见 14.3。

**交付和回款（Delivery and collections，2027-01-01）。** 上面那张报表只讲销售。成熟的工单软件还有一张讲交付和钱的：每一段要多久，外面还欠着多少。这一张给主管和财务看（`seesDeliveryReport`，和能看定价的是同一批人），在菜单的财务组里，地址 `/reports/delivery`。销售、运营和售后打不开。它只读订单上已经记下的时刻和金额，不另存数据，也不发提醒。一页三块：

| 块 | 内容 | 口径 |
|---|---|---|
| 每一段用了多少天 | 七段各自的订单数、中位数和最长天数：咨询到定金、定金到推送运营、推送到运营接收、接收到安装完成、安装完成到尾款到账、定金到安装完成（客户等了多久）、申请补贴到补贴到账 | 按业务时区的自然日算。一段算在它**结束**的那个区间里，不管什么时候开始。区间在页头选，默认最近 90 天。用中位数不用平均数，是因为一两张拖得很久的单会把平均数带偏 |
| 客户还没付的尾款 | 已安装、尾款没到账的工单：合计，按未到期、到期 7 天以内、过期 8 到 30 天、过期 30 天以上四档的金额和张数，以及每一张的金额、安装日、到期日、过了几天、现在在客户手上还是在销售手上（销售说客户已付的，标出来请核对账户），到期最早的排最前 | 按今天算，不随区间变。金额取安装完成时请客户付的数，没有就取方案总价减定金；两样都没有的算张数，不算进合计，并注明有几张。到期日和转给销售的规则见第 10 节，到期当天起算到期 |
| 还没到账的补贴 | 已安装、有补贴、补贴没到账的工单，**已关闭的也算**：金额、安装日、申请日和申请方式、最晚到账日、过了几天；还没申请的标出来。合计旁边写着其中几张过期、几张还没申请。过期最久的排最前，其次按最晚到账日，还没申请的在最后 | 按今天算。最晚到账日是申请日加上“等待的期限”里对应的工作日数（4.4，普通方式和快速方式各一个），过了这天才算过期。主管总览只列没关闭的订单，尾款到了而补贴没到的工单只有这里还看得到 |

2027-01-02 再加两块，都按页头选的区间算。**外部办理要多久**（How long others take）：并网批复、补贴到账和每一种手续，从申请到办妥的中位数和最长天数，并网按电网公司分开，旁边是还没办完的张数，最慢的排最前。**上门和改期**（Visits and days that were moved）：三种上门各几趟、改过期的占多少、每一种原因几次，以及一次没做完、要再去的有几趟。

尾款那一块里，财务点客户姓名进 Payments 里待收尾款的那一行，在那里确认到账；主管进订单页。补贴那一块里，主管进订单页的 Operations 页，财务进这张订单的发票和成本页。订货单行的单价是选填的（11.8），所以这张报表不讲欠供应商的钱。为了让主管也能读到待收尾款，`listFinalPayments` 的读取放宽到主管；确认到账仍然只有运营和财务能做。

### 14.3 订单列表和左侧菜单（2026-12-31）

照 Twenty 重排页面的最后一块。两处都是每个人每天要经过的地方，规则没有变，变的是摆法。

**订单列表（All orders / My orders）。**

- **在谁手里是一排标签。** With sales、On hold、With operations、Completed、Lost、Cancelled、Everything。原来是一个叫 Show 的下拉框，要点开才知道有哪几种。
- **筛选排成一行。** 搜索框、销售（只有主管有）、线索来源、接入渠道。每个筛选的名字写在框里面，上面不再各占一行标题。下拉框一选就生效；搜索只搜当前这个标签里的订单，按回车或点 Search。
- **Clear filters 连框里的字一起清。** 它清掉这一行的筛选，标签不变。原来点了之后列表已经是全部，搜索框和下拉框里显示的还是旧值，看上去像筛选还在。
- With sales 这个标签下面还是那一排阶段小标签，带数量，闲置的入口也在这里。
- **列按主次排。** 订单（客户姓名和订单号）、状态、下一步、最近动作，然后才是联系方式、地址、销售（只有主管有）、线索来源。状态一格里，补充说明在状态的下一行；运营和财务的列表用的是同一个格子，状态后面还写着"下一步在谁"。
- **"下一步"写要做什么、哪天做（2027-01-01）。** 原来这一列叫"下一项待办"，只显示有人手动建的待办，所以几乎总是空的，而旁边写着"下一步：销售"。现在它和工作台读同一条规则（`nextStep`，见 4.6）：到了日子写 Today，过了写 Overdue 和原来的日子，没有固定日子的只写要做什么，轮到别人的用灰字写在等什么。在销售手里的订单，这一列不会空着。
- **按阶段筛选的那排按钮里，了解需求、设计方案、方案已发框成一组。** 框的第一个按钮是总称 Following up（跟进中），点它列出三步的全部订单；后面是 To follow up today（今天该跟进）。地址分两行，街道在上，区、州和邮编在下。线索来源写销售登记的那一项；还没登记的写 Not recorded，下面写线索是从哪个渠道进来的。
- **一行两行字，表格不超出页面。** 各列按比例分页面的宽度，太长的文字在格子里截短，鼠标停在上面看全文。原来每一列按最长的文字撑开，一行有三行字，列多的时候表格比页面宽。英文界面里"下一步在谁"比中文长，个别行会折成三行。

**别的列表也这样开头（2027-01-01）。** 按调研结论重做界面的第四批。成熟的工单软件里，一张列表的第一列就是这一行说的那样东西，名字本身是链接，行尾只放会改动东西的按钮。这里原来各写各的：销售的列表以客户姓名开头、姓名是链接；运营的列表以订单号开头、订单号不是链接，要点行尾的 Open；财务的几张表以订单号开头，有的订单号是链接，有的行尾另有 Open，退款清单完全点不进去。现在所有关于订单的列表第一格都是同一个（`apps/web/src/components/record-cells.tsx` 的 `RecordCell`）：客户姓名在上，是进这一单的链接；订单号在下；属于这一单的标记（客户有新消息、第几次推送、已取消和退款状态）排在订单号下面。

- **用它的列表。** 销售的订单列表；运营 Orders and jobs 的五栏；财务 Payments 的定金（两张）、待收尾款、已收尾款、待付退款和已退款；Costs；Invoices 里还没开发票的工单；Pricing 的每一单；订货页里待订的货；资料保留期的清单。表头统一叫 Order。
- **链接去哪里。** 去这个人读这一单的地方：运营去工单页，财务去财务的订单页，定金的行去定金页。退款的行去被退的那笔定金的页面，付退款要看的凭证和流水号在那里（`listPendingRefunds` 和 `listPaidRefunds` 为此多取了定金的 id）；没有定金记录的行只写姓名。
- **不是订单的列表按同一条规则。** 订货单的列表以订货单号开头，单号是链接，下面是供应商报价单号；已开的发票以发票号开头，发票号链接到这一单的发票页，下面是订单号。客户、售后单、未分派线索三张列表原来就是这样。
- **行尾只留真要办的事。** 只用来打开的 Open 都去掉了（运营四栏、订货单、定金两张、没开发票的工单里不用手工开的那些）。留下的：To accept 里的 Review，接不接是这一栏要办的事，仍是主按钮；财务的 Final payment received、Correct the payment、Take the payment back、退款的两个按钮、Enter a cost、Make the invoice。Make the invoice 只在要手工开的行上出现。
- **地址单独一列。** 运营和定金的列表里地址原来挤在客户姓名下面，现在单独一列，太长的截短，鼠标停在上面看全文（`PlaceCell`）。Costs 的列多，地址留在订单号下面。Costs、Invoices、Pricing 里原来压在订单号下面的状态标签单独成了 Status 一列。
- 录入订货单的那一页，待订的货也以客户姓名和订单号开头，但不是链接：离开这一页会丢掉已经勾选和填写的内容。
- 规则、权限和每个按钮的作用都没有变。

**左侧菜单。**

- Sales、Finance、Operations、Customer care、Administration 五组，每组的标题是一个按钮：点一下收起，再点一下展开。Notifications 和 Workbench 在最上面，不属于任何一组，一直都在。
- **收起的一组只留标题。** 组里各项的数字加在一起写在标题上，其中有红色数字的，合计也是红色，所以收起来不会漏掉在等的事。正打开的页面属于收起的那一组时，这一项仍然显示。
- **一开始只有 Administration 是收起的。** 设置用得少，又是最长的一组；菜单里只有这一组的人除外。其他各组都展开，订货、库存这些每天要用的入口照旧直接摆在菜单里。
- **选择记在各人自己的浏览器里**（cookie `navfolded`，保留一年），下次打开还是这样。换一台电脑或换一个浏览器要重新选一次。
- 手机上菜单横排在页面上方，不分组，也不能收起。

---

## 15. 操作日志

- 记录对象：所有实体的创建、修改、删除，分派、自己领和改派，开始跟进与线索来源，阶段与旁路状态变更，资料增删与下载，定金的记录与确认，运营接收 / 退回 / 工单更新 / 安装完成 / 补贴 / 尾款，发给客户的自动邮件，售后单的登记、对客户、转交、改状态、关单和不收的发件人，Xero 的连接、断开、科目的选择和财务在发票上点的几个按钮，权限与配置变更，登录与授权事件。
- 记录内容：操作人、时间、IP、实体、改前 / 改后完整值。
- 只增不改不删，数据库层面同时拒绝 UPDATE、DELETE 和 TRUNCATE，唯一的例外是试用阶段的清空数据（见 16.1）；管理员可按人、按订单、按时间检索与导出（导出为流式，不受数据量限制）。
- 文件的每次查看和下载都记录。同一人对同一文件的同一种访问，几分钟内只记一次（浏览器会分段取同一个文件）。

### 15.1 登录与访问方面的规则

- 密码错误在核对密码之前先计数，所以同时发来多少次猜测，被真正核对的也只有 5 次。之后账号锁定 1 分钟起、逐次加倍、最长 15 分钟。
- "尝试次数过多"的提示按输入的邮箱计，不管这个邮箱有没有账号，所以从提示和响应时间都看不出哪些邮箱是账号。
- 会话 14 天不用即失效，登录后最长 90 天；页面自己发的后台请求不算"在用"。
- 所有服务端动作在运行时校验入参类型；带文件的请求先验权限再读文件；对外的接口读取请求体时限长。
- 同一个网络 10 分钟内最多 20 次登录尝试，不论对错、不论哪个账号。IPv4 按地址算，IPv6 按 /64 算。这个计数和上面按邮箱的暂停都记在网页服务的内存里，重启即清零。
- 删除用户：管理员在 Users 页面删除，不能删自己，所以总有一个管理员在。对方的会话立刻结束，账号从所有名单里消失，连着的邮箱由后台任务断开。这一行数据留着，只为了订单、资料和操作日志上的名字；登录邮箱换成一个不存在的地址，原来的地址可以建新用户，也不再算同事的地址。名下有没做完的订单时（没丢单、没取消、没关闭，包括已经在运营手里的），要先选一位在职的销售接手，订单和未完成的提醒一起转过去，再删除。运营手里的订单不分个人，所有运营都能处理，所以删除运营时不用转；做完的、丢单的和取消的订单仍记在原来的人名下；其中丢单的以后恢复时，这个人会重新出现在 Team 页，好把订单转走。删除不能撤销，暂时离开的人用停用。
- 管理员在 Users 页面重置密码时，账号的锁定和按邮箱的暂停一并解除。命令行重置是另一个进程，只解除锁定，暂停要等它自己过去，最多 5 分钟。
- 忘了密码的人自己重置（2026-12-26 加的）。登录页有“Forgot your password?”，填登录邮箱，系统往这个邮箱发一封带链接的信，点开设新密码。链接里是 32 个随机字节，数据库里只存它的哈希；60 分钟内有效，只能用一次；打开页面不算用掉，因为邮件程序会先替人把链接点一遍。设好之后，这个账号在别处的登录全部退出，锁定和暂停解除，其余没用的链接作废，也不再要求登录后改密码。不管邮箱有没有账号，页面的回答都一样，查账号和发信都在回答之后做，所以从回答和快慢看不出哪些邮箱是账号。一个账号一小时最多 3 个链接，一个网络 10 分钟最多要 5 次。要了链接、发没发出去、谁用链接设了密码，都记在操作日志里，日志里没有链接本身。
- 这封信从一位管理员自己连接的邮箱发出，有几位时用最先连接的那个。只用管理员的，是因为信会留在发件邮箱的已发送里，看得到的人在一小时内能用这个链接；管理员本来就能重置任何人的密码，别人的邮箱就等于把账号交了出去。售后共用的那个邮箱即使连在管理员名下也不用。没有这样的邮箱时，登录页不出现这个入口，仍是请管理员重置。读邮箱时不会把这封信归到客户名下：收件人是同事。信用对方账号的语言写，对方还没选语言时用要链接时页面的语言。
- 所有管理员都登录不了时，在服务器的变量里填一位管理员的邮箱和一个临时密码，下次启动时给这位管理员设上（2026-12-26 加的）。同一组值只生效一次，只对管理员账号有效，填错了不影响启动，原因写在启动日志里。步骤见部署指南第 11 节。
- 访客地址（用于登录限流和操作日志）取自前面那层代理写入的 `X-Real-IP`。自带的 Caddy 会用真实地址覆盖访客自带的值。Railway 的文档说它的入口会写这个请求头，但没有写访客自带的值会不会被覆盖，所以第一次部署后要看一眼操作日志里的地址，见 `docs/deployment-guide.md` 2.5。
- 已知的取舍：知道某人邮箱的人可以通过故意输错密码让该账号短时间内无法新登录（已登录的不受影响）。这是账号锁定机制固有的代价，Phase 4 可加设备识别或两步验证来消除。

### 15.2 界面语言

每个页面都有英文和中文两种，随时可以换，不影响别人。

- 在哪里选：登录页下方，和右上角自己名字的菜单里。选择记在账号上，换一台电脑登录还是这种语言。登录页记的是这个浏览器上次用的语言；账号还没选过语言的人，登录后沿用登录页上选的那种。都没选过就是英文。
- 哪些会变成中文：菜单、标题、按钮、表格、说明、报错、日期；系统写下的时间线、通知、提醒和操作日志；导出的 CSV；发给员工的通知邮件和每日摘要，按收件人的语言写；AI 写给同事看的内容，见第 12 节。
- 哪些保持原样：发给客户的邮件和它们的模板，客户的来信；人写的备注和提醒；姓名、地址、文件名、产品型号、订单号；导入线索用的 CSV 模板，因为系统按它的英文列名认列。管理员自己加的选项（线索来源、丢单原因、资料类型等）写的是什么就显示什么，系统自带的会翻译。
- 做法：数据库里只存英文，显示时才换成读的人的语言，所以换语言对以前的记录也有效，两种语言的人看到的是同一条记录。词表在 `packages/core/src/i18n/zh` 和 `apps/web/src/i18n/zh`，英文原文就是键。`packages/core/test/i18n-catalogue.test.ts` 会从代码里找出页面和服务里的每一句英文，少一句中文就不通过。
- 已知的限制：操作日志的文字搜索查的是存着的英文描述，用中文只能搜到姓名、文件名这类原样保存的内容。日期输入框的格式由浏览器和电脑的语言决定，系统改不了。

---

## 16. 技术栈与部署

| 层 | 选型 | 理由 |
|---|---|---|
| 语言 | TypeScript 全栈 | 前后端一种语言；Zoho、Pylon、Google Gemini、Anthropic 都有成熟的 Node 生态 |
| Web 应用 | Next.js（App Router）+ React + Tailwind，自写一套轻量组件 | 邮件线程、看板、上传等交互多，服务端渲染与 API 路由在一个项目里；内部工具不需要引入整套组件库 |
| 界面外观 | Bluven 的品牌色：标志的深蓝 `#08498d` 为主色，标志的黄色 `#fec61f` 只作点缀；字体 Inter（数字等宽）；图标 lucide。浅色和深色两套，每人在右上角的菜单里选 Light、Dark 或跟随电脑（System），默认浅色，记在本机浏览器的 Cookie 里 | 颜色都是 `apps/web/src/app/globals.css` 里的变量，深色只是换一组值，页面的写法不用分两套 |
| 邮件正文编辑 | Tiptap 3（基于 ProseMirror）做写信的编辑器；服务端用 htmlparser2 读进来，按白名单重建 HTML | 编辑器只决定能点出哪些格式，发出去的内容由服务端决定，浏览器交上来什么都一样处理 |
| 数据库 | PostgreSQL 16 + Prisma | 关系模型清晰；全文检索用 Postgres 自带能力即可 |
| 后台任务 | 独立 worker 进程：定时扫描 + 事件表轮询（`FOR UPDATE SKIP LOCKED`，带重试与退避），每类任务一把数据库咨询锁，多开 worker 也不会重复执行。包括：Pylon 事件、到点的提醒、每天早上的跟进通知、通知邮件、每日摘要、闲置规则、暂缓到期、运营提醒（补贴与尾款）、发给客户的自动邮件、资料保留、读邮箱、AI 任务、从网站取线索、读官方的认证产品名录和 Pylon 里的成本价、给以前装完的工单补登已装设备 | 量很小，数据库本身就够，没有引入 pg-boss 或 Redis |
| 文件 | 服务器本地磁盘，经存储抽象层访问 | 按要求存服务器；将来可切对象存储 |
| 认证 | 自管会话：邮箱 + 密码（scrypt 哈希），数据库会话表 + HttpOnly Cookie，登录限速；账号由管理员创建，首次登录强制改密，忘了密码凭发到登录邮箱的链接自己重置；Zoho OAuth 仅用于连接邮箱 | 内部系统、用户少、没有第三方登录需求，自管会话依赖最少、行为完全可控 |
| AI | 默认 Google Gemini（`@google/genai`，`gemini-4-hydrogen`）；可改用 Anthropic（Anthropic TypeScript SDK，`claude-opus-5-5`）；服务和型号都可配置 | 2026-12-16 定用 Gemini，见第 12 节 |
| 地址 | `https://crm.bluven.com.au` | 与网站（`www`，Netlify）同一域名下的子域名。网站后台在 Railway 上，地址待和网站一侧确认，见 `docs/deployment-guide.md` 第 4 节 |
| 部署 | Railway（2026-12-16 定）：单容器，启动时先核对必填的变量、等数据库能连上，再迁移数据库并同时运行 web 和 worker，磁盘挂载到 `/data`。同一份代码也能在自己的服务器上用 Docker Compose 跑（web、worker、postgres、Caddy 反向代理自动 HTTPS），现在不用，留作备用 | 网站后台已在 Railway；Pylon webhook 需要公网 HTTPS。步骤见 `docs/deployment-guide.md` 第 2、3 节，备用的做法见它的附录 |
| 备份 | Railway 的定时备份，数据库和磁盘各开每天、每周、每月三档；备份只留在 Railway 里，之外没有副本。备用的自己服务器的做法是每晚 pg_dump + 文件目录打包并同步到异地 | 2 年保留期的前提 |
| 测试 | Vitest（单元 / 集成）+ Playwright（端到端） | |

仓库结构（单仓）：`apps/web`、`apps/worker`、`packages/db`（Prisma schema 与客户端）、`packages/core`（领域规则与业务服务：阶段推导、去重、权限、入库、交接等）、`packages/integrations`（Pylon、网站线索、Zoho 邮件、AI）。

约定：时间一律存 UTC，界面按业务时区显示（默认 `Australia/Sydney`，可配置，全公司一个时区）；工作日的计算同样按业务时区的日期，周六周日不计，公共假期不识别；金额一律以"分"为单位存整数，币种默认 AUD。

### 16.1 清空数据，重头测试（2027-01-01）

试用阶段要能把系统清空，从头再测一遍，而不用重新部署、重新建账号和重新设置。做法和步骤见 `docs/deployment-guide.md` 3.7，规则在 `packages/core/src/services/clear-data.ts`。

- **谁能做，怎么打开。** 两个条件同时满足才有这一页：服务器的变量 `ALLOW_CLEARING_DATA` 打开，并且是管理员。变量只是允许，没有任何一处会自己清空：启动、升级和后台任务都不会。管理员要在页面上输入一个词才执行。不打开变量时，菜单里没有这一项，页面按不存在处理，服务端同样拒绝。正式启用前删掉变量。
- **清掉什么。** 人和外部服务放进来的东西：客户、房产、订单和围绕它们的一切，从线索回执、报价、定金、资料、时间线、提醒、通知，到交接、工单、订货单、调货、库存记录、成本、定价、发票和它们在 Xero 里的情况、自动邮件、客户邮件、售后单和 AI 的结果。供应商、设备、仓库和电工名单默认留着，可以勾选一起清。
- **留下什么。** 设置好的东西：账号、登录着的会话、已连接的邮箱、Xero 的连接和选好的科目、签名、线索来源、清单、丢单原因、模板、规则、公司资料、定价的标准数字和编号的计数。
- **每张表都要归到一边。** 代码里三张名单写明哪些表清、哪些可选、哪些留，测试核对数据库里的每一张表正好在一张名单里。以后新加的表忘了归类，测试不通过。清的时候也不连带清别的表：漏归类的表如果指向被清的表，清空会整个失败，不会悄悄多清。
- **要么全清，要么不动。** 在一个事务里做完。正好有人在保存时最多等 8 秒，试三次，还不行就说明什么都没有清掉，请过一分钟再点。磁盘上的文件在事务成功之后才删，删不掉的只占地方，没有记录指向它。
- **旧的东西不能自己回来。** 只清表是不够的，下面几处另有规则：
  - 邮件：清空的时刻记在设置里，读邮箱时不看比它早的信。不然重新录入同一个客户，补读会把两周内的旧信又带回来，网站聊天的旧通知信也会重新变成线索。
  - 网站线索：取到哪里的记号留着，取过的不再取。
  - Pylon：收到过的事件每条留一行，内容清空，记为不需处理。整行删掉的话，Pylon 30 天内的事件会被当成新的重新读进来；内容留着的话，以后手动关联同一个旧项目时，里面的付款会算到新订单上。手动关联旧项目时，它的设计和签字照样读得到。
  - 编号：接着往下走。订单号每个州一路数下去，发票号和售后单号到了新的一年从头数。订单号就是 Pylon 项目上的 reference number，同一位客户的旧项目上写着旧号，旧号重新用就会认错。试用完要从公司真实的号接上时，财务在 Order numbers 填各州的下一个编号（见 4.7）。
- **操作日志。** 关于订单、客户和被清掉的东西的条目一起删掉，关于账号、登录和设置的留着，再记一条谁在什么时候清空了数据、清掉了多少。这是日志唯一一处会被删的地方，删的那一刻数据库的保护在同一个事务里关上又打开。
- **外面的东西不动。** 邮箱里的信、Pylon 里的项目、Xero 里的发票和网站后台的记录都不受影响。Xero 里还有几张这里建过去的发票，清空之前页面上写着，要去 Xero 手工删：记录清掉以后，CRM 就不知道它们了。

---

## 17. 实施阶段

| 阶段 | 内容 | 交付标准 |
|---|---|---|
| Phase 1 核心骨架（**已完成**，流程部分已被 Phase 5 改写） | 用户与角色、数据模型、从 Bluven 网站取线索 + 接收接口 + CSV 导入 + 去重、分派与闲置规则、订单状态机、时间线（备注 / 电话）、待办与通知、资料与文件夹与清单校验、报价版本、定金、推送 / 退回 / 运营接收界面、操作日志、基础仪表盘、Pylon 深链接 + webhook（报价版本、网页报价签字存档、网关定金） | 不接邮件也能把一张订单从线索走到运营接收。已由端到端自动化测试验证 |
| Phase 2 邮件（**已完成**） | Zoho 每人授权、增量同步、过滤与线程归并、从 CRM 发信并可选订单资料作附件（发方案自动进入"方案已发"）、附件入库并可存为签字版 | 销售日常跟进可以完全在 CRM 里完成。已由自动化测试对着替身 Zoho 服务验证，未连过真实 Zoho 账号 |
| Phase 3 AI（**已完成**） | 订单总结、信息抽取、附件识别、账单读取、回信草稿、交接简报 | 运营拿到的每张订单都有 AI 简报。已由自动化测试对着替身模型服务验证，未用真实密钥调用过 |
| Phase 4 完善（**已完成其中五项**） | 已完成：资料到期提醒与清理、报表细化、通知按类型筛选、每日摘要邮件、邮件模板。未做：Pylon API 创建项目、HEIC 转换、手机端 | |
| Phase 5 流程改版（**已完成**） | 按 2026-11 与负责人确认的流程改写：开始跟进与线索来源、跟进 / 设计 / 方案已发三个阶段、合同改为可选、定金不经财务确认、推送清单、运营接收即确认定金、运营工单六项、运营补传资料与备注、三封自动客户邮件、安装完成后的补贴与尾款提醒、尾款确认与关闭工单、财务的 Payments 页、按线索来源的报表 | 一张订单从线索走到工单关闭。已由端到端自动化测试验证；自动客户邮件对着替身 Zoho 服务验证，未连过真实 Zoho 账号 |
| Phase 7 订货、到货、库存和成本（**已完成**） | 供应商名单和目录、覆盖报价单全部内容的工单清单和从报价单读出清单、订货单、到货分仓库和现场、货到才排期、付款提醒、分仓库的库存和盘点、为工单出库、每单成本，见 11.8 | 运营在系统里录订货单、标到货、管库存，工单按货源状态放行排期，运营和主管看到每单成本。已由端到端自动化测试验证 |
| Phase 8 客户页和售后（**已完成**） | 客户页、售后角色、售后单、售后邮箱自动开单、对客户和订单、转交、从售后邮箱回信，见 11.9 | 客户写信到售后邮箱之后，售后能在 CRM 里看到、认出是谁、查到以前的订单、回信或转交并关单。已由端到端自动化测试验证，没有连过真实的 support 邮箱 |
| Phase 6 上线（进度见 `docs/project-status.md`） | 部署到 `crm.bluven.com.au` 并开启备份、接通真实服务（网站线索、通知邮件、Pylon 及其 webhook 与网关付款、Zoho Mail 和四封客户邮件、AI）、代码再审查、各角色验收、导入线索与培训 | 员工用真实订单走完全流程。步骤和分工见 `docs/project-status.md` |

---


## 18. 已定事项与未决问题

已定：

- **流程**：以 2026-11 与负责人开会确认的流程为准，即本文第 4、6、10、11 节。
- **线索来源**：原来定的是销售开始跟进时必选，不由系统判断。2027-01-02 改为：网站来的自动填，手动录入和表格导入的照旧由销售选，哪条渠道填哪个来源公司可以自己改（见 5.1）。允许选"其他"。
- **订单编号**（2027-01-02）：州在前，后面四位数字，每个州各自往下数；财务可以改。公司现在已经编到哪里，以后由财务统一调整（见 4.7）。
- **分派和自己领**：2026-12-25 定为主管分派照旧，销售也可以自己领没有人负责的线索，点 Open job 就归自己。领之前不显示联系方式是默认做法，见第 6 节。
- **聊天里只留了邮箱的咨询**：2026-12-25 定为也进 CRM，网站不改，由 CRM 从网站的通知信里建线索，见 5.2 之三。
- **定金**：客户多数直接银行转账，销售上传截图；Pylon 支付网关支持但不一定用，用了则自动生成定金记录。两条路并存。到账由运营在接受订单时人工核对并标记，不经财务审批，系统不自己核实（2026-12-14 再次确认）。
- **STC 平台**：Formbay、GreenDeal、Bridge Select，另留"其他"。
- **发票**：2026-12-23 定由财务在 CRM 里开，尾款到账后自动发给客户，以后接 Xero 生成；2027-01-02 做好了接 Xero，等连接（第 10 节）。取代 11 月会上"定金到账后在 Xero 开、不发给客户"的说法。
- **定价**：2026-12-23 定了把业务方的定价计算器整个搬进 CRM，每一单都能这样看；加装电池和新安装的销售提成不一样。具体规则还要和业务方逐条对，列在 `docs/pricing-rules.md` 第 5 节。
- **客户页和售后**：2026-12-23 定了做一个列出所有客户的页面和一个售后账号；客户现在写信到 support 邮箱，以后热线分销售、运营、售后三条线，见 11.9。2026-12-25 定了售后平时看不到还在跟销售谈的客户，按完整的电话、邮箱或订单号才找得到。
- **客户不分级**。
- **时区**：全公司按悉尼时间。以后可以按客户或销售所在地分别计算，本期没做。
- **Zoho**：账号在澳洲数据中心，域名 `zoho.com.au`。
- **Bluven 线索**：CRM 每分钟从网站后台已有的 `GET /api/crm/leads` 取新线索，网站不用改；需要秒级到达时可改为网站主动推送。两种方式见 `docs/bluven-lead-forwarding-spec.md`。2026-12-21 定了接通之前网站上已有的线索不带进来。
- **地址**：`https://crm.bluven.com.au`。
- **部署**：2026-12-16 定用 Railway，步骤见 `docs/deployment-guide.md` 第 2、3 节。Railway 没有澳大利亚的机房，数据库和资料存在所选的地区（建议新加坡），隐私政策需有相应条款。用哪个计划、放在哪个地区还没定，见 `docs/project-status.md` 第 6 节。
- **AI 服务**：2026-12-16 定用 Google Gemini（Gemini API，密钥在 Google AI Studio 建，所在的 Google Cloud 项目要关联结算账号）。Anthropic 的连接保留，改配置可换回，见第 12 节和 `docs/deployment-guide.md` 第 8 节。
- **公司热线**：2026-12-18 定了接进 CRM。热线分销售、运营、售后三条线，按键分线。通话不录音；通话内容由销售写一段总结，或者由 AI 写，记在时间线上。每人每月呼出大约 200 分钟。电话服务商还没选定，没有开发；选定后再把数据、对接和页面的设计写进本文。售后单已经分好三条线、留了"电话"这一种来源，来电接进来就能用，见 11.9。调研和定下的事见 `docs/hotline-research.md`。

本期按下面的做法实现，需要时可以改。其中 1、3 和负责人的笔记不一致，2 由运营一侧决定，都在等确认，见 `docs/project-status.md` 第 6 节：

1. **客户明确拒绝的订单关闭但不删除。** 按丢单处理，订单和资料留档，资料到保留期后再清理。负责人的笔记写的是关闭并删除文件夹和订单。
2. **"通知客户安装日期和到货"由运营点按钮发出**，不是填完日期自动发，避免日期还没最后确定就发给客户。负责人的笔记写的是由运营一侧决定。
3. **方案发出后单独显示为"方案已发"阶段。** 含义仍是继续跟进，只是让主管看得出方案已经在客户手里。负责人的笔记写的是状态仍为跟进。
4. **闲置天数默认 5 / 8 / 10**（提醒销售 / 提醒主管 / 回池），可在 Rules 里改。
5. **发票先以草稿进 Xero**，由会计批准；管理员可以改成直接以已批准过去。发票由 CRM 自己开、自己发，Xero 里是同样的一张（第 10 节）。科目和税率由会计定，见 `docs/xero-invoices.md` 第 4 节。用 Xero 核实到账，2026-12-14 定为不做，到账由人核对后标记。

未决：

1. **在 Railway 上实际部署**：2026-12-16 定用 Railway（见上面的已定事项）。步骤按 Railway 的文档写成，2026-12-17 又对照官方文档核对过一遍，尚未在该平台上实际部署过，见 `docs/deployment-guide.md` 第 2、3 节。
2. **实连验证**：Pylon 的读取、关联项目、报价版本和签字文件存档已用真实账号只读验证过；Webhook 投递和支付网关付款还没有在真实账号上见过。Zoho 邮件 2026-12-22 在真实账号上收发过，欢迎信 12-23 送达；其余自动发给客户的邮件还没有在真实账号上发过。AI 的密钥已填，六样功能还没有逐个试过。Xero 只在仿照它写的服务上试过，没有连过真实的账。上线后各自先用一个人、一两张订单试。
3. **默认配置项**：线索来源（七项）、丢单原因（十项）、必填清单（电费账单、安装位置照片、电表箱照片）、定金建议比例（10%）、四封客户邮件的英文模板、补贴提醒 2 个工作日、尾款 5 个工作日，都已给出初始值，可在后台修改。四封邮件的措辞请负责人过目。
4. **网站接口带全询价信息**：网站的 `GET /api/crm/leads` 目前不输出月电费、购买时间、备注等。2026-12-21 定了要带全，网站一侧当天改好、合并并部署，见对接说明 A.4。这一条已解决。
5. **安装完成后申请补贴所需的安装方证件**：会上提到，暂不处理。
6. **12 月 1 日会议提出的流程改动都已做完，还有几条默认做法等确认。**
   - 不改变现有规则的八项已经做了：推送时必答有没有补贴、补贴分有和没有两种并记金额方式到账、电工名单、安装日期和客户确认的标记、接受后提醒申请并网、合规证书单独归档并通知销售、欢迎信按州、运营连接邮箱并在订单上和客户往来邮件。
   - 要改现有规则的四项在 2026-12-14 定下并已做完：定金仍由运营核对后手动标记，系统不自己核实；接收只留接受和拒绝；合规证书归档之后才要尾款；推送之后销售看不到运营一侧的进度。见第 10 节、11.2、11.3、11.7。
   - 会上和定下时都没说到的细节按默认做法处理，逐条列在 `docs/meeting-2026-12-01.md` 的 3.13，负责人看过可以改。
   - **订货、到货、库存和成本：2026-12-14 定了要做进这套系统，2026-12-15 到 12-16 做完，见 11.8。** 业务方当天答复了第一步的六条默认做法和库存、成本的几个问题；余下按默认做的几条列在 11.8 和 `docs/meeting-2026-12-01.md` 3.15，等业务方确认。给销售显示报价下限或预计利润要单独定，见 `docs/pricing-rules.md` 第 5 节。
7. **公司热线用哪家电话服务商**：进决选的是 Aircall 和 RingCentral，在等两家的书面答复。要问的事和试用时要验证的事见 `docs/hotline-research.md` 第 7 节。

已知限制（不影响使用，记录在案）：

- 售后邮箱只能是一个可以单独登录的 Zoho 邮箱、它的别名，或者售后人员所在的群组。Zoho 里没有自己登录名的共享邮箱、别人授权代看的邮箱接不进来，因为授权跟着登录的账号走。群组只在替身上试过，没有对着真实的 Zoho 试过；用群组时，回信从那个人邮箱的主地址发出。
- 网站的来信靠主题和表格的格式来认（见 `docs/bluven-lead-forwarding-spec.md` C 部分）。网站改了主题的开头，就会当成公司内部的信，不开单；只改了表格，信照样开单，正文按原样显示。

- 时区全公司一个。没有按客户所在州或销售所在地分别计算和显示时间；西澳的客户和同事看到的也是悉尼时间。
- 工作日只跳过周六周日，不识别公共假期。遇到假期，补贴和尾款的提醒会早一两天。
- 客户在自己的进度页上能看进度、答应日子、同意变更、写给我们（11.11），不能在上面接受方案、签字和付款。
- `dryRun` 逐条对照库里已有的数据，不考虑同一批里前面的线索，所以同批内互相重复的两条都会预报为新建。
- 地址比对认不出所有写法，例如 `12A` 与 `12 A`、带括号的补充说明。认不出时会多建一处房产。目前没有合并功能，订单页只能把订单改挂到一处新录入的地址。
- 资料保留只管订单资料。邮件正文和从未归档的邮件附件不会到期清理。
- AI 的提示词没有用真实订单评估过，写出来的内容质量要在使用中看，必要时调整。
- 手机上传的 HEIC 照片不生成缩略图，AI 也读不了，需要先转成 JPEG。
- 页面没有设置内容安全策略（CSP）头；上传的文件各自带有严格的响应头。
- 应用用数据库属主账号连接。审计日志的只增不改由触发器保证，属主理论上可以关掉触发器。
- 系统不跟哪一件去了哪张工单：库存的运费每件按平均数算，安装完成的工单按清单要的件数算货。所以有几种情况，所有工单算进去的加起来和实际付的不一样：期初库存和盘点多出来的货没有运费，却按平均数算；盘点少了的货，付过的运费不算进哪张工单；工单关闭那天之后又到了每件运费不一样的库存货；安装完成时回到可用的备件，运费在自己的工单里算过，拿它们的工单又算一次；安装完成时还没到的货，安装完成的工单和以后拿它们的工单各算一次货价。要完全对上得按时间先后算（移动平均），改动较大（见 11.8）。

---

## 变更记录

- v0.9.67（2027-01-02）：库存重新做，第一批。业务方说“库存管理系统还是太糙了，整体的逻辑，还需要再次调整一下”，先调研了市面上的做法，定下分四批改。这一批：每件货的进出都记一条流水，架子上的数由流水加出来，撤回是多一条相反的而不是删掉；库存页按型号排，每个型号有自己的页，写着给谁留着、路上有什么、每一条进出和结存；给库存订的、调的货还在路上就先留给等货的工单，到了自动归它们；一样货可以从几个仓库一起拿；工单之间可以转货，对方也在等货的可以对换；工单的货那一页最上面一句话说清楚货哪天齐、下一步做什么。11.8 的库存部分改写，第 4 节的表、4.5、9.6 跟着改。数据库加一张表 `JobStock`、给 `StockMovement` 加几栏（迁移 `20270102120000_stock_ledger`，只加不改，并从已有的记录补出流水和留货，每个架子上的数不变）。
- v0.9.66（2027-01-02）：发票同时建到公司的 Xero。业务方 2026-12-23 定了以后做，今天说 Xero 已经登录进去，问怎么接。管理员连接 Xero、选科目和税率，之后 CRM 里开的发票一两分钟后在 Xero 里有同样的一张，作废的跟着去掉；财务在发票卡片上看得到它在 Xero 里的状态，能拿掉、再建、再试；停下来的写明原因并进工作台。第 10 节新增“发票同时建到 Xero”，第 4 节的表、14.1、第 15 节和 16.1 跟着改。数据库只加两张表（迁移 `20270102119000_xero_invoices`）；服务器上没有两个新变量时，一切照旧。
- v0.9.65（2027-01-02）：业务方提的两件事。**线索来源自动填**：网站来的填 Bluven website，合作方在网站上录入的填 Partner，手动录入和表格导入的照旧由销售选；哪条渠道填哪个来源，主管在 Lead sources 页自己改（5.1，第 2、4.1、6、14.2 节的说法跟着改）。**订单编号**：改成州加四位数字，每个州各自往下数；财务多一页 Order numbers，定每个州的下一个编号、改一张订单的编号、把旧编号统一换掉；换下来的编号继续认得；Pylon 里同编号而客户不同的项目不再关联（新增 4.7，9.3 和第 10 节跟着改）。数据库只加一列和一张表（迁移 `20270102118000_order_numbers_by_state`），原有订单的编号不动，等财务按按钮。
- v0.9.64（2027-01-02）：两批一起上线。**九项**（业务方 2027-01-01 全部同意做，原来列在 `docs/comparable-systems-research.md`）：上门预约记录、从售后单派上门、变更单、对外手续、已装设备登记、给电工的免登录工单页、给客户的进度页和交付资料包、实际调试日期和补贴期提醒、订货单行的单价，新增 11.11，4.4、11.2、11.4、11.7 到 11.10 和 14.2 跟着改。订货单行原来只记型号和数量（2026-12-15 的答复），业务方改了。**型号库**：澳洲认证过的型号全部进目录，库存为 0，目录、库存和盘点的页面按几千个型号重新排，新增 9.6。新增表 `Visit`、`VisitMove`、`Formality`、`InstalledDevice`、`EquipmentFile`、`Variation`、`ShareLink`；`Equipment`、`OpsJob`、`PurchaseOrderLine`、`Document`、`Warehouse`、`ServiceRequest` 各加几栏；售后单来源加 `PAGE`（迁移 `20270102110000` 到 `20270102117000`，共八个，都只加不改）。
- v0.9.63（2027-01-01）：业务方把一张订单从头到尾测了一遍，提了十四条，这一版逐条改。**客户同意之后**：签字版存进来、某一版标为接受，和点“同意了”一样算，订单变成新状态“已同意，等待付款”，定金登记之后是“定金已付，待推送运营”，页头的卡片跟着换（4.4、4.6）。**工单状态**：“安排中”分成未订货、等待送达仓库、等待送达客户家、等待安装未预约电工、等待安装已预约电工、正在安装，运营列表、工作台、看板和工单页头同一份（4.4、11.2、14.1）。**货**：在仓库不再说成“货已到”，送到客户家单独一行，有安排、哪天送、已送达三步；清单自己对目录，有库存自己留，后台每五分钟补一遍；不够的那几件可以从别的仓库调（新增 `StockTransfer`）或者只订差的；仓库可以勾几个州；订货单写明送到哪里；货和成本分成两页（11.8）。**Pylon**：设计里的设备带进报价和设备目录，安装地址从 Pylon 和账单找出来、点一下确认（9.5）。**邮件**：写邮件默认接着上次的往来，每个人可以有自己的模板（7.1）。**时间线**：按阶段收起，一件事一行，点开看细节（7.3）。**AI 总结**：推送之后马上更新，平时自己保持最新（第 12 节）。**用词**：“完工”改成“安装已完成”，销售的“开工”改成“开始跟进”。新增 `Equipment.pylonSku`、`brand`、`model`，`Quote.equipment`、`acceptedAt`，`Order.siteAddress`，`Warehouse.states`，`PurchaseOrder.shipTo`、`shipToWarehouseId`，`OpsJob` 的送达三项，`EmailTemplate.ownerId`（迁移 `20270102090000`、`20270102093000`、`20270102100000`，都只加不改）。
- v0.9.62（2027-01-01）：跟进客户。业务方指出两处：发了方案、客户没回复的订单也在跟进，可是阶段“跟进中”指的是发方案之前那一步；“待办”页常年是空的，看不懂是什么。新增 4.6：“跟进中”改成了解需求、设计方案、方案已发三步的总称，第二个阶段改叫“了解需求”（Qualifying，英文键不变）；跟进过几次、下次哪天、该谁动由系统从时间线上的事实算，方案发出 2 个工作日后第一次，之后每 3 个工作日一次，3 次没有结果由销售决定继续、暂缓还是丢单，天数和次数可以在设置里改；联系过客户后点一下结果，点错了可以撤回；客户来信来电，等待马上结束；客户要改方案，订单回到设计方案，写明第几版和要改什么。“待办”页去掉，该办什么只在工作台看，自己约的改叫“提醒”。订单列表的“下一项待办”改成“下一步”。4.1、4.2、4.4、4.5、第 6、7、13 节、14.1、14.3 跟着改，第 1、2 节里 12 月 30 日之前关于销售看不到运营进度的旧说法改掉。`ActivityType` 加 `FOLLOW_UP`，`Quote` 加 `changesWantedAt`（迁移 `20270101120000_follow_ups`，只增不改）；原有的订单不用动，一升级就按各自的时间线算出下次的日子。
- v0.9.61（2027-01-01）：客户贴在回信正文里的照片也收进来。业务方测试时，客户的回信只贴了一张电费账单的照片，CRM 里既没有图片也没有附件。原因是 Zoho 列附件时不提正文里的图片，要另外问。7.1 附件一条下面新增“贴在正文里的图片”：怎么取，照片、图标、签名商标和引用的旧图怎么分，取不到时怎么办，升级前收到的信怎么补。邮件页上图片直接显示小图，引用的旧信收起来，按原始格式查看时图片在原位。`EmailAttachment` 新增 `contentId`，`EmailMessage` 新增 `picturesDueAt` 和 `picturesTries`（迁移 `20270101100000_pictures_in_letters`，只加三列和一个索引，并把最近 30 天正文带图片的来信标成待取）。
- v0.9.60（2027-01-01）：清空数据，重头测试。业务方要把试用期的数据清掉再从头测一遍，而正式的数据库只有系统自己够得到。新增 16.1：管理员一页，变量 `ALLOW_CLEARING_DATA` 打开才有，输入一个词后清掉客户、订单和围绕它们的全部记录和文件，账号、邮箱、设置和模板留着。清空之前的邮件、网站线索和 Pylon 事件不再进来，编号接着往下走。第 2、7.1、9.4、15 节各补一句。没有改数据库结构。
- v0.9.59（2027-01-01）：交付和回款的报表。对照成熟系统里讲交付和钱的那张报表：原来只有销售的报表，每一段要多久、外面还欠多少没有一个地方看。14.2 新增“交付和回款”：给主管和财务的一页三块，每一段用了多少天（七段的订单数、中位数和最长天数，按所选区间里结束的算）、客户还没付的尾款（合计、四档账龄和每一张）、还没到账的补贴（已关闭的工单也算，带最晚到账日）。财务菜单多一项。只读订单上已有的时刻和金额，没有改数据库；待收尾款的读取放宽到主管。
- v0.9.58（2027-01-01）：订单页页头的相关记录。对照成熟系统里记录页顶上带数字的关联入口：四个订单页的页头多一行小的入口，列出带这张工单的货的订货单（只给运营）、客户就这张订单找售后的售后单、这位客户的其他订单，以及同一张订单在别的团队那里的页面（销售页、工单页、发票和成本），带数量和一句现状，只列确实有的和这个人打得开的，什么都没有时不出现（11.2）。没有改数据结构。另外把“还没有到货日”的几处说法写明是供应商还没给：工单上写着预计哪天到现场时，原来的说法读起来像两句话互相矛盾。规则没有变，供应商的到货日只记在订货单上，送到现场的日子记在工单上。
- v0.9.57（2027-01-01）：每一种等待都有期限。对照成熟的工单软件，“在等”不能是没有尽头的：推送后等运营接收、订货后等到货日、日期邮件后等客户答复、并网和补贴申请后等结果，原来都可以无限期停着而看上去一切正常。4.4 新增一条和一张表：六个期限（默认 2、3、3、10、20、3 个工作日），过了期限状态标红、下一步回到运营，工单上那一行由蓝灯变红灯并换成去问的那件事，主管总览列入需要过问；并网和补贴与状态并行，只改那一行的灯和总览。有预计到货日的货，过了那天原来只标红，现在运营也有一件先办的事，并按最早该到的那一批判断。天数由管理员在 Operations and customer e-mails 页的 How long a wait may last 一栏改（11.2、11.5、11.7、14.1 跟着改）。`OpsJob` 新增 `caAppliedAt`（迁移 `20270101090000_approval_applied_at`，只加一列）。红色的状态标签带上原因。另外修了一处画法：表单里指定了宽度的输入框原来仍然占满整行，数字旁边的单位被挤成两行，现在按指定的宽度画。
- v0.9.56（2027-01-01）：按调研结论重做界面的第四批，各张列表统一开头。14.3 新增“别的列表也这样开头”：所有关于订单的列表第一格都是客户姓名（链接）在上、订单号在下，表头统一叫 Order；运营的五栏、财务 Payments 的六张表、Costs、Invoices、Pricing、订货页待订的货、资料保留期清单都改了。只用来打开的 Open 按钮去掉，行尾只留真要办的事，To accept 的 Review 保留。订货单以订货单号开头，已开的发票以发票号开头。退款清单原来点不进去，现在进被退的那笔定金。地址在运营和定金的列表里单独一列，状态标签在 Costs、Invoices、Pricing 里单独一列。第 10 节 Deposits 的说法跟着改。规则、权限和数据库没有动。
- v0.9.55（2027-01-01）：按调研结论重做界面的第三批，以及状态的颜色。（1）4.4 新增“状态的颜色”：状态标签原来按轮到谁上色，一张清单里几乎都是蓝的；现在按订单往哪个节点走上色（方案紫、定金紫红、交接蓝、货青、安装黄绿、尾款金），填法表示轮到谁（浅色底是公司里的人要办，描边是在等），红色只留给过了日子和被运营退回的，已完成绿色带勾，暂缓、丢单、取消是灰的，新线索整块紫色。工作台的数字、看板的列头、订单列表的阶段筛选和订单页节点线上正在办的那一步用同一套颜色。深色主题另配明度。状态本身的规则没有动。（2）11.2：谁读工单都是“一行一项”那张卡片，主管的 Operations 分页、售后看的订单页和销售的 Progress 页原来三种写法合成一种，销售看到其中七行和运营页上同样的灯；不在运营手里的工单按办到哪亮灯。（3）11.2：财务和售后看的订单页、售后单、客户、订货单、定金页换成统一的页头，订货单的删除收进 More。数据库没有动。
- v0.9.54（2027-01-01）：按调研结论重做界面的第二批，工作台。14.1 新增“数字和两张清单”：最上面原来按状态列的一排小标签，换成一个框里的一排数字，销售、运营和总览按节点数（和看板、订单页同一组节点，空的也留在原位），财务按事情的种类数（退款、尾款、发票、成本）；点一格只看这一格，再往下可以点状态。两张清单由左右并排改成上下排，行改成三列对齐（要办的事，客户，状态和销售），在等的行把状态放在最前面。财务点一格之后有自己的两张清单：只是算在这一格里的工单在“在等”里。规则和每一行说的话没有变，数据库没有变。
- v0.9.53（2027-01-01）：按调研结论重做界面的第一批，运营的工单页和销售订单页的页头。对照成熟的工程管理、现场服务和光伏安装管理系统，记录页统一成一种写法：页头只放推动订单往前走的那一步，少用的和往回退的收进 More；完工前后并行的各项一行一项，各带一盏灯。11.2：新增“页头”和“工单各项，一行一项”两段，原来的“现在要办”一栏、六项合填的表单和“安装之后”一栏合成一张卡片，八行，每行在自己的窗口里保存、只写自己的字段；行的顺序和要办的事的顺序一致，第一行有事要办的就是工作台列的第一件事。4.4：销售订单页的页头写地址、销售和线索来源，改派、线索来源、暂缓、丢单、取消收进 More。4.5 的表：撤回接受和撤回完工的位置改为页头的 More。节点线画成等距的七个圆点，过了的打勾，正在办的带圈。规则没有变：什么时候要办什么、谁能做什么，和上一版相同。
- v0.9.52（2027-01-01）：核对出来的四处补上。（1）尾款先到、感谢信还没发出时，信拦下不发，撤销到账时重新排队（第 10 节）。（2）工单关闭不再等于没事了：没归档的合规证书、没到账的补贴、没记的并网批准、平台派单和电工，在关闭的工单上照旧列在“现在要办”，这样的工单留在运营的工作台上，办完才离开；运营在关闭的工单上仍然可以归档文件、补记这三项、记补贴，安装日期和送货方式不能再改（第 8 节的运营补传、11.2、14.1）。原来尾款一到账，运营就传不了证书，和“证书不卡尾款”接不上。（3）点错了 Done 的待办可以重新打开（4.5 的表、第 13 节）。（4）页面和报错里两处还按“证书归档后才要尾款”写的句子改掉，对应的旧词条删去。
- v0.9.51（2027-01-01）：新增 11.10，安装排期的日历。对照成熟的工程管理和光伏安装管理系统后补上：运营菜单里多一页 Schedule，已约的安装按周排开，四周一屏，卡片的颜色表示已安装、客户已确认、还没确认、到日子待标记完工、被卡住；旁边是货到齐可以约的工单和还在等货的工单。运营可以在日历上约日期和改期，规则与工单页同一套、同一段代码，只改日期和电工两项；主管只读，销售、财务和售后没有这一页。同一位电工一天超过两项安装时提示（监管机构的每日申报上限，光伏和电池各算一项），不拦。
- v0.9.50（2026-12-31）：两处小的。第 11 节：让助手把报价单再读一次（Read it again）之前先问一句确认，因为这次读到的会替换上次的，读得不一样时清单要重新核对；第一次读不问。页面：从表格的一行里点开的小窗口自己换行，原来它跟着那一行不换行，句子比窗口长时被切掉，输入框也被挤出去；订货单上改数量的窗口、工单清单一行的窗口、货发去现场和报损的窗口、改一笔成本的窗口、改邮件模板的窗口都在此列，浏览器测试里加了一项检查窗口里没有东西超出边界。
- v0.9.49（2026-12-31）：审计查出的订货这一层的三处。11.8：订货单上没到货的行可以改数量（Change），不用再删掉重加，工单马上按新的数算，改少了缺出来的由系统从可用库存里留；换型号或改成给别的工单、给库存仍是删掉重加。标到货时，不止一行没到就不预先勾任何一行，表头加一个全选的勾选框，只剩一行时那一行照旧预先勾着；原来每一行都预先勾着，只到了一部分时容易把没到的也标成到了。第 11 节菜单说明：Purchasing 旁边的数字不再把清单还没核对的工单算在内，那些工单还订不了货。11.3：接受之后退回销售的订单上有没作废的发票时，通知财务，原来财务不知道。11.8 另补一条校验：改订货单的下单日期时，不能改到已经记下的到货日或付款日之后。
- v0.9.48（2026-12-31）：审计查出的几处和钱有关的错处。第 10 节：确认过的定金可以由运营或财务更正（Correct the deposit），销售登记的数留在旁边，待收尾款、向客户要的金额和发票跟着变，更正过的定金在撤回接受时不再退回待确认；财务手动发发票失败时页面当场写明原因，操作日志不再写成已排队；尾款到账时拦下的发票，财务开好之后提示改成请发给客户；财务的定金列表标出已取消的订单和退款状态，退款可以在“待退”和“无需退”之间改。4.2：取消订单时还留着有效发票、或者有定金记录而没有标待退的，通知财务。9.3：通过 Pylon 来的不是定金的付款，或者已有定金时再来的付款，通知财务、运营和负责销售，等尾款的工单直接提示去确认到账。11.8：安装成本填 0 算填过。数据库只加了两列（定金的更正时间和更正人）。
- v0.9.47（2026-12-31）：照 Twenty 重排页面的最后一块，订单列表和左侧菜单。新增 14.3：订单列表的"在谁手里"从下拉框改成一排标签，筛选排成一行、一选就生效，Clear filters 连框里显示的旧值一起清掉（原来不清）；表格的列按主次重排，一行两行字，各列按比例分宽度，不再比页面宽；状态一格改成状态和"下一步在谁"同一行，运营和财务的列表跟着变。左侧菜单的五组可以收起，收起后标题上写组内数字的合计，Administration 一开始是收起的，选择记在浏览器里。14.2 末尾关于订单列表筛选的一句改成指向 14.3。规则没有变化。
- v0.9.46（2026-12-31）：照 Twenty 重排页面的第二块，销售的订单页分出主次。4.4 新增两条：页面最上面一张卡片同时写订单到了哪一步和接下来该办什么，开工的表单、各阶段的下一步按钮和“尾款由你向客户收”都并进这张卡片的下半部分，原来单独的 Next 一栏取消，页头右上角不常用的操作改成小按钮；Overview 页的客户、房产、询价只列填了的字段，没填的在一行里列出名字，还没写的 AI 总结只占一行。跟进中和设计方案两个阶段的提示改成写该做什么。没有改数据库。
- v0.9.45（2026-12-31）：照 Twenty 重排页面的第一块，工作台加看板。14.1 新增“看板”一段：销售、运营两侧和主管的总览可以在清单和看板之间切换，选择记在浏览器里；看板的列是节点线上的节点，列里按状态分小组，卡片上是第一件要办的事或在等什么，点进去到办事的地方；看板不能拖，因为订单走到哪一步是按事实算的；财务和售后两侧只有清单。规则 `boardOf` 是纯函数，和清单用同一批行。没有改数据库。
- v0.9.44（2026-12-31）：状态统一到每个角色的页面。原来只有销售一侧和工作台用状态，运营、财务、售后的页面还显示阶段，同一张订单各人看到的说法不一样。4.4：运营的工单页、财务的订单页、售后的订单页，页头都换成同一个状态和同一条节点线；运营列表的 Being arranged 用一列状态取代货和安装两列，Installed, balance due 和财务的 Balances due 用状态取代原来各自的尾款说法；Costs、Invoices、Pricing、客户列表、客户页、售后单的客户卡片、销售订单页上客户的其他订单、定金页也显示状态。客户名下打不开的订单仍只显示阶段。第 10 节的 Balances due、11.2 的列表、11.8 的货源状态跟着改。没有改数据库。
- v0.9.43（2026-12-31）：工作台补齐财务和售后两侧。14.1：财务一侧按订单列钱上还有事的，规则写成了表，每行点进去到办这件事的地方，Payments 页上的行可以直接定位；售后一侧列售后单；转给运营或销售的售后单出现在他们各自的现在要办里，没人能接的出现在主管的需要过问里。每个有角色的人登录后都到工作台。4.4 更新了状态用在哪些页面。没有改数据库。
- v0.9.42（2026-12-31）：工作台。业务方认为系统臃杂、看不出主次、每个角色不知道下一步该干什么。新增 14.1：登录后第一页是工作台，上面是各状态的数量，左边现在要办，右边在等；销售、运营、主管各一侧，一个人有几种工作的在上方切换。销售一侧的规则写成了表，核心是每张在自己手里的订单都要有下一步；运营一侧照搬工单页的“现在要办”；主管一侧列需要过问的订单。原来的 Dashboard 改名 Reports（14.2）。11.2：安装日过了还没标完工的，从第二天起标为先办。4.4 更新了状态用在哪些页面。没有改数据库。财务和售后两侧待做。
- v0.9.41（2026-12-31）：退回的第二批，和已关闭工单的货。4.5 的表加五行：清单核对（Not checked after all）、货已送去现场和损坏丢失（Not sent to the site after all、Not lost after all）、报价标为已发（Not sent after all）、客户接受某一版（Customer has not accepted）；加三条：盘点不改写而是提示重新盘点，一键按钮被拒绝时说出是哪一条，哪些没有反向一步。3.2 的 OpsJob 加 listCheckBefore。11.8：核对可以改回；已完工或已取消的工单不再显示货源状态和待订件数，Goods 一项算已办妥；出库记录可以撤回；完工退回的那条局限改成提示重新盘点。
- v0.9.40（2026-12-31）：每一步都能退回。业务方指出很多按钮一点就改不回来，而有时只是点错了。新增 4.5：推送可以由销售撤回，拒绝、退回、接受、完工可以由运营撤回，取消可以由能取消它的人撤回，定金已退可以由财务改回，丢单由负责销售自己恢复（原来只有主管）。跟着接受和完工自动发的邮件都等 10 分钟再发，这期间退回就不发（欢迎信原来是马上发）；被退回带走的邮件不能再手动发。3.2 的 Order 加 undo；4.2、第 10 节的 Refunds to pay、11.2 的按钮、11.3、11.4 跟着改；11.8 加一条：完工或取消被退回时货怎样回到工单名下。数据库只加一栏（Order.undo）。
- v0.9.33（2026-12-26）：客户来消息时让人看得见。新的 13.1：页头的铃铛、右下角的弹出、浏览器标签上的未读数、列表和订单上的标记、打开就算看过、桌面提醒。7.1 补三条给谁的规则：订单没有销售时通知主管，写给运营的信在任何阶段都通知运营，写给运营而要认领的信通知主管。没有改数据库。
- v0.9.39（2026-12-30）：尾款和状态。第 1 节流程第 6 步、第 2 节销售的范围；3.2 OpsJob 加 balanceAskedCents、balancePaidSaidAt；新增 4.4“状态与节点”；第 9 节：连上 Pylon 后不再手工添加报价版本；第 10 节“尾款”重写：完工时在感谢信里向客户要尾款，合规证书不再卡尾款，到期没付自动转给销售，销售说客户已付由运营或财务核对，实收金额必填，到账可以更正和撤销，发票出错不连累到账；11.2 的列表、待办和按钮跟着改；11.4 感谢信改为 Thank you and balance；11.5、11.6 的提醒和通知；11.7 改为“推送之后销售看得到什么”：销售只读地看工单进度。订货单加预计到货日（expectedOn）。设备目录加额定功率和电池容量（watts、usableWh、nominalWh），定价页选了设备自动带出容量和进价，见 `docs/pricing-rules.md`。
- v0.9.38（2026-12-30）：确认安装日期和日期邮件合成一步，见 11.2。业务方发现重复：自己发邮件问过客户、点了已确认之后，系统又催着发一封日期邮件。现在日期邮件是问客户的一种方式，和“已确认”并排；发出后等客户答复；客户同意之后不再催，只有发过的邮件里到货安排变了才提醒。数据库没有改动。
- v0.9.37（2026-12-30）：从库存出货的入口摆到行上，规则没有变化。11.8 的“库存”加一条。业务方在工单的货和成本分页上找不到怎么选仓库里已有的货：这个功能原来只在每一行的 Change 窗口里，行上既不写仓库有多少，也没有按钮。现在行下面写着各仓库的可用数，有货的仓库各有一个按钮，点一下就出；没货的也写明。Purchasing 的 To order 一栏同样写出可用数。数据库没有改动。
- v0.9.36（2026-12-26）：写信带签名，流程没有变化。第 7 节加“签名”一条，3.2 的 User 加 emailSignature。每个人在 Mailbox 页写自己的签名，也可以把 Zoho Mail 里存的取过来（不带图片）；新写的信和回信打开就带着，模板和 AI 草稿放在签名上面，不再重复落款。顺带改了一处：发完信再打开写信窗口，模板下拉回到未选。数据库只在 User 上加了一列，原有数据没有改动。
- v0.9.35（2026-12-26）：密码忘了怎么办，补上两条路，流程没有变化。登录页加了“忘记密码”：填登录邮箱，收到一封带链接的信，60 分钟内点开设新密码，链接只能用一次；信从一位管理员自己连接的邮箱发出，没有这样的邮箱时仍是请管理员重置。所有管理员都登录不了时，可以在服务器的变量里填管理员邮箱和临时密码，重新部署后用它登录。规则写在 15.1。数据库加了一张表，放链接的哈希和有效期，原有的数据没有改动。
- v0.9.34（2026-12-26）：两处界面上的修正，不改流程，不改数据库。等服务器的时候页面不再停住：原来表单和按钮把等待放在 React 的过渡里，而换页、换分页也是过渡，要排到它结束之后，AI 写总结的半分钟里整页点不动；现在等待用普通状态记，耗时长的事另有名字，回到原处按钮仍显示在办。弹出的窗口只在按下和松开都落在窗口外时才关，拖选文字松手在外面不再关掉。
- v0.9.32（2026-12-25）：售后平时只看到付过定金的和联系过售后的客户，还在谈的按完整的电话、邮箱或订单号才找得到。11.9 谁看得到哪些；第 2 节售后的范围；第 18 节已定事项。没有改数据库。
- v0.9.31（2026-12-25）：在网站聊天里只留了邮箱的新咨询也进 CRM，从网站的通知信里建线索，网站不改。5.1 第 1 条，5.2 加"之三"，5.4 没有电话的线索怎么认人；3.2 客户可以先没有电话，4.3 推送前要有电话；7.1 公司网站替客户发来的信；第 18 节已定事项。没有改数据库。
- v0.9.30（2026-12-25）：销售可以自己领没有人负责的线索，主管分派照旧。第 6 节改写；第 2 节销售的范围；第 5 节对销售的重复提示；第 18 节已定事项。
- v0.9.29（2026-12-23）：加客户页和售后，见新的 11.9。第 2 节加 Support 角色；3.2 加 ServiceRequest、IgnoredSender 和 EmailAccount，邮件和时间线的客户可以先空着；7.1 加写到售后邮箱的信和公司网站替客户发来的信两条；第 13 节加售后的通知；第 17、18 节跟着更新。网站一侧的格式写在 `docs/bluven-lead-forwarding-spec.md` C 部分。
- v0.9.28（2026-12-23）：加定价计算器。第 10 节加"定价"，财务的菜单变成四项，财务每单的页面加 Pricing 分页；第 2 节主管和财务的范围；3.2 加 OrderPricing；第 18 节已定事项加定价。规则和要对的问题写在新的 `docs/pricing-rules.md`。
- v0.9.27（2026-12-23）：成本和发票归财务负责。第 2 节三个角色的范围；第 10 节开票、发送、更换和作废由财务来做，加财务每单的页面，没送到客户手里的发票列在 Invoices 页最上面，通知改发给财务；11.2 运营的菜单去掉 Costs 和 Invoices，"现在要办"去掉发票和安装成本；11.8 手填的成本由财务录，Costs 页加 Installation cost missing 一栏。
- v0.9.26（2026-12-23）：加发票和 Costs 页。第 10 节加"发票"：运营在订单上开税务发票，尾款确认到账时系统自动发给客户，没有补贴、资料齐全的订单由系统自己开；开好的不能改，只能作废换新。3.2 加 Invoice，11.4 加第四封邮件 Tax invoice，11.2 的订单页加 Invoice 分页，"现在要办"加发票。菜单加 Costs 和 Invoices，Administration 加 Company details。11.8 加 Costs 页。接 Xero 的做法写在新的 `docs/xero-invoices.md`，还没有开发。
- v0.9.25（2026-12-23）：订货、库存、设备、供应商和电工都放进左边的菜单，页头原来的入口去掉。菜单上的 Purchasing 带待订的工单数。手机上菜单改成两列。
- v0.9.24（2026-12-23）：运营的订单页拆成六个分页，第一页最上面是"现在要办"（To do now），见 11.2。原来全部内容排在同一页，约二十栏，该办的事不显眼。提醒的规则没有变。
- v0.9.23（2026-12-23）：待订（To order）一栏里，还没对上目录的货可以就地 Match，也可以当场加进目录并对上，不用先去工单或目录页。勾不了的行显示灰的勾选框和原因，原来勾选框直接不显示。
- v0.9.22（2026-12-23）：加 15.2 界面语言：每个页面都有英文和中文，每人自己选。第 12 节最后一条改为 AI 写给同事看的内容默认中英文各一份。User 加 language，附件说明、账单和报价单读取加中文字段。
- v0.9.21（2026-12-22）：11.4 改了发件邮箱一条，加了三条。Send again 原来仍按最初接收订单的那位运营找邮箱，那位没有连接邮箱时，别人连好了再点也发不出去；现在用点的人的邮箱。没发出的邮件写明在等什么，意外出错也在订单上说明并重试，原来一直停在 On its way，没有原因。Zoho 收下之后留档失败的不再重发。整条地址填进街道一栏的，显示时不再重复。
- v0.9.20（2026-12-22）：15.1 加"删除用户"一条，User 加 deletedAt。右上角菜单里的 Mailbox 对运营账号也显示；原来只对销售和主管显示，运营只能从手上的订单里进去连接。
- v0.9.19（2026-12-22）：第 7 节收件一条改了：归档过的邮件不读。原来为了读到它们，每次列表请求都带 `includearchive=true`，Zoho 对这样的请求返回空列表，CRM 因此从来没有读到过任何一封来信。读已发送时加上 `includesent=true`。Zoho 的长编号没有引号时也按原样保存每一位。查一个地址的来信时，把"Zoho 没有列出邮件"和"列出了但 CRM 看不懂"分开说。迁移 `20261222040000_read_mail_again` 把各邮箱的读取进度清掉，从首次连接往回 14 天的位置重读，已有的信不会重复。
- v0.9.18（2026-12-22）：第 7 节改了"同事的地址"一条，加"一个地址在几位客户名下"和"查一个地址的来信"两条。Zoho 列在销售邮箱账号里的外部地址原来也算作这个邮箱自己的，从那里来的客户回信会被悄悄跳过；几位客户共用一个地址时，回信原来总是归到最早的那位。客户卡片上邮箱和电话的每个格子单独自动填写，原来浏览器一次会把几个格子填成同一个。
- v0.9.17（2026-12-21）：第 7 节加"换了地址的回信"和"自己发出的信"两条，补读改为同一个文件夹最多五分钟一次。换了地址的回信原来只靠 Zoho 的会话编号认，而 CRM 发信时记下的编号可能和已发送里那一份对不上。
- v0.9.16（2026-12-21）：第 7 节加"同事的地址"一条：CRM 用户的邮箱和连进 CRM 的邮箱不能加到客户名下。客户卡片的编辑框邮箱和电话至少显示 4 个格子，原来只多显示一个空格子，客户已有 5 个以上时保存会丢掉多出来的。
- v0.9.15（2026-12-21）：写邮件升级，第 7 节发件一条和新加的一条写正文格式。正文上方加了格式按钮（字体、字号、颜色、加粗、斜体、下划线、两种列表、链接），服务端按白名单重建 HTML 再发，纯文本从格式里生成；附件一栏一直显示，可以从电脑选文件，文件先存进订单资料再随信发出。销售和运营的写信窗口都一样。第 16 节技术选型加"邮件正文编辑"一行。
- v0.9.14（2026-12-21）：第 18 节已定事项的 Bluven 线索一条加上：接通之前网站上已有的线索不带进来，`BLUVEN_LEADS_SINCE` 不设。未决第 4 条网站接口带全询价信息：定了要带全，网站一侧当天改好、合并并部署。只改文档。
- v0.9.13（2026-12-20）：界面改版，流程没有变化。第 16 节技术选型加"界面外观"一行：用 Bluven 的品牌色、Inter 字体和 lucide 图标，加深色主题，每人自己在菜单里选浅色、深色或跟随电脑。
- v0.9.12（2026-12-20）：SMTP 地址的检查补全，流程没有变化。地址先按发信程序的读法读一遍，读出来的和写的一致才用：密码里的 `@` 后面又有 `/` `?` `#`、会把一段密码读成服务器地址的，以及发信程序自己读不了的，同样以一行说明记为失败，不写出密码。地址写到端口为止，后面 `?` 开头的选项不收：有的选项让邮件算作已发、其实没有发出，有的把邮件交给别的服务器，代理的地址写错时 Node 会把它连同密码打进日志。说明里写明用户名和密码中的 `%` 要写成 `%25`。
- v0.9.11（2026-12-20）：推送之后的复查带来的几处小改，流程没有变化。通知邮件走 SMTP、地址写得读不出来时，每封以一行说明记为失败，过后照常重试，不再把整个地址连同密码写进日志；网站线索的密钥和 Pylon 的 token 中间带换行时，提示断成了两行，出错说明里都不带密钥；时区写成 `+10:00` 这样的时差时启动会停下，因为网页和数据库对时差的正负理解相反。
- v0.9.10（2026-12-19）：第一次部署之前的核对和演练带来的几处小改，流程没有变化。第 8 节写明一个文件要在 5 分钟内传完，以及没传完的那一半怎么清。15.1 补上按网络的登录限制、重置密码时哪些限制一并解除，并把访客地址一条改成文档里查得到的说法：Railway 会不会覆盖访客自带的值没有写明，部署后要核对。第 16 节部署一行写上启动时先核对变量、等数据库。代码上相应的改动：启动时核对时区和上传上限、清掉没传完的上传；第一个管理员的姓名和密码还是模板里的说明文字时不建账号；管理员重置密码同时解除按邮箱的暂停；网站线索的地址填错时记为失败并照常提醒；后台任务的日志写明成对的变量缺哪一个、通知邮件为什么发不出去；带附件的表单在请求不带长度时也照样读取；上传中途断开时日志里只写一行说明，不再当成意外错误。
- v0.9.9（2026-12-18）：公司热线定了要接进 CRM。第 18 节已定事项加"公司热线"一条，未决加第 7 条"用哪家电话服务商"。只改文档，没有代码改动；设计等电话服务商选定后再写。
- v0.9.8（2026-12-17）：部署只按 Railway 写。第 16 节技术选型的部署和备份两行、第 18 节已定事项和未决第 1 条跟着改：自己服务器上的 Docker Compose 留作备用，不再和 Railway 并列；备份是 Railway 的每天、每周、每月三档，只留在 Railway 里；Railway 没有澳大利亚的机房，资料存在境外，隐私政策需有相应条款；计划和地区待定。设计本身没有变化。
- v0.9.7（2026-12-16）：AI 服务定用 Google Gemini。第 12 节：默认走 Gemini 接口（SDK `@google/genai`，默认 `gemini-4-hydrogen`，思考深度用 thinkingLevel，按请求里的 JSON Schema 返回，文件以 inline data 送入、超过 20 MB 时走 Files API 并在用完后删掉，store=false，只读 STOP 的回答和文字部分，没有备用模型）；Anthropic 保留，`AI_PROVIDER=anthropic` 切换，不设时按设了哪个密钥选；隐私一条改为交给 Google 处理、可能在境外处理（Google 不承诺处理地点），只能用付费服务；花费上限一条注明 Anthropic 回 400，Gemini 回 429 或 402。5.2 和第 16 节不再写网站后台的地址 `cms.bluven.com.au`（2026-12-16 查不到这个名字），改为待和网站一侧确认。第 16 节技术栈加 Gemini。第 18 节已定加部署用 Railway 和 AI 服务用 Gemini，未决第 1 项改为还没在 Railway 上实际部署。同日补充：发给 Gemini 4 型号的请求关掉缓存写入（`cacheControl` 设为 OFF，缓存读取照常）；Gemini 的后台请求每一步等 300 秒，有人等着的仍等 90 秒，上传文件的每一段也按这个时间。后台的暂停和退避从失败的请求结束时算起（AiRun 的 createdAt 加 durationMs），不从发出时算。密钥里有空格、换行、ASCII 以外的字符或整个在尖括号里时，助手关闭并写明原因；`BLUVEN_LEADS_URL`、`MAIL_RELAY_URL` 填错只影响对应的功能，`APP_URL` 不是完整的 http 或 https 地址、或者后面带了路径时，单容器镜像不启动。
- v0.9.6（2026-12-16）：订货、到货、库存和成本这个模块的后两步，以及业务方对第一步六条默认做法的答复。11.8 改写：工单清单覆盖报价单上的全部内容（货、施工、费用），货对上目录才订货；助手在推送后读客户接受的报价，接收时据此写清单，清单要核对过才能订货和排期，接收前可以先看报价单上列了什么，助手的话和没读的文件显示在 From the assistant 下面；报价单上同一样东西写了几行的合成一项，取了其中一行的数时写明几行各是各的话是几，清单上的数是取的数或几行之和才算对得上；清单上是取的数而几行可能各是各的，算拿不准，读出来有这样的清单也标要核对，核对时另列在 Where the quote is not clear 下面，一点改成几行之和；退回后再次接收的清单一律重新核对，接收前 What the quote lists 就写明已有的清单会保留并要核对，读出来和运营上一次核对清单时的那次一样、或者和它替换的那次一样的不再标（助手没给型号的项先借用两边合起来给同一种类、同样原话的项的那一个型号，给了不止一个的不借，再两边都按目录现在的样子对型号；几行相加的只看加起来是几，拿不准的数分行也要一样；核对时的那次照助手存下的原样记着，再次接收时清掉），读到了却一项都没列出来的不和清单比；工单记着清单为什么要核对，核对的提示照此说明，并按下面列着的是差异还是拿不准的数指过去；清单和报价单按型号、同一种类里的原话或型号名、最后不分种类的原话三轮对，每一轮先拿数量对得上的行；对错了型号的行点 Not this entry，已经按它订的货改记为给库存、从库存出的回到可用，这一行留着原话重新对，有货到了现场或出过库的不能这样做，页面不先问，直接说明原因；从报价单写的行留着报价单的原话，不能改（A line from the quote keeps the quote’s words.），改了种类一般仍靠原话和报价单对上，对上了型号而写法不同的，清单上写 On the quote: …，运营加的写 Listed as: …；新货源状态 List to check；到货按工单选仓库或现场，给库存的只能到仓库，撤回到货要货还在架子上，完工或取消的工单的到货不能撤回；仓库名单、按仓库推出的库存、为工单留货、盘点和期初库存、送到现场和损坏丢失（写掉的可以从库存补）、完工时按需要的件数用掉而多出来的回到可用、还没到的改记为给库存（点 Job done 时先提示）、取消时退回；目录加单价和重量；每单成本（货按单价，件数是要的、送到现场的更多时按送到的，写掉的也算，多出来的注明 more than needed；进货运费按重量分摊到分，为工单订的行整行算它的；从库存出的货，工单自己订的货盖不到的那几件按库存平均运费算，完工或取消的工单按它关闭那一刻的库存算，为工单订的货后来改成库存的，只有改的那一刻在它关闭之前才算，取消的订单自己在取消时改成库存的也算，完工的工单自己在完工时改成库存的不算；之后只有关闭那天和之前的到货或运费补录改正、目录里改重量、订货单上加删行会让它变；没有库存运费可算的几件注明没有运费，并说明按的是哪一刻的库存；期初库存不进平均运费；不跟哪一件去了哪张工单，所以期初库存和盘点、关闭那天之后才到的库存货、完工时回到可用的备件、完工时还没到的货，会让各单加起来和实际付的不一样；运营手填的送货费安装费等，不含 GST；取消的订单只算到了现场、发去现场和写掉的），只给运营和主管看，单价在尾款到账时固定；仓库和库存只有运营看得到。11.2 第六项改名 Goods，Job done 的确认里列出还没到的货；11.3 再次接收时清单重新核对，接收前就写明，客户换方案也走退回再推送；11.7 出库和成本属于运营一侧；第 12 节加报价单读取，答案存不进库按对象本身的失败退避；数据模型加 Warehouse、StockMovement、JobCost、QuoteReading 四张表，扩展 JobEquipment、Equipment、PurchaseOrderLine（含 stockSince，记改成库存的那一刻）、OpsJob（含 listCheckReason 和 listCheckedItems）；升级前的到货行和从库存出的件数怎么处理，见 11.8 的"改版前的工单"。11.8 按默认做法处理的十一条等业务方确认。第 17 节 Phase 7 完成。第 18 节已知限制加库存运费按平均数算带来的出入。
- v0.9.5（2026-12-15）：订货和到货，即订货、到货、库存和成本这个模块的第一步。新增 11.8：供应商名单和设备目录、工单的设备清单、由清单和订货单行推出的货源状态、货没到齐不能选安装工和填安装日期、订货单（一客一单和并批同一张表）、按行标记到货和运费、最晚付款日前一天提醒运营。11.2 工单第六项由手选的 Stock 改为按货源状态计算的 Equipment，工作台加 Purchasing 入口；11.5、11.6 加付款提醒和货到齐的站内提醒；11.7 设备清单、订货、到货属于运营一侧。数据模型加 Supplier、Equipment、JobEquipment、PurchaseOrder、PurchaseOrderLine 五张表和 OpsJob.supplyTracked；改版前的工单保留原来的备货状态，列了设备之后才按新规则走。第 17 节加 Phase 7。六条默认做法等业务方确认，库存和成本未做。
- v0.9.4（2026-12-14）：12 月 1 日会议里要改现有规则的四项定下并做完。第 2 节销售、主管、运营的范围；4.1 RETURNED 的进入条件；7.1 运营一侧的邮件销售看不到，只进了运营邮箱的来信不通知销售；7.3 时间线上运营一侧的条目对销售隐藏；第 8 节运营传的文件销售看不到，合规证书除外，该资料类型不能停用；第 10 节定金到账由运营核对后手动标记，不接银行和 Xero，尾款改为合规证书归档之后由运营请销售向客户要，期限从要的那天算，提醒分"还没要"和"还没到"两个；11.2 接收只留接受和拒绝，完工的感谢信不再提尾款，不再把安装日期通知销售；11.3 改写为拒绝与退回；11.4 第三封信改名 Thank you；新增 11.7 说明运营一侧怎么分、谁读得到；第 12 节写总结、草稿和简报时不送运营一侧的内容。数据模型：Activity、Document、EmailMessage 各加 `opsSide`。第 18 节未决第 6 项只剩订货、到货、库存和成本。
- v0.9.3（2026-12-13）：12 月 1 日会议里不改变现有规则的八项。4.3 推送前必答有没有补贴；7.1 运营可以连接邮箱并在订单上和客户往来邮件，客户来信也通知运营；第 8 节合规证书单独一类资料，归档后通知销售；11.2 安装工改为从电工名单里选、安装日期要和客户确认才算办妥、补贴分有和没有并记金额、方式和到账；11.4 欢迎信可以按州另写；11.5 接收后提醒申请并网，没有补贴的订单不提醒申请补贴。数据模型加 Installer 表、Order.hasRebate 和 OpsJob 的几个字段。第 18 节未决第 6 项改为已做和未做两部分。
- v0.9.2（2026-12-13）：第 18 节未决问题加第 6 项：12 月 1 日会议提出的流程改动，尚未设计和实现，内容见 `docs/meeting-2026-12-01.md`。本文档描述的仍是系统现在的做法。
- v0.9.1（2026-11-18）：第 17 节加上线阶段。项目进度、上线前的步骤和分工另见 `docs/project-status.md`。
- v0.9（2026-11-15）：按与负责人开会确认的流程整体改写，范围从"销售侧"扩大到工单关闭。阶段改为十个：新线索、跟进中、设计方案、方案已发、已付定金、已推送、退回、运营处理中、已安装待尾款、已完成。新增：销售开工并必选线索来源（与接入渠道分开，合作方按它结算）；合同改为可选的签字版；定金不再经财务确认，由运营接收订单时确认到账并通知财务；推送清单改为地址、客户接受的方案、定金凭证和三类资料；运营工单六项并行、运营补传资料和备注、通知客户日期、完工、补贴和尾款提醒、请销售催尾款、尾款确认并关闭工单；三封自动发给客户的邮件及其模板；财务的 Payments 页；仪表盘和导出按新口径（成交按定金日期算），新增按线索来源的表。闲置天数默认改为 5 / 8 / 10，自动回池的界限由"签约前"改为"付定金前"。原来的 Lead sources 设置页改名为 Intake channels。旧数据由迁移脚本按事实换算到新阶段。
- v0.8（2026-11-14）：一轮检查后的修正。邮件：一个邮箱里只保存邮箱主人自己客户的往来，保留范围由邮箱主人自己选；随公开渠道进来的新邮箱先标为未确认；发件人不听邮件自己说的；按 Zoho 公布的上限限速，被要求慢一点时整体暂停；读取进度按"读到头才前进"记，单封读不了不拖累整箱。资料保留：自动删除只删提醒过的那一批，没人收到的提醒不算。账单：地址对得上才自动填。报价版本可以先挂文件再发。文档里与实际界面不一致的名称一并改正。
- v0.7（2026-11-12）：Phase 2、3 和 Phase 4 的主要部分实现完成，文档按实际做法改写。邮件：权限缩到四项，补充归单规则、收件人限制、首次读取 14 天、token 加密。资料保留：补充终结的定义、类型自有年数、默认不自动删除、30 天后清理文件、不在范围内的内容。AI：回信草稿改为按需生成；附件只给建议不自动归档；账单只填空值且要求地址相符；新增花费的三道闸和管理页；总结语言可选。通知：按类型筛选和每日摘要。报表：闲置统一为一个口径并分三档，新增十二个月趋势、线索到签约天数、订单明细导出。Pylon 已用真实账号验证的范围写入未决事项。
- v0.6（2026-11-11）：两项新增，加一轮代码审查后的规则调整。新增：地址定为 `crm.bluven.com.au`，支持 Railway 单容器部署；CRM 主动从网站后台取线索（网站不用改），通知邮件可经网站的邮件中继发送。规则调整：线索入口区分自有系统与外部系统；销售只能往自己的客户名下加单，自己的客户换地址即新订单；历史订单被再次询价时转入未分派池；作废文件的概念（合同被移除、定金被撤回或驳回后可重新提交同一文件）；取消订单上的待确认定金由财务处理；闲置规则细化（哪些算动作、回池前必先提醒、已付款的不回池、闲置待办）；订单与 Pylon 项目一对一绑定，不能生效的签约和付款通知到人；登录限流与会话上限；仪表盘口径。新增"已知限制"一节。
- v0.5（2026-11-10）：Phase 1 实现完成。与 v0.4 的差异：Pylon 设计事件只记数字和网页报价链接，不自动下载方案 PDF，发给客户的文件在"标记为已发送"时附上；webhook 时间戳窗口放宽到 36 小时以覆盖 Pylon 的重试周期；补充事件重试、关闭订单的处理和"尚未实连验证"的说明；每日摘要邮件、通知按类型筛选、HEIC 转换归入 Phase 4。
- v0.4（2026-11-10）：开工前复查。修正两处矛盾（NEW 的进入条件；Pylon 设计事件不再推进到 QUOTED）；阶段改为由事实推导；去重细化（电话 / 邮箱认人，仅地址相同不自动合并而是标记疑似重复；补充无地址线索的处理；对销售的重复提示不泄露他人客户）；闲置规则细化（只计员工动作、等财务和等运营不计、自动回池仅限签约前、暂缓到期自动解除）；丢单与取消的边界；文件版本改为显式 Replace；技术选型调整（自管会话、Phase 1 不引入 pg-boss、自写组件）。
- v0.3（2026-11-09）：定金、Zoho 数据中心、Bluven 转发三项定论；新增 Bluven 转发接口规范文档。
- v0.2（2026-11-09）：报价发送与签约改为双路径。方案仍全部出自 Pylon，但报价通常由销售裁剪后从 CRM 邮件发出，客户签字后邮件回传，签约以 CRM 归档的合同为准；Pylon 网页报价与签约事件作为并行路径保留。
- v0.1（2026-11-09）：首版。
