import type { Db, DocScope, LeadSourceKind, Prisma } from '@bluven/db';
import { newId } from '../ids';

/** Keys of the built-in document types that back quotes, contracts, deposits and invoices. */
export const DOC_TYPE = {
  signedContract: 'signed_contract',
  depositProof: 'deposit_proof',
  quote: 'quote',
  invoice: 'invoice',
} as const;

/** Key of the folder electricity bills are filed in. Files there are read for the meter number and usage. */
export const BILL_DOC_TYPE = 'electricity_bill';

/** Key of the folder the certificate of compliance is filed in. The salesperson is told when a file arrives there. */
export const CERTIFICATE_DOC_TYPE = 'compliance_certificate';

/** A document that counts today: not deleted, not replaced by a newer version, not superseded. */
export const CURRENT_DOCUMENT = { deletedAt: null, supersededAt: null, replacedBy: { is: null } } as const;

/** What of an order and its job the status is worked out from. */
export const STATUS_SELECT = {
  id: true,
  stage: true,
  sideState: true,
  ownerId: true,
  onHoldUntil: true,
  pushedAt: true,
  jobDoneAt: true,
  opsJob: {
    select: {
      supplyTracked: true,
      purchaseStatus: true,
      installerId: true,
      installDate: true,
      installDateConfirmedAt: true,
      deliveryMode: true,
      deliveryEta: true,
      deliveredOn: true,
      balanceAskedCents: true,
      balanceChaseAskedAt: true,
      balancePaidSaidAt: true,
    },
  },
} satisfies Prisma.OrderSelect;

/** What of an order, besides its status, says what comes next on it. */
export const NEXT_SELECT = {
  lastStaffActivityAt: true,
  // A few, not one: the first may say what the status already says.
  tasks: { where: { status: 'OPEN' as const }, orderBy: [{ dueAt: 'asc' as const }, { id: 'asc' as const }], take: 5, select: { title: true, kind: true, dueAt: true } },
} satisfies Prisma.OrderSelect;

/** What an accepted quote has to be read with, for the price the customer pays now: see agreedTotalCents(). */
export const AGREED_PRICE = { totalCents: true, variations: { where: { state: 'AGREED' }, select: { priceCents: true } } } as const satisfies Prisma.QuoteSelect;

/** What is read of a visit to work out its next step. */
export const VISIT_FACTS_SELECT = { kind: true, state: true, day: true, agreedAt: true, task: true, wishBy: true, wishDay: true, wishNote: true, saidDoneAt: true, saidComeBack: true } as const satisfies Prisma.VisitSelect;

/** Keys of the built-in lead sources. */
export const SOURCE_KEY = {
  manual: 'manual',
  csv: 'csv-import',
  bluven: 'bluven-website',
} as const;

interface DocTypeSeed {
  key: string;
  label: string;
  description: string;
  scope: DocScope;
  isRequiredForHandoff: boolean;
  isSystem: boolean;
  neverAutoDelete: boolean;
  sortOrder: number;
}

const DOC_TYPES: DocTypeSeed[] = [
  { key: DOC_TYPE.signedContract, label: 'Signed contract', description: 'The contract or proposal signed by the customer.', scope: 'ORDER', isRequiredForHandoff: false, isSystem: true, neverAutoDelete: true, sortOrder: 10 },
  { key: DOC_TYPE.depositProof, label: 'Deposit payment proof', description: 'Transfer screenshot, gateway receipt or finance approval.', scope: 'ORDER', isRequiredForHandoff: false, isSystem: true, neverAutoDelete: true, sortOrder: 20 },
  { key: DOC_TYPE.quote, label: 'Quote / proposal', description: 'The quote as sent to the customer.', scope: 'ORDER', isRequiredForHandoff: false, isSystem: true, neverAutoDelete: false, sortOrder: 30 },
  { key: BILL_DOC_TYPE, label: 'Electricity bill', description: 'A recent bill showing the NMI, retailer and usage.', scope: 'ORDER', isRequiredForHandoff: true, isSystem: false, neverAutoDelete: false, sortOrder: 40 },
  { key: 'install_location', label: 'Installation location photos', description: 'Where the panels, inverter and battery will go.', scope: 'PROPERTY', isRequiredForHandoff: true, isSystem: false, neverAutoDelete: false, sortOrder: 50 },
  { key: 'meter_box', label: 'Meter box / switchboard photos', description: 'Clear photos of the meter box and switchboard, door open.', scope: 'PROPERTY', isRequiredForHandoff: true, isSystem: false, neverAutoDelete: false, sortOrder: 60 },
  { key: 'additional_photos', label: 'Additional site photos', description: 'Anything else operations should see.', scope: 'PROPERTY', isRequiredForHandoff: false, isSystem: false, neverAutoDelete: false, sortOrder: 70 },
  // What operations collects once the order is theirs.
  { key: 'approvals', label: 'Approvals and certificates', description: 'Connection approval and other paperwork for the job.', scope: 'ORDER', isRequiredForHandoff: false, isSystem: false, neverAutoDelete: true, sortOrder: 75 },
  { key: CERTIFICATE_DOC_TYPE, label: 'Certificate of compliance', description: 'The certificate for the finished installation. The salesperson is told when it is filed, so they can pass it on to the customer.', scope: 'ORDER', isRequiredForHandoff: false, isSystem: false, neverAutoDelete: true, sortOrder: 77 },
  { key: DOC_TYPE.invoice, label: 'Invoice', description: 'The tax invoice for the customer, as the CRM wrote it.', scope: 'ORDER', isRequiredForHandoff: false, isSystem: true, neverAutoDelete: true, sortOrder: 78 },
  { key: 'installation_photos', label: 'Photos of the finished installation', description: 'Taken by the installer when the job is done.', scope: 'PROPERTY', isRequiredForHandoff: false, isSystem: false, neverAutoDelete: false, sortOrder: 80 },
  { key: 'other', label: 'Other documents', description: '', scope: 'ORDER', isRequiredForHandoff: false, isSystem: false, neverAutoDelete: false, sortOrder: 90 },
];

const LOST_REASONS: [key: string, label: string][] = [
  ['no_response', 'No response'],
  ['price', 'Price too high'],
  ['competitor', 'Chose a competitor'],
  ['not_eligible', 'Not eligible (renter, strata or no approval)'],
  ['site_unsuitable', 'Roof or site unsuitable'],
  ['finance_declined', 'Finance declined'],
  ['not_interested', 'No longer interested'],
  ['duplicate', 'Duplicate lead'],
  ['invalid_contact', 'Invalid contact details'],
  ['other', 'Other'],
];

/** Where customers come from. A first list: managers rename, add and retire entries, with the partners' own names. */
const LEAD_ORIGINS: [key: string, label: string][] = [
  ['bluven_website', 'Bluven website'],
  ['partner', 'Partner'],
  ['purchased_lead', 'Purchased lead'],
  ['customer_referral', 'Referral from a customer'],
  ['advertising', 'Advertising'],
  ['walk_in', 'Called or walked in'],
  ['other', 'Other / not known'],
];

const SOURCES: [key: string, name: string, kind: LeadSourceKind][] = [
  [SOURCE_KEY.manual, 'Manual entry', 'MANUAL'],
  [SOURCE_KEY.csv, 'CSV import', 'CSV'],
  [SOURCE_KEY.bluven, 'Bluven website', 'BLUVEN'],
];

/** Texts to start from. Managers change, add and remove them under Administration. */
const STARTER_TEMPLATES: { name: string; subject: string; body: string }[] = [
  {
    name: 'First contact',
    subject: 'Your solar enquiry with Bluven',
    body: `Hi {{first_name}},

Thanks for getting in touch with Bluven about solar for {{address}}.

I would like to understand what you are after, so that I can put the right system together for you. When is a good time for a quick call? If it is easier, just reply to this e-mail.

It also helps a lot if you can send me a recent electricity bill. A photo is fine.

Regards,
{{my_first_name}}
Bluven`,
  },
  {
    name: 'Ask for the bill and photos',
    subject: 'A few things I need for your quote',
    body: `Hi {{first_name}},

To finish your quote I need a few things from you. Photos taken on a phone are fine:

- a recent electricity bill, all pages
- the meter box with the door open
- the switchboard
- the roof, from the street and from the back if you can

You can simply reply to this e-mail and attach them.

Regards,
{{my_first_name}}
Bluven`,
  },
  {
    name: 'Follow up on a quote',
    subject: 'Your Bluven quote',
    body: `Hi {{first_name}},

I wanted to check that the quote I sent for {{address}} has reached you, and whether you have any questions about it.

I am happy to go through it on the phone, or to adjust the system if something does not fit.

Regards,
{{my_first_name}}
Bluven`,
  },
  {
    name: 'Going ahead: deposit and next steps',
    subject: 'Next steps for your installation',
    body: `Hi {{first_name}},

Thank you for going ahead with Bluven. The next step is the deposit. Please send me the payment receipt or a screenshot of the transfer once it is done. Our operations team will then contact you to arrange the installation.

If anything changes on your side in the meantime, please let me know.

Regards,
{{my_first_name}}
Bluven`,
  },
];

const TEMPLATES_SEEDED = 'emailTemplatesSeeded';

/**
 * Creates the reference rows the application relies on. Existing rows are left as they are, so
 * anything an admin has renamed or reconfigured survives a re-run.
 */
export async function ensureReferenceData(db: Db): Promise<void> {
  for (const t of DOC_TYPES) {
    // No retention period of their own: the built-in types follow the period in the settings,
    // until an admin gives one of them a different one.
    await db.documentType.upsert({ where: { key: t.key }, update: {}, create: { id: newId('dty'), ...t, retentionYears: null } });
  }
  for (const [i, [key, label]] of LOST_REASONS.entries()) {
    await db.lostReason.upsert({ where: { key }, update: {}, create: { id: newId('lrs'), key, label, sortOrder: (i + 1) * 10 } });
  }
  // Only into an empty list: a lead source a manager retired or renamed does not come back.
  if ((await db.leadOrigin.count()) === 0) {
    for (const [i, [key, label]] of LEAD_ORIGINS.entries()) await db.leadOrigin.create({ data: { id: newId('lor'), key, label, sortOrder: (i + 1) * 10 } });
  }
  for (const [key, name, kind] of SOURCES) {
    await db.leadSource.upsert({ where: { key }, update: {}, create: { id: newId('src'), key, name, kind } });
  }
  // The starter texts are put in once. A manager who removed them does not get them back at the next deployment.
  if (!(await db.setting.findUnique({ where: { key: TEMPLATES_SEEDED } }))) {
    if ((await db.emailTemplate.count({ where: { ownerId: null } })) === 0) {
      for (const [i, t] of STARTER_TEMPLATES.entries()) await db.emailTemplate.create({ data: { id: newId('etp'), ...t, sortOrder: (i + 1) * 10 } });
    }
    await db.setting.create({ data: { key: TEMPLATES_SEEDED, value: true } });
  }
}
