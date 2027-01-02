# Bluven CRM

CRM for Bluven, a residential solar and battery installer. It takes a lead from the moment it
arrives to the moment the job is closed with the final payment:

lead intake and duplicate detection → a manager assigns the lead, or a salesperson takes it → the
salesperson opens the job and says where the customer came from → what the customer needs → design in Pylon and
proposal by e-mail, back to the design when they want it changed (the CRM says on which day each
customer is to be contacted again, and after three times without a result asks for a decision) →
the customer signs or says yes → deposit → push to operations → operations accept the order (ticking that the
deposit has arrived) or refuse it, check the list of what the job needs (taken from the design in
Pylon, and from the quote as the assistant reads it), bring over or order what the warehouses near
the job do not hold (what is free on a shelf is kept for the job by the CRM itself), have the goods
brought to the customer, book the electrician and the date once the goods are in, and mark the
installation as done → the customer is thanked and asked for the balance, which goes to the salesperson to collect when it is
not paid by its day; the certificate of compliance goes on file meanwhile → final payment,
job closed, tax invoice sent. The customer is written to automatically at four points. After the
handover the salesperson reads how the job stands, not what operations write or what it costs.
A step taken by mistake is taken back where it was taken.

**Status (2 January 2027):** the flow is built, and it was deployed on Railway on 20 December; the
system is not in use yet. Since 21 December it answers at `https://crm.bluven.com.au`. The
deployment step still lacks the backups of the database and the disk, a restore drill and a
spending alert.

- **Built and covered by tests:** the whole flow from lead to closed job: sales, operations
  (with ordering, deliveries and stock), finance (payments, what each job costs, tax invoices, pricing), customer e-mail through
  Zoho Mail, the AI assistant, document retention, the report and e-mail templates. Everything the
  meeting of 1 December asked for is in. The defaults the business has still to confirm are listed
  in [docs/meeting-2026-12-01.md](docs/meeting-2026-12-01.md).
- **Checked from 18 to 20 December, before deploying:** the type check, the lint, the build, 787
  unit and integration tests and 37 browser tests pass. The production image was taken three times
  through the first-deployment steps of the guide on an empty database (start-up, first sign-in, an
  upload, a redeploy). The first and the last of those images were built from the committed files,
  and so were the ones the fixes of 20 December were tried on. The documents were read against the
  code, and what the guide says about Railway against Railway's own documentation. Nothing was
  found that would stop the deployment; what differed was corrected, and the small defects that
  turned up were fixed with tests.
- **Reworked on 30 December, at the business's request:** the customer is asked for the balance in
  the thank-you e-mail when the job is done, the certificate of compliance no longer holds the
  balance up, a balance that is not paid by its day goes to the salesperson, and the salesperson
  reads the progress of the job after the handover. Sales lists and order pages show one status
  per order with whose move it is. A final payment can be corrected and taken back. A purchase
  order can say when its goods are expected. The pricing page fills in sizes and purchase prices
  from the equipment chosen. Free stock is kept for the jobs that wait for it by the CRM itself,
  the job accepted first before the others, so that only what stock does not cover is left to
  order; a person can still decide a line by hand. On 31 December the steps got their way back:
  a push is withdrawn by the salesperson; a refusal, a return to sales, an acceptance and "job
  done" are taken back by operations; a cancellation by whoever could cancel; a refund marked as
  paid is set back by finance; a lost order is restored by its salesperson. The goods of a job
  that is open again come back to it, and the e-mails that follow an acceptance and a job done
  wait ten minutes, so that a step taken back in that time is never seen by the customer. The
  steps on goods followed the same day: a list marked as checked, goods sent to the site or
  written off, a proposal marked as sent and a version marked as accepted are each taken back
  where they were made. A count is never rewritten: where a shelf was counted in between, the
  result says what to count again. A job that is done or cancelled no longer says that goods are
  to order. The first page after signing in is now a workbench, with a side for every kind of
  work: how many orders stand at each status, what is one's own to do now, one row per order with
  the first thing to do and a link to where it is done, and what is waited for, with whose move
  it is. Sales read their own orders there and operations every job. Finance read the orders
  whose money still needs something: a deposit to pay back, a balance said to be paid, an invoice
  or an installation cost. After-sales read what customers asked, and a request passed on to
  operations or to a salesperson is on their workbench as well. The managers' side lists the
  orders to look at: past their day, sent back, or left alone for long. The former Dashboard is
  now called Reports. The status is the same one on every role's pages: the job page of
  operations, the order pages of finance and after-sales and their lists show what the
  salesperson reads, with the same line of milestones. The workbench can be read as a board as
  well: a column for each milestone of that line, the orders in it by status, and on each card
  the first thing to do or what the order waits for. The salesperson's order page says in one
  place where the order stands and what moves it on, with the button that does it, and lists only
  the details that are filled in. The list of orders has a tab for each kind of order, its filters
  in one row that apply at once, and rows of two lines that keep to the width of the page. The
  groups of the menu at the side fold away by their title, with the sum of what waits in them on
  it; the settings are folded until somebody opens them. A deposit that was confirmed with a
  wrong amount or day is corrected by operations or finance: what sales recorded stays beside it,
  and the balance to collect and the invoice follow. Finance is told of money that comes in
  through Pylon without being a deposit, and of what a cancelled order leaves behind: an invoice
  that still stands, or a deposit that nobody is asked to pay back. On a purchase order the
  number of a line is corrected where it stands as long as the goods have not arrived; a delivery
  is marked with nothing ticked beforehand when several lines wait, and one box ticks them all;
  the number beside Purchasing counts the jobs something can be ordered for, not those whose list
  is still to be checked. Since 1 January 2027 operations have a schedule as well: the booked installations by week,
  four weeks on a page, each coloured by where it stands, and beside the calendar the jobs whose
  goods are all here and that wait for a day. A day is given and moved there under the rules of
  the job's page, and more than two installations for one electrician on a day are pointed out.
  A job the final payment has closed keeps what is still open on it: the certificate of
  compliance, the rebate, the approval, the platform and the electrician stay on its list and on
  operations' workbench, and are still recorded on it. The same day the pages of a record began
  to follow one pattern, taken from mature systems for trades and solar installers: at the top
  who and where, with the one step that moves the order on and a "More" for what is rarely done
  or takes a step back. The job page of operations shows the job as eight lines side by side
  (goods, approval, platform, delivery, installation, rebate, certificate, balance), each with a
  light for to do first, to do, waited for, settled or not yet, with what is to do on it and a
  window of its own that saves that line alone. The workbench follows: above its lists a row of
  numbers that keeps its places, the orders at each step of the line or finance's work by its
  kind, each of them narrowing the lists; and the two lists one under the other, in rows of three
  columns that line up (what it is about, whose order, where it stands). Then the other pages of
  a record: everybody who reads a job reads the same lines with the same lights (managers and
  after-sales all eight, the salesperson seven of them), and the pages of a request, a customer,
  a purchase order and a deposit have the same header as an order. And the colour of a status
  chip says where on the line the order is, a colour for each milestone it can work towards,
  filled when the next move is the company's and an outline while a customer, a supplier or a
  day is waited for; red is kept for a day that has passed and an order operations sent back.
  The lists start alike too: a row about an order begins with the customer's name, which is the
  way to it, over the order number, and the end of a row holds only what changes something.
  And nothing is waited for without an end any more. Six waits have a number of working days
  each, set on the page of operations' rules: operations' answer to a pushed order, the
  supplier's day for goods that are ordered, the customer's answer to the dates e-mail, the
  connection approval, and the rebate by either way of applying. Past its day a wait turns red
  where it is shown, asking after it is the first thing on operations' workbench, and the
  managers find it among what they are to look at, with the reason in words.
  The top of an order's page also leads to what belongs to it elsewhere, each with a count and
  how it stands: the purchase orders with its goods (for operations), what the customer asked
  after-sales about it, the customer's other orders, and the pages the other teams have of the
  same order. Only what there is, and only what the reader may open.
  The managers and finance have a second report, on delivery and on what is owed: how many days
  each part of a job takes (the median and the longest, for the parts that ended in the chosen
  period), the balances customers still owe with how long each is over, and the rebates that
  have not come in, the closed jobs included. It reads what the orders already record.
  And so that testing can begin again, an administrator can empty the CRM of its customers and
  orders while the accounts, the connected mailboxes and the settings stay. That page exists only
  while `ALLOW_CLEARING_DATA` is set on the server, and the variable goes before the CRM is used
  for real customers.
  A photo that a customer pastes into the text of an answer is taken in like an attached file.
  Zoho does not mention such pictures unless it is asked, so until 1 January they were missing.
  It was seen with a real mailbox the same day.
  Following a customer up is worked out by the CRM as well. "Following up" is the name of three
  steps now: finding out what the customer needs (Qualifying, which used to have that name), the
  design, and the proposal that is out. What the salesperson does after being in touch is one
  press on how it went: no answer, still thinking, wants changes, not now, not going ahead, said
  yes. From that and from what is on the timeline the CRM knows how often the customer was
  followed up and on which day to be in touch again, two working days after a proposal goes out
  and every three after that, and it asks the salesperson to decide after three times without a
  result. A letter or a missed call of the customer ends the wait at once. The page of tasks is
  gone: what is to be done is on the workbench only, the list of orders says the next step of
  each order with its day, and what a person wants to be reminded of is a reminder on the order.
- **Changed on 1 January 2027, after the business took one order through the live system:**
  - *Sales.* A letter to the customer goes on with the last exchange unless a new one is asked
    for, and everybody can keep letters as templates of their own. Filing the signed copy, or
    marking a version as accepted, ends the following up: the order says that the deposit is due,
    and once it is paid that the order is to be pushed, or what the folder still lacks. The
    timeline is told by the stages the order went through, a line for each entry, with the rest
    one press away. The address of the installation is found in the Pylon project and on the
    electricity bill, and one press confirms it. The summary keeps itself up to date.
  - *Operations.* A job that is being arranged has one of six statuses: not ordered yet, on the
    way to the warehouse, on the way to the customer, to install without an electrician, to
    install with one booked, being installed. The list, the workbench and the salesperson read the
    same one. Goods at a warehouse are no longer taken for goods at the customer's: the delivery
    is arranged and marked as made. The models and numbers come from the design in Pylon and enter
    the catalogue by themselves, lines are matched to the catalogue by themselves, and free stock
    is kept before the list is checked. What is short is brought over from another warehouse or
    ordered, for just the units that are missing. A warehouse can serve several states. Goods and
    cost are two pages.
  - The equipment of a design has since come in from the company's own Pylon account; the address
    has not been seen from it yet.
- **Added on 2 January 2027:**
  - *Pages for people outside.* The customer has a page that opens without signing in: how far
    the order is, what is to be paid, the day of a visit, what is installed and how long it is
    under warranty, the papers, and a way to agree to a day or a change and to write to us. The
    electrician has one for each visit: where, when, what goes in, what was written for them, and
    buttons to say that they come, need another day, have the goods or have finished. Neither
    shows costs, suppliers or internal notes, and the electrician's shows no prices. An address
    can be renewed or switched off at any time.
  - *Operations and after-sales.* Every visit to a customer is on record with its day, its
    electrician, what came of it and why it was moved, and after-sales can send somebody from a
    request. A change to what was sold is put to the customer, and once they agree the job's list,
    the total and the balance follow. Whatever is settled with others stands on one page with a
    limit for each wait. What was installed is registered with its serial numbers, warranties and
    replacements. A purchase order line can have its price. The day a system was switched on is
    recorded, and a day that falls into the next rebate period is pointed out beforehand.
  - *Every approved model.* The catalogue holds every solar panel, inverter and battery approved
    in Australia, read each day from the lists the Clean Energy Regulator publishes, with none in
    stock until somebody counts or orders it. The models the company uses are starred and stand
    first. A model is chosen by typing, and the catalogue, the stock and the count were laid out
    anew for that many. Whether the live server can reach the regulator's site is to be seen after
    the release; the files can be handed over by hand.
  - *Lead source and order numbers.* A lead from the website has its lead source filled in, and so
    has one a partner enters there; for leads typed in or imported the salesperson still chooses.
    The managers keep the rule on the page of lead sources. An order is numbered by the state of
    the site, `WA-0043`, each state counting on its own. Finance have a page to say with which
    number a state goes on, to change one, and to replace the numbers of the kind there was before;
    an order is still found by every number it had. A project in Pylon that carries the number of
    an order but belongs to another customer is not taken for that order's.
  - *Stock, the first of four parts.* There is a ledger with a row for every time goods come onto a
    shelf or leave it, and a shelf holds what its rows add up to. A step taken back adds a row and
    takes none out. The stock is listed by model, and each model has a page: how many there are, whom
    they are kept for, what is on its way, and every row with the balance after it. Goods on their way
    for stock are kept for the jobs that wait for them, so that nothing is ordered twice, and come in
    for them. A line of a job can take units from several places at once. Goods can be passed from one
    job to another, also in exchange for what the other still waits for, and back. One sentence above
    the goods of a job says what is still missing and by when everything can be here. Three parts
    follow: what is to be ordered put together by supplier, and arrivals booked as what really came;
    picking, returns and counts; serial numbers, faulty goods, minimum levels and the value of the
    stock.
- **Deployed on Railway on 20 December:** in a project of its own, on the Hobby plan, in Southeast
  Asia, from the `main` branch. On the temporary address: the four start-up markers, the first
  admin, sign-in and password change, the audit log with the right visitor address, a lead, uploads
  with thumbnails, and the uploads still there after a redeploy. The certificate for `crm.bluven.com.au` was issued on
  21 December.
  What the deployment turned up, to go into the guide, is listed in
  [docs/project-status.md](docs/project-status.md) under step 2.
- **New look:** on 20 December the interface was redone in Bluven's colours, with a new sign-in
  page and a dark theme that each person can choose. The flow and the wording did not change. It
  was merged into `main` the same day, which Railway deploys; the remaining pages are still to be
  gone through one by one for details.
- **Real services:** Pylon has been checked read-only against the real account, and since
  20 December the deployed system reads its events every minute; its webhook was set up on
  21 December, but no real webhook event or gateway payment has been seen there yet. The assistant (Google's Gemini API by default since 16 December,
  Anthropic's API kept as the alternative) has its real key on Railway since 20 December, on a paid
  project; a summary it wrote was seen on an order of the live system on 26 December, and its other
  features have not been tried there one by one yet. Zoho Mail was registered and a
  mailbox connected on 21 December, and a message was sent from an order there; the customer's
  answer, sent from the address on record, did not reach the order at first. On 22 December the cause was
  found: a parameter of the list request, meant to include archived mail, makes Zoho answer with an
  empty list, so no incoming mail had ever been read. The fix was deployed the same day, and the answer
  and its attachments arrived on the order. The same day the compose window
  got a formatting toolbar (font, size, colour, bold, italic, underline, lists, links; the server
  rebuilds the HTML from an allowlist before sending) and attachments from the computer, which are
  filed in the order's documents first; a customer can have up to six addresses with at least four
  fields shown; and an answer from an address not on record is now also known by its own
  In-Reply-To and References headers, with recent mail looked through again within minutes of an
  address being added. All of that was merged into `main` on 22 December. The same day administrators got a way to
  delete a user and operations a link to their mailbox in the menu, merged into `main` as well. The first
  welcome letter to a customer stayed "On its way" there; the cause on the server is not confirmed, but once the
  fixes for what could be reproduced were merged into `main` on 23 December, the letter went out and reached the
  customer's mailbox. The other automatic e-mails have not been tried there yet. The notification mail relay has only
  been run against a local stand-in. The website's lead feed works: on 25 December the first test enquiry came from
  the live website into the live CRM. The website's back end is at `cms.bluven.com.au` since the same day, and
  the website itself was changed over to that address: its pictures, forms and chat no longer use the default
  address on Railway, which was removed the same day. On 26 December the CRM's intake page was seen collecting
  from `cms.bluven.com.au` as well, with a check that had just succeeded. Leads from before 21 December stay on the
  website. Since the same day the website sends the CRM every detail of a lead: what the customer asked for, their
  bill, timeline and notes, and the assessment's answers.
- **English and Chinese:** since 23 December every page can be read in either, and each person chooses their
  own; what the assistant writes for colleagues is written in both. E-mails to customers stay in English.
  Merged into `main` the same day. On 26 December a summary the real service wrote in Chinese was seen on an
  order of the live system; what else it writes in Chinese has not been looked at there yet.
  Goods that are not matched to the catalogue yet can now be matched on the Purchasing page itself, and the
  job's page of operations is split into sections, with what there is to do now at the top; both were
  merged into `main` on 23 December, and so was the side menu with stock, equipment, suppliers and
  electricians in it.
- **Hearing that a customer wrote:** since 26 December nobody has to go and look. A bell at the top of every
  page counts what is unread and lists it. What arrives while the CRM is open pops up at the bottom right within
  half a minute, and a notice about a customer stays there until it is closed or opened. The browser's tab carries
  the number. The order is marked in the list of orders, of leads nobody has yet, of operations' jobs and of
  after-sales requests until whoever was told has opened it, and opening it shows what came in. Before, a
  notification was written too, but it only changed a small grey number far down the menu. A customer's e-mail on
  an order nobody sells now goes to the managers, what a customer writes to operations reaches them at any stage,
  and the managers are asked to place it when the customer has several orders. A notice on the computer's desktop
  can be switched on for each browser. Merged into `main` the same day; it has not been watched with real mail on
  the live system yet.
- **Taking leads:** since 25 December a salesperson can take a lead nobody has yet: opening the job makes it
  theirs, and of two people the first one gets it. Until then the phone number, the e-mail address and the street
  are not shown to them. Managers assign as before.
- **Enquiries from the website's chat:** since 25 December somebody who leaves only an e-mail address there
  becomes a lead as well. The website makes no quote request of them, it only sends a notice by e-mail; the CRM
  reads that in whichever connected mailbox receives it. Such an order needs a phone number before it can be pushed to
  operations. So far it has only been tried with messages written by the website's own code.
- **Costs and invoices:** since 23 December a page of its own lists what every job costs, and the customer's
  tax invoice is made in the CRM. Both are finance's: they enter the costs and make the invoices, operations
  and managers read them. When the final payment is confirmed the invoice is written with the
  payments on it and e-mailed to the customer by itself; a job without a rebate, with nothing in doubt, gets
  its invoice made as well. An administrator has to enter the company's name and ABN first. Merged into
  `main` the same day.
- **Pricing:** since 23 December the company's retail pricing calculator is part of the CRM, for managers and
  finance: worked out freely, or for every order, where size, price, zone and period are filled in and the
  calculation can be kept. A battery added to a system has a commission of its own. The company's figures
  (purchase prices, commissions, targets) are entered in the CRM and are not in this public repository. How it
  works, and the rules still to be gone through with the business, are in
  [docs/pricing-rules.md](docs/pricing-rules.md).
- **Invoices in Xero:** since 2 January an invoice made in the CRM is made in the company's Xero as well, a
  minute or two later and with the same number, date and amounts, and it is taken out there when it is voided
  here. Finance sees on each invoice how it stands in Xero, and an invoice that cannot be made or taken out says
  why. It is switched off until the app's two values are on the server and an administrator has connected the
  organisation and chosen the accounts and tax rates. So far it has only been tried against a stand-in that
  behaves as Xero's documentation says. How to connect it, and what to ask the accountant, is in
  [docs/xero-invoices.md](docs/xero-invoices.md).
- **Customers and after-sales:** since 23 December one page lists every customer with their orders, done and
  under way, and there is an after-sales role. An e-mail to the after-sales address, and what customers send
  through the website's support form and chat, opens a request by itself, matched to the customer and the order
  or, for somebody who is not on record, with suggestions of who it may be. After-sales reads the earlier orders,
  answers from the after-sales mailbox, passes on to operations or a salesperson what is theirs, and closes it.
  Calls are entered by hand until the hotline is connected. Since 25 December after-sales comes across the
  customers who have paid a deposit or got in touch with them; somebody still talking to sales is found by their
  whole phone number, e-mail address or order number, not by name. Whoever looks after the
  support mailbox has to be given the role and connect it; it has only been tried against stand-ins so far.
- **Decided, not built:** connecting the company hotline to the CRM (18 December), with three
  lines (sales, operations, after-sales; requests are divided the same way already), no call recording, and a summary of each call on the
  timeline. The phone provider has not been chosen. RingCentral was met on 21 December: a
  demonstration is to be booked for the week of 11 January, and the provider is to be chosen in
  January. The answers heard and the follow-up e-mail are in
  [docs/ringcentral-questions.md](docs/ringcentral-questions.md).
- **Not built:** a time zone per customer or salesperson,
  public holidays in working-day counts, signing and paying on the customer's page (both stay in
  Pylon and with the bank), creating Pylon projects through the API, converting HEIC photos, a layout for phones, and following which units a job
  takes from stock (each unit taken carries the stock's average freight, and a job that is done is
  charged for what its list needs, so in a few cases what the jobs carry adds up to more or less
  than was paid).

What comes before go-live, who does it, and what to have at hand on the day of the deployment:
[docs/project-status.md](docs/project-status.md).

## Documentation

| Document | For | Language |
|---|---|---|
| [docs/project-status.md](docs/project-status.md) | Everyone: where the project stands and what comes before go-live | 中文 |
| [docs/meeting-2026-12-01.md](docs/meeting-2026-12-01.md) | Everyone: the changes asked for at the meeting of 1 December 2026, how each was built, the business's answers, and the defaults still to be confirmed | 中文 |
| [docs/sales-process-guide.md](docs/sales-process-guide.md) | Sales, managers, operations, finance, after-sales: how an order goes from lead to closed job, and what happens when the customer comes back | 中文 |
| [docs/deployment-guide.md](docs/deployment-guide.md) | Whoever installs and runs the system | 中文 |
| [docs/bluven-lead-forwarding-spec.md](docs/bluven-lead-forwarding-spec.md) | Whoever maintains the Bluven website: how its leads, and what customers send to after-sales, reach the CRM | 中文 |
| [docs/sales-crm-design.md](docs/sales-crm-design.md) | Developers: design, data model, rules, phases | 中文 |
| [docs/comparable-systems-research.md](docs/comparable-systems-research.md) | Everyone: what mature job management software, solar platforms and small-business ERPs do along the same way, where this system already matches them, what it lacks and what to avoid; with what has been built since | 中文 |
| [docs/hotline-research.md](docs/hotline-research.md) | Everyone: connecting the company hotline to the CRM: the research, what was decided on 18 December and what is still open; not built | 中文 |
| [docs/ringcentral-questions.md](docs/ringcentral-questions.md) | Whoever meets RingCentral: how to introduce the business, every question to ask with the answer hoped for, the answers heard on 21 December and the follow-up e-mail | 中文 |
| [docs/pricing-rules.md](docs/pricing-rules.md) | Managers and finance: how the pricing calculator works, what the calculation of an order starts from, and what is still to be settled | 中文 |
| [docs/xero-invoices.md](docs/xero-invoices.md) | Everyone, the accountant included: how the CRM's invoices get into Xero, how to connect it, what each state means and what to ask | 中文 |

## Repository layout

```
apps/web                Next.js 16 application: all pages, Server Actions and the HTTP API
apps/worker             Background process: idle rules, reminders (what people asked to be reminded
                        of, each morning the customers to follow up, and for operations the
                        rebate and the balance after a job is done, and paying a supplier on
                        time), the automatic e-mails to
                        customers, notification emails and daily summaries, Pylon events, collecting
                        the website's leads, reading connected mailboxes, the assistant's
                        unattended work, document retention, the official lists of approved
                        products, the prices kept in Pylon, and making the invoices in Xero
packages/db             Prisma schema, migrations and the database client
packages/core           Business rules (src/domain) and application services (src/services)
packages/integrations   Pylon (API client, webhook verification, event processing), the official
                        lists of approved products, the pull of new
                        leads from the Bluven website, customer e-mail through Zoho Mail, the
                        invoices in Xero, and the AI assistant (src/ai), on Google's Gemini API or, as the alternative,
                        Anthropic's API
e2e                     Playwright tests that drive the built application through the whole journey
deploy                  Start script of the single-container image; Caddyfile, environment template
                        and backup script for Docker Compose
docs                    The documents listed above
```

Things worth knowing before changing the code:

- **The stage of an order is derived, never set.** `deriveStage` in `packages/core/src/domain/stages.ts`
  computes it from recorded facts (job opened, design started, proposal sent, open deposit, latest
  handoff decision, job done, job closed). Services change a fact and call `syncOrderStage`.
- **The status of an order is derived as well, and so is what is late.** `orderStatus` in
  `packages/core/src/domain/status.ts` says where an order stands and whose move it is. A wait has
  a limit in working days (`packages/core/src/domain/waits.ts`, kept in operations' settings);
  `jobWaits` in `packages/core/src/services/operations.ts` works out when each wait of a job
  began and by when it should have ended, for every page that shows it. A new kind of wait gets a
  limit there, not a date compared somewhere on a page.
- **When a customer is to be contacted again is derived too.** `followUpOf` in
  `packages/core/src/domain/followups.ts` works it out from the timeline, the proposals and the
  working days kept in the rules; `salesStepsOf` in `packages/core/src/services/followups.ts` does
  it for the orders of a page, and `nextStep` in `packages/core/src/domain/work.ts` gives every
  order its one line in the list. Nothing is stored for it but what somebody did, so taking a step
  back corrects the day by itself. A `Task` is a reminder somebody wrote, or one of the few the
  system sets; a follow-up is never one.
- **A lead is not a job until its salesperson opens it.** Work on an order (calls and notes, files,
  quotes, the deposit, sending e-mail) goes through `lockOrderForWork`, which requires that;
  correcting the customer's details does not.
- **Two things are called a source.** `LeadSource` is the channel a lead arrived through (the
  website, a file, by hand): "intake channel" in the interface. `LeadOrigin` is where the customer
  came from: "lead source" in the interface, and what partners are paid by. Which channel fills it
  in by itself is a rule the company keeps (`packages/core/src/services/origins.ts`); where there is
  none, the salesperson chooses it when opening the job.
- **The number of an order can change.** It begins with the state of the site and counts up within
  it (`WA-0043`), follows the address while the order is with sales, and can be changed by finance
  (`packages/core/src/services/order-numbers.ts`). What an order was called before stays in
  `FormerOrderNo`. Look an order up by a number with `findByOrderNo` or `withOrderNo`, never with
  `orderNo` alone, and keep its id, not its number.
- **A picture in the text of a letter is a file of that letter.** `packages/integrations/src/mail/pictures.ts`
  finds out which of them came with the letter and which file stands where; what is worth keeping is
  decided in `packages/core/src/domain/email.ts` (`picturesIn`, `pictureWorth`). A letter never waits
  for its pictures: what cannot be had yet is fetched later (`EmailMessage.picturesDueAt`).
- **E-mails that go to customers by themselves** are rows in `CustomerNotice`, written from
  templates an admin keeps and fixed at the moment they are queued. The worker sends them.
- **A tax invoice is never edited.** `packages/core/src/services/invoices.ts` keeps one live invoice
  per order (a partial unique index says so in the database too); a wrong one is voided with its
  number, file and reason, and replaced under a new number. What it states is fixed on the row, the
  seller's details included. The payments are not: they are read from the order each time the PDF is
  written, so that the final payment shows on it. `settleInvoice` runs inside the transaction that
  confirms the final payment and never holds that up: whatever keeps the invoice from being made by
  itself is kept in `OpsJob.invoiceHeld`. The sums are in `packages/core/src/domain/invoice.ts`: the
  GST is worked out on the price before the discount for the STCs.
- **The company's own prices are not in the code.** This repository is public. The sums of the pricing
  calculator are in `packages/core/src/domain/pricing.ts`, for the browser and the services alike; the
  figures it starts from are a row in `Setting` that managers and finance fill in. Tests, documents and
  demo data use made-up figures. `packages/core/test/fixtures/pricing-cases.json` holds answers of the
  calculator it was copied from: a change that breaks them changes what the business agreed on.
- **The catalogue has some ten thousand entries.** No page, search field or request to the assistant
  loads it whole: pages and pickers go through `findEquipment` in
  `packages/core/src/services/catalogue.ts`, and wordings are matched against `catalogueFor`, which
  fetches the entries a text can mean. `listEquipment` gives only the ones in use. What
  the company entered itself (name, price, weight, power) is never overwritten by a list.
- **Two pages open without signing in:** `apps/web/src/app/(outside)`, by the token of a `ShareLink`.
  They read through `readCustomerPage` and `readVisitSheet` in `packages/core/src/services/links.ts`,
  which hand out only what the page shows. Costs, suppliers, warehouses, internal notes and, for the
  electrician, every price stay out of them; `packages/core/test/links.test.ts` holds that. Whatever
  is added to an order is not on these pages until it is added there on purpose.
- **Permissions live in the services.** Every function in `packages/core/src/services` checks who is
  acting. Pages and Server Actions only establish the signed-in user and call a service.
- **Waiting for the server does not hold the page.** React keeps every transition back until an
  asynchronous one has ended, and going to another page or tab is a transition. So a browser
  component never awaits an action inside `startTransition`: it uses `useWaiting` from
  `apps/web/src/components/waiting.ts`, as `ActionForm` and `ActionButton` do. Work that takes long
  (the assistant's) is given a name, by which its button still reads "Working…" when the person
  comes back to it.
- **Operations' side of an order is hidden from its salesperson.** Timeline entries, files and
  e-mails carry `opsSide`, set by the path that writes them (operations' functions, a file or a
  message added in the role of operations, the e-mails that go to customers by themselves). Whoever
  reads them for a user goes through `readsOpsSide`, `documentsVisibleTo` or `mailVisibleTo`; a
  new query on these tables has to as well. The certificate of compliance is the one file that
  stays visible. What the assistant is given is built without operations' side.
- **Whether a job's goods are in is derived, not stored.** `supplyState` in
  `packages/core/src/domain/purchasing.ts` works it out from the job's list (`JobEquipment`: goods,
  work and fees), whether the list still has to be checked against the quote, and the purchase
  order lines earmarked for it. Until it reads `ARRIVED`, the services refuse a new installer or
  installation date for the job. Jobs that were already being arranged before 15 December carry
  `OpsJob.supplyTracked = false` and keep their old stock status until their first line is listed.
  What is free in a warehouse is kept for the lines that wait by `keepStockForJobs`
  (`packages/core/src/services/stockkeep.ts`), after the transaction of the step that made stock
  free or a line wait, and in a transaction of its own; the rule is the pure `keepFreeStock` in
  `domain/stock.ts`. A step that frees stock or makes a line wait has to call it for the items it
  touched. Lines with `JobEquipment.stockByHand` are left to the person who set them.
  Whatever marks a list to be checked (`OpsJob.listCheckDue`) also says why in `listCheckReason`:
  the page words its alert by it, and points below only to the differences or the points in doubt
  that it shows. `quoteDifferences` reports a line in doubt (`UNSURE`: the list has the number
  taken for a thing the quote lists on several lines, which may all be separate) only when asked.
  The services always ask; the order page asks only while the list is to be checked, so that
  marking it as checked settles the doubt. Marking it as checked also keeps what the accepted
  quote's reading listed then, as the reader stored it (`OpsJob.listCheckedItems`, JSON; null when
  no reading listed anything). Accepting the order again clears it, whatever the list holds. A
  later reading that lists the same, or lists what the reading it replaces listed, does not mark
  the list again. `sameReadings` in `packages/core/src/domain/quotelist.ts` compares the two as
  the reader stored them: an item the reader gave no entry takes the entry the two readings
  together gave the items of its kind and words, where that is one entry, in both readings and only
  for the comparison; then both are matched to the catalogue as it stands and compared by
  `sameItems`: the same things in the same numbers. So an entry added, renamed or switched off
  since changes nothing while the reader gives those items one entry across both readings, or
  none. Where it gives them two, in one reading or across the two (one of two lines in the same
  words taken for one entry, and in the other reading one of them for another), nothing is lent,
  so two different entries are not made the same.
  Goods matched to an entry count by the entry, whatever their words; anything else counts by its
  kind and its words, as `lineKey` compares them ("440W" and "440 W" differ). Lines added up count
  by what they come to, a thing in doubt counts by its lines as well, and the order does not count.
  `compareWithList` pairs a quote item with the line of its entry first, then with a line of its
  kind that keeps its words or has them as its catalogue name (unless the two are different
  entries), and last with a line of any kind that keeps its words. Each time, of the lines it could
  take, it takes one whose number agrees with the item before the first in the list's order. A
  line written from the quote (`source = 'QUOTE'`) keeps the quote's words, as they pair it with
  the quote whatever kind operations make it: `changeJobLine` refuses new ones.
- **Stock and costs are derived too.** Nothing stores a balance. What is on a warehouse's shelf is what
  the rows of its ledger add up to (`StockMovement`): one row each time goods came onto it or left it.
  `packages/core/src/services/ledger.ts` is the only file that writes them, and no row is ever changed
  or deleted: a step that is taken back writes one more, with the opposite sign, that names the first.
  What is kept for the lines of jobs of the goods that are for stock, on a shelf or still on their way,
  is in `JobStock`, which only `packages/core/src/services/kept.ts` writes. Who gets what, and what is
  held for jobs and free, is worked out in `packages/core/src/domain/stock.ts`.
  `packages/core/src/domain/cost.ts` works out what a job costs us, without GST, and names every
  figure that is missing instead of guessing it. Freight is shared out by the catalogue's weights
  each time a cost is worked out. A job that is done or cancelled takes the stock's freight as it
  stood at the moment it was closed (`jobDoneAt` or `cancelledAt`): a stock line counts for it when
  it arrived on or before that day and, if it was ordered for a job, became stock in time: strictly
  before that moment for a job that is done, at that moment or before it for a cancelled order.
  `PurchaseOrderLine.stockSince` keeps the moment a line ordered for a job became stock: the
  job was cancelled, or its line was taken off the list or turned out not to be that entry, whether
  its goods were still on order or had come in at a warehouse; or the job was done while they were
  still on order. `movePurchaseLinesToStock` in `packages/core/src/services/joblist.ts` sets it,
  and whatever turns a job's purchase order lines into stock goes through it; a job being done or
  cancelled passes the moment written on it as such, so that its own lines carry exactly that
  moment. So goods that become stock later, even the same day, are not in a closed job's figure. A
  cancelled order counts the lines it sends to stock as it is cancelled, as the units that left a
  warehouse for it were its goods; a job that is done does not count those it sends to stock as it
  is done. After that, three things still change a closed job's figure: an arrival or a freight
  from on or before that day, entered or corrected later; an item's weight changed in the
  catalogue; a line added to or taken off a purchase order. Nothing clears `stockSince`: Not
  arrived after all keeps it. Units from stock of an item with no stock order to average carry no
  freight, and the cost says so: for a job that is done or cancelled, as the stock stood when it
  was closed. Opening stock carries no freight and is left out of the average, yet every unit a
  job takes from stock carries the average, whichever unit it was (which one is not followed), and
  a job that is done is charged for what its list needs. So what all the jobs carry adds up to more
  or less than was paid when opening stock or units a count adds are taken, or a count finds
  fewer; when stock with another freight per unit comes in after the day a job is closed; when a
  job is done with spares at a warehouse (it carries their freight, and the job that takes them
  carries the average for them again); and when a job is done while its goods are still on order
  (it is charged their price, and so is the job that takes them from stock). Matching it exactly
  means working in time order, a moving average that takes out what each job used: a larger change.
  Costs are for operations and managers only; stock is for operations only (managers see each
  job's goods on its order, not the stock pages).
- **Everything is audited.** Each change writes a row to `AuditLog` in the same transaction.
  Database triggers refuse UPDATE, DELETE and TRUNCATE on that table.
- **Uploaded files** go to `STORAGE_DIR` on disk and are only served through `/api/documents/…`
  after an access check. Each view and download is logged.
- **Colours come from variables, and there are two sets.** `apps/web/src/app/globals.css` defines
  Bluven's palette as Tailwind theme variables (the logo's blue is `brand-600`, its yellow `sun-400`;
  `canvas`, `surface` and `sidebar` are the page, card and sidebar backgrounds) and gives them other
  values under `[data-theme='dark']`. Pages use the ordinary classes (`bg-surface`, `text-slate-900`,
  `bg-brand-600`) and look right in both themes; write `bg-surface` rather than `bg-white`, and use
  `hover:bg-brand-hover` for a filled button. Each person chooses Light, Dark or System in the menu
  at the top right; the choice is kept in the `theme` cookie, which the root layout reads so the
  first paint is already in the right colours.
- **The interface is in English and Chinese, and the English is the key.** Write the English where it is
  shown and put it through `t('…')` from `#i18n`; a value goes in as `t('{n} files', { n })`, a link or a bold
  word through `rich`, and a note after a bar (`t('Received|date')`) tells apart two uses of one word and is
  never shown. Services say and store English only. A page passes what they stored through `retell`, which finds
  the pattern the text was made from, so old records read in both languages too. The Chinese is in
  `packages/core/src/i18n/zh/records.ts` (what services say), `apps/web/src/i18n/zh/pages.ts` (server
  components) and `client.ts` (components that run in the browser, as it is sent there).
  `packages/core/test/i18n-catalogue.test.ts` collects every text from the code and fails when one has no
  Chinese or is shown without `t`. Whatever customers read is not translated. Each person's choice is
  `User.language`; before signing in, the `language` cookie.
- **Next.js 16 differs from earlier versions** in its APIs, its conventions and its file layout.
  The documentation that matches the installed version is in `apps/web/node_modules/next/dist/docs/`.

## A look on your own computer

To see the CRM with sample accounts and orders, without setting anything up for real, install
[Docker Desktop](https://www.docker.com/products/docker-desktop/), start it, and run this in the
folder with the code:

```bash
docker compose -f docker-compose.local.yml up --build
```

The first start builds the application and takes several minutes. Then open
<http://localhost:3000>. Every demo account has the password `Bluven-demo-1`.

| Sign in as | Role | What you see first |
|---|---|---|
| `manager@bluven.demo` | Manager | The workbench with the whole business, the reports, every order, the unassigned leads |
| `sam@bluven.demo`, `alex@bluven.demo` | Sales | The workbench with their own orders: what to do now and what they wait for |
| `finance@bluven.demo` | Finance | The workbench: the invoices to make and the installation cost to enter; balances, costs, invoices and pricing in the menu |
| `ops@bluven.demo` | Operations | The workbench: the order to accept, the jobs being arranged, the ones waiting for their balance and the closed one whose certificate is still to come; the schedule with the booked installations |
| `support@bluven.demo` | After-sales | The workbench: the requests waiting for an answer and the one passed on to operations; everybody who has bought and their orders |
| `admin@bluven.demo` | Admin | Users, rules and the integrations |

The sample data is twenty-seven orders at different points: two unassigned leads, a lead that is
assigned and not opened yet, five orders being followed up (a customer to ring again today, a
design to make whose address waits to be confirmed, a proposal without an answer that is due today
for the third time, one the customer wants changed, and one who said yes and has still to pay the
deposit), two with a deposit (one ready to push), one
pushed and waiting for operations (with what the assistant read from its quote), one that
operations refused and that is back with its salesperson, and one each lost and on hold.
Operations have a job at every status a job can have: one in another state that is a battery short
(one is free at the main warehouse, to be brought over, or one is ordered), one accepted this morning
whose goods come from three places, most of its panels from an order for stock that is still on its
way, and whose inverter is to be ordered, one waiting for its
battery (its list came from the quote; the bollard is taken from a warehouse, the panels and the
inverter have come in, so no electrician can be booked yet), one whose goods are at the warehouse
and are to be brought to the customer, one booked and agreed whose goods are brought over the day
before, one with everything at the customer's and nobody booked, one booked and waiting for the
customer's answer to the dates, one that is being installed today, one whose day was yesterday and that nobody has marked as done, one installed two days ago,
one installed whose balance is overdue and with the salesperson, one paid and closed whose
certificate is still to come, and one closed with nothing open. There are three warehouses, each
serving states of its own, with their opening stock and what came in since, panels on their way
from one to another, and an order of panels for stock. Four times somebody got in touch after the sale: one request is to do, one is with
operations, one is closed, and one caller is on no record. Customer e-mail, the AI assistant,
Pylon and notification e-mails are not connected in the demo; their pages say so. The e-mails to
customers that were due before today are shown as sent, as real work would have left them, though
nothing was sent; a new one is kept on its order, marked as not sent. The one exception is the assistant: with
`GEMINI_API_KEY` or `ANTHROPIC_API_KEY` set in the shell or in the `.env` next to the compose file,
it is switched on and sends the demo orders' material to that service, at that service's prices.

Stop it with Ctrl+C. `docker compose -f docker-compose.local.yml down -v` throws the demo
database away, so the next start begins with fresh sample data. If port 3000 is taken, put
`CRM_PORT=3001` in front of the command (PowerShell: `$env:CRM_PORT=3001` on a line before it).

Without Docker, on a machine that has Node.js and PostgreSQL: follow *Development* below and run
`DEMO_DATA=1 pnpm db:demo` in place of `pnpm db:seed` (PowerShell: `$env:DEMO_DATA=1`, then
`pnpm db:demo`). It only fills a database that has no users and no orders yet.

This is for looking around, not for real use: plain HTTP, and accounts whose password is printed
above. *Production* below describes the real thing.

## Requirements

- Node.js 22 or newer and pnpm 10 (`corepack enable`)
- PostgreSQL 16

## Development

```bash
cp .env.example .env            # then adjust DATABASE_URL and the seed admin
createdb bluven_dev && createdb bluven_test

pnpm install
pnpm db:deploy                  # apply the migrations
pnpm db:seed                    # reference data and the first admin account

pnpm dev                        # web application on http://localhost:3000
pnpm dev:worker                 # background jobs, in a second terminal
```

Sign in with the seed admin from `.env`. You are asked to choose a new password, then add the other
users under Administration → Users.

`pnpm install` also points git at the hooks in `.githooks`. They enforce the rule on who a commit
is attributed to, which is written down in [AGENTS.md](AGENTS.md).

After changing `packages/db/prisma/schema.prisma`, run `pnpm db:migrate` to create and apply a migration.

## Tests

```bash
pnpm typecheck
pnpm lint
pnpm test       # unit and integration tests; uses the database in DATABASE_URL_TEST
pnpm e2e        # builds the app and drives it in a browser; uses its own database (bluven_e2e) on port 3100
```

`pnpm e2e` needs Chromium for Playwright once: `pnpm --filter @bluven/e2e exec playwright install chromium`.
It leaves full-page screenshots of the main screens in `e2e/screenshots`.

No test talks to an outside service. Zoho, Xero and the language model are played by small local
servers (`fake-zoho.ts`, `fake-xero.ts` and `fake-model.ts` in `e2e/scripts`) that speak the same
HTTP as the real ones, so the application's own client code runs against them unchanged. The browser tests always
use Gemini: the model's stand-in answers Gemini's `generateContent` for them. It also still
answers Anthropic's Messages API, but no test uses that. The Anthropic client is tested on its own
in `packages/integrations/test/assistant.test.ts`, with a fetch in place of the network; the
Gemini client in `packages/integrations/test/gemini.test.ts`, against a stand-in of its own,
Files API included.

## Production

The CRM is served at `https://crm.bluven.com.au`, next to the website (`www`). The DNS of
`bluven.com.au` is kept at Crazy Domains; the records to add are in the deployment guide.
It is to be hosted on **Railway**, like the website's CMS; that was decided on 16 December 2026. The
`Dockerfile` built without a target gives one image that migrates the database and runs the web
server and the worker together (`deploy/start.mjs`), with a volume mounted at `/data` for the
files. Before anything is started the script checks the settings that would otherwise fail later
(`DATABASE_URL`, `APP_URL`, `APP_TIMEZONE`, `MAX_UPLOAD_MB`), says in the log which one is wrong,
and waits up to a minute for the database to take connections. Railway deploys the `main` branch,
which is the repository's default branch; work is done on another branch and merged into `main`
when it is to go live. Work that has passed every check is merged without asking; `AGENTS.md` has the rule.

The procedure, the DNS records, working on Railway day to day (variables, logs, rolling back,
restoring a backup), connecting the website's leads, the first-time set-up inside the CRM, backups
and upgrades are in [docs/deployment-guide.md](docs/deployment-guide.md).

The repository also keeps a Docker Compose set-up for a server of your own, which is not the one
in use: PostgreSQL, the web application, the worker and Caddy for HTTPS as separate containers. It
is described in the appendix of the deployment guide. The short version:

```bash
cp deploy/env.production.example .env    # a database password and the first admin
docker compose up -d --build
```

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | required |
| `APP_URL` | Public address of the CRM, no trailing slash. Used in links and for the secure-cookie decision | `http://localhost:3000` |
| `APP_TIMEZONE` | Business time zone for dates on screen, date-only fields and the working days counted after a job is done. The name of a place such as `Australia/Brisbane`, not an offset such as `+10:00`, which the database reads the other way round | `Australia/Sydney` |
| `STORAGE_DIR` | Directory for uploaded files | `./data/storage` |
| `MAX_UPLOAD_MB` | Largest single file on the Documents tab. Proposal files, signed copies and deposit proofs go through forms with a fixed limit of 60 MB and ten files per submission | `500` |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_NAME`, `SEED_ADMIN_PASSWORD` | First administrator, created by `pnpm db:seed` when no user exists | none |
| `RESET_ADMIN_EMAIL`, `RESET_ADMIN_PASSWORD` | For when no administrator can sign in any more: at the next start that administrator is given this temporary password and has to choose a new one. A pair of values works once; remove both afterwards | none |
| `ALLOW_CLEARING_DATA` | Only while the CRM is being tried out: with `yes`, administrators get the page Administration → Clear the data, which deletes every customer and order with everything recorded on them, so that testing can begin again. Remove it before the CRM is used for real customers | off |
| `BLUVEN_LEADS_URL`, `BLUVEN_LEADS_KEY` | Collect new leads from the Bluven website's CMS once a minute (`GET /api/crm/leads` there). The key equals `CRM_SYNC_KEY` on the CMS | off |
| `BLUVEN_LEADS_SINCE` | First run only: also take over leads created since this time, as history | from now |
| `MAIL_RELAY_URL`, `MAIL_RELAY_KEY` | Send notification emails through an HTTPS relay (the website's `/api/send-mail`). For hosts that block outgoing SMTP; wins over SMTP when both are set | off |
| `SMTP_URL`, `MAIL_FROM` | Send notification emails by SMTP: `smtps://user:password@host:465`, with nothing after the port. An `@ / ? # : %` in the user name or the password is written as `%40 %2F %3F %23 %3A %25` | off |
| `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET` | Customer e-mail: the Zoho application through which each salesperson connects their own mailbox (redirect address `<APP_URL>/api/zoho/callback`). The automatic e-mails to customers go out through a connected mailbox too. The secret also protects the stored mailbox tokens | off |
| `ZOHO_ACCOUNTS_URL`, `ZOHO_MAIL_URL` | Zoho's sign-in and mail addresses, for an account outside the Australian data centre | `accounts.zoho.com.au`, `mail.zoho.com.au` |
| `ZOHO_REQUESTS_PER_MINUTE` | The most requests the worker sends Zoho in a minute while reading mailboxes, all mailboxes together. Zoho blocks an application that passes 30 | `24` |
| `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET` | The invoices in Xero: the app registered at developer.xero.com for the company's own organisation (redirect address `<APP_URL>/api/xero/callback`). An administrator then connects the organisation under Administration → Xero. The secret also protects the stored tokens, so after a new one the organisation has to be connected again | off |
| `GEMINI_API_KEY` | The AI assistant: order summaries, drafts for e-mails, recognising attachments, reading electricity bills, the brief for operations, reading the accepted quote for the job's list. A key for Google's Gemini API from Google AI Studio, made in a Google Cloud project with a billing account linked (without one, Google's terms for unpaid use apply, which allow people at Google to read what is sent) | off |
| `ANTHROPIC_API_KEY` | The alternative: the same assistant on Anthropic's API. Used with `AI_PROVIDER=anthropic`, or when no Gemini key is set | off |
| `AI_PROVIDER` | Which service the assistant uses: `gemini` or `anthropic`. Unset: Gemini when `GEMINI_API_KEY` is set, else Anthropic when `ANTHROPIC_API_KEY` is set. Any other value switches the assistant off, which the AI assistant page and the worker's log say | unset |
| `AI_MODEL` | The model the assistant uses | `gemini-4-hydrogen` with Gemini, `claude-opus-5-5` with Anthropic |
| `PYLON_API_TOKEN`, `PYLON_API_BASE` | Pylon connection: the worker reads Pylon's events every minute. Without a token quote versions are entered by hand | off |
| `PYLON_WEBHOOK_SECRET` | Optional: lets Pylon deliver the same events within seconds through `/api/webhooks/pylon` | off |
| `DATABASE_URL_TEST` | Database for `pnpm test` | see `.env.example` |
| `DATABASE_URL_E2E`, `E2E_PORT` | Database and port for `pnpm e2e`, so two checkouts can run it side by side | `bluven_e2e` on the local server, `3100` |
| `GEMINI_BASE_URL`, `ANTHROPIC_BASE_URL` | Another address for that service's API: a gateway in front of it, or a stand-in in tests | the service's own |

## HTTP API

| Endpoint | Purpose | Authentication |
|---|---|---|
| `POST /api/intake/leads` | Receives leads from the Bluven website and other sources | Bearer token per lead source |
| `GET /api/intake/health` | Liveness probe | none |
| `POST /api/webhooks/pylon` | Receives events from Pylon (optional; the worker also reads them itself) | HMAC signature |
| `GET /api/zoho/connect`, `GET /api/zoho/callback` | Start and finish connecting a salesperson's Zoho mailbox | signed-in session, plus a one-time value kept in a cookie |
| `/c/<token>`, `/j/<token>` and below them `files/<id>`, `papers/<id>` and `opened` | The customer's page and the electrician's page for a visit, with the files they may open | the address itself, 32 random characters, which can be renewed or switched off; limited per network |

Everything else under `/api` serves the application's own pages and requires a signed-in session.
