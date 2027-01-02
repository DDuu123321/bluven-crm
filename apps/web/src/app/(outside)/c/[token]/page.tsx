// The customer's page of their order. What waits for an answer stands first, then how far the order
// is, then what stays with them: their system, their papers, and a way to write to us.
import type { Metadata } from 'next';
import { Check } from 'lucide-react';
import { notFound } from 'next/navigation';
import { formatBsb, formatCents, getConfig, pageCompany, readCustomerPage, todayDateOnly, variationLineWords, variationPriceWords, type CustomerPage, type CustomerStep, type VisitKind } from '@bluven/core';
import { getDb } from '@bluven/db';
import { ActionButton, ActionForm, FieldError, Modal } from '@/components/client';
import { Label, Select, cx } from '@/components/ui';
import { onlyLooks, toRead } from '@/lib/outside';
import { agreeToChangeAction, askAction, daySuitsAction, declineChangeAction, otherDayAction } from '../../actions';
import { CopyValue, Opened } from '../../opened';
import { Buttons, Device, Facts, Files, Instead, Line, OTHER, OtherDay, Page, Part, QUIET, Send, Words, YES, fieldDay, longDay } from '../../parts';

export const metadata: Metadata = {
  title: { absolute: 'Your Bluven order' },
  description: 'How far your order is, the day to agree to, your papers, and a way to write to us.',
};

const VISIT_TITLE: Record<VisitKind, string> = { INSTALL: 'The day of your installation', RETURN: 'We come back to finish', SERVICE: 'Our visit to you' };

export default async function CustomersPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = await toRead('CUSTOMER');
  if (!ctx) {
    return (
      <Instead company={await pageCompany(getDb())} title="One moment, please">
        This page was loaded very often just now. Please try again in a few minutes, or call us.
      </Instead>
    );
  }
  const page = await readCustomerPage(ctx, token);
  if (!page) notFound();
  const base = `/c/${token}`;
  const tomorrow = fieldDay(todayDateOnly(new Date(), getConfig().timeZone), 1);
  const open = page.changes.filter((c) => c.state === 'OPEN');
  const answered = page.changes.filter((c) => c.state !== 'OPEN');
  // What waits for them comes before everything else; a day they have agreed to comes after it.
  const waiting = page.visits.filter((v) => !v.agreed && !v.asked);
  const settled = page.visits.filter((v) => v.agreed || v.asked);

  return (
    <Page company={page.company} looking={await onlyLooks('CUSTOMER')}>
      <Opened path={`${base}/opened`} />
      <div className="pb-1">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-900">{page.firstName ? `Hello ${page.firstName}` : 'Hello'}</h1>
        <p className="mt-1 text-slate-600">{`Your order ${page.orderNo}`}</p>
        <p className="text-slate-500">{page.address}</p>
      </div>

      {open.map((c) => (
        <Change key={c.id} token={token} c={c} />
      ))}
      {waiting.map((v) => (
        <Visit key={v.id} token={token} v={v} tomorrow={tomorrow} />
      ))}
      {page.money.due && <ToPay page={page} />}
      {settled.map((v) => (
        <Visit key={v.id} token={token} v={v} tomorrow={tomorrow} />
      ))}

      <Part id="steps" title="How far your order is">
        <Steps steps={page.steps} />
      </Part>

      {page.devices.length > 0 && (
        <Part id="system" title="Your system">
          <div className="divide-y divide-slate-100 [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
            {page.devices.map((d) => (
              <Device key={d.id} d={d} base={base} />
            ))}
          </div>
        </Part>
      )}

      {page.files.length > 0 && (
        <Part id="papers" title="Your papers">
          <Files files={page.files} base={base} />
        </Part>
      )}

      {page.money.totalCents !== null && <Price page={page} />}

      {answered.length > 0 && (
        <Part id="changes" title="Changes to your order">
          <ul className="space-y-4">
            {answered.map((c) => (
              <li key={c.id}>
                <p className="font-medium whitespace-pre-line text-slate-900">{c.description}</p>
                <ChangeLines c={c} />
                <p className="mt-1 text-slate-700">{variationPriceWords(c.priceCents)}</p>
                <p className="text-sm text-slate-500">{`${c.state === 'AGREED' ? 'You agreed to it' : 'You did not want it'}${c.settledOn ? ` on ${longDay(c.settledOn)}` : ''}.`}</p>
              </li>
            ))}
          </ul>
        </Part>
      )}

      <Ask token={token} page={page} />
    </Page>
  );
}

/** The steps one below the other, with what is going on now standing out. */
function Steps({ steps }: { steps: readonly CustomerStep[] }) {
  return (
    <ol>
      {steps.map((s, i) => (
        <li key={s.key} aria-current={s.state === 'NOW' ? 'step' : undefined} className="relative flex gap-3.5 pb-5 last:pb-0">
          {i < steps.length - 1 && <span aria-hidden className={cx('absolute top-7 bottom-0.5 left-[13px] w-0.5 rounded-full', s.state === 'DONE' ? 'bg-emerald-500/50' : 'bg-slate-200')} />}
          <span
            aria-hidden
            className={cx(
              'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
              s.state === 'DONE' ? 'bg-emerald-600 text-white' : s.state === 'NOW' ? 'bg-brand-600/10 ring-2 ring-brand-600 ring-inset' : 'ring-2 ring-slate-200 ring-inset',
            )}
          >
            {s.state === 'DONE' ? <Check className="size-4" strokeWidth={2.5} /> : s.state === 'NOW' ? <span className="size-2.5 rounded-full bg-brand-600" /> : null}
          </span>
          <div className="min-w-0 pt-0.5">
            <p className={cx('font-medium', s.state === 'LATER' ? 'text-slate-500' : 'text-slate-900')}>
              {s.title}
              <span className="sr-only">{s.state === 'DONE' ? ' (done)' : s.state === 'NOW' ? ' (now)' : ' (later)'}</span>
            </p>
            <p className={cx('mt-0.5', s.state === 'NOW' ? 'text-slate-700' : 'text-slate-500')}>{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Visit({ token, v, tomorrow }: { token: string; v: CustomerPage['visits'][number]; tomorrow: string }) {
  const suits = daySuitsAction.bind(null, token, v.id);
  /** The window in which another day is asked for. */
  const other = (words: string, look: string) => (
    <Modal trigger={words} title="Ask for another day" triggerClassName={look} description="We look whether it can be done and get back to you. Until then the day stays as it is.">
      <ActionForm key={JSON.stringify(v.asked)} action={otherDayAction.bind(null, token, v.id)} className="space-y-4">
        <OtherDay id={v.id} first={tomorrow} asked={v.asked} why="Anything we should know (optional)" />
      </ActionForm>
    </Modal>
  );
  return (
    <Part id={`visit-${v.kind.toLowerCase()}`} title={VISIT_TITLE[v.kind]} asks={!v.agreed && !v.asked}>
      <div>
        <p className="text-xl leading-snug font-semibold tracking-[-0.01em] text-slate-900">{longDay(v.day)}</p>
        {(v.about || v.installer) && <p className="mt-1 text-slate-600">{[v.about ? `It is about: ${v.about}.` : '', v.installer ? `Who comes: ${v.installer}.` : ''].filter(Boolean).join(' ')}</p>}
      </div>
      {v.asked ? (
        <>
          <div className="rounded-lg bg-slate-50 px-3.5 py-3 text-slate-700">
            <p>{v.asked.day ? `You asked for ${longDay(v.asked.day)}.` : 'You asked for another day.'} We will get back to you about it.</p>
            {v.asked.note && <p className="mt-1 whitespace-pre-line text-slate-500">{`“${v.asked.note}”`}</p>}
          </div>
          <Buttons>
            {other('Change what I asked for', OTHER)}
            <ActionButton action={suits} triggerClassName={OTHER} saysOnPage>
              The booked day suits me after all
            </ActionButton>
          </Buttons>
        </>
      ) : v.agreed ? (
        <div>
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <Check aria-hidden className="size-4.5" strokeWidth={2.5} />
            You have agreed to this day.
          </p>
          {other('I need another day after all', QUIET)}
        </div>
      ) : (
        <Buttons>
          <ActionButton action={suits} triggerClassName={YES} saysOnPage>
            Yes, this day suits me
          </ActionButton>
          {other('I need another day', OTHER)}
        </Buttons>
      )}
    </Part>
  );
}

const ChangeLines = ({ c }: { c: CustomerPage['changes'][number] }) =>
  c.lines.length > 0 ? (
    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-700">
      {c.lines.map((l) => (
        <li key={`${l.name}-${l.from}-${l.to}`}>{variationLineWords(l)}</li>
      ))}
    </ul>
  ) : null;

/** A change that waits for their word. */
function Change({ token, c }: { token: string; c: CustomerPage['changes'][number] }) {
  return (
    <Part id={`change-${c.number}`} title="A change to your order" asks>
      <div>
        <p className="font-medium whitespace-pre-line text-slate-900">{c.description}</p>
        <ChangeLines c={c} />
        <p className="mt-2 text-lg font-semibold text-slate-900">{variationPriceWords(c.priceCents)}</p>
      </div>
      <Buttons>
        <Modal trigger="I agree" title="Agree to the change" triggerClassName={YES} description={variationPriceWords(c.priceCents)}>
          <ActionForm action={agreeToChangeAction.bind(null, token, c.id)} className="space-y-4">
            <Line id={`name-${c.id}`} name="name" label="Your full name" autoComplete="name" hint="With your name you agree to this change and to what it does to the price." />
            <Send>I agree</Send>
          </ActionForm>
        </Modal>
        <Modal trigger="I do not want this" title="Decline the change" triggerClassName={OTHER} description="Your order then stays as it was.">
          <ActionForm action={declineChangeAction.bind(null, token, c.id)} className="space-y-4">
            <Words id={`no-${c.id}`} name="note" label="Anything you would like to tell us (optional)" />
            <Send>I do not want this change</Send>
          </ActionForm>
        </Modal>
      </Buttons>
    </Part>
  );
}

function ToPay({ page }: { page: CustomerPage }) {
  const { openCents, dueOn, account } = page.money;
  return (
    <Part id="to-pay" title="To be paid" asks>
      <div>
        <p className="text-2xl font-semibold tracking-[-0.02em] text-slate-900 tabular-nums">{openCents === null ? 'The remaining balance' : formatCents(openCents)}</p>
        {dueOn && <p className="mt-0.5 text-slate-600">{`by ${longDay(dueOn)}`}</p>}
      </div>
      {account ? (
        <div>
          <p className="text-slate-600">Please pay by bank transfer to this account:</p>
          <div className="mt-1 divide-y divide-slate-100">
            <CopyValue label="Account name" value={account.name} />
            <CopyValue label="BSB" value={account.bsb} shown={formatBsb(account.bsb)} />
            <CopyValue label="Account number" value={account.number} />
            <CopyValue label="Reference" value={page.orderNo} />
          </div>
          <p className="mt-2 text-sm text-slate-500">If you have paid already, there is nothing to do: it can take a few days until we see it.</p>
        </div>
      ) : (
        <p className="text-slate-600">We send you the account to pay to. Please call us if you do not have it.</p>
      )}
    </Part>
  );
}

function Price({ page }: { page: CustomerPage }) {
  const { totalCents, changesCents, depositCents, openCents, paid } = page.money;
  const signed = (cents: number): string => `${cents > 0 ? '+' : '−'}${formatCents(Math.abs(cents))}`;
  return (
    <Part id="price" title="Price">
      <Facts
        rows={[
          ...(changesCents !== 0 ? ([['As you first accepted it', formatCents(totalCents! - changesCents)], ['Changes you agreed to', signed(changesCents)]] as [string, string][]) : []),
          ['Your order, including GST', <span key="t" className="font-semibold">{formatCents(totalCents!)}</span>],
          ...(depositCents ? ([['Deposit we received', formatCents(depositCents)]] as [string, string][]) : []),
          ...(paid ? ([['Still to pay', 'Nothing. Thank you.']] as [string, string][]) : openCents !== null ? ([['Still to pay', formatCents(openCents)]] as [string, string][]) : []),
        ]}
      />
    </Part>
  );
}

/** A question, or something that is not right. It reaches us as a request with a number. */
function Ask({ token, page }: { token: string; page: CustomerPage }) {
  return (
    <Part id="ask" title={page.installed ? 'Something not right, or a question?' : 'A question?'}>
      <ActionForm action={askAction.bind(null, token)} className="space-y-4">
        {page.devices.length > 0 && (
          <div>
            <Label htmlFor="ask-device">What it is about</Label>
            <Select id="ask-device" name="deviceId" defaultValue="" className="h-11 text-[16px]!">
              <option value="">Something else</option>
              {page.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <FieldError name="deviceId" />
          </div>
        )}
        <Words id="ask-text" name="text" label={page.installed ? 'What is the matter?' : 'What would you like to know?'} rows={4} />
        <Line id="ask-phone" name="phone" type="tel" autoComplete="tel" label="A phone number, if we should call you (optional)" />
        <Send>Send</Send>
      </ActionForm>
      {page.questions.length > 0 && (
        <div className="border-t border-slate-100 pt-4">
          <p className="text-sm font-medium text-slate-700">What you wrote before</p>
          <ul className="mt-2 space-y-2">
            {page.questions.map((q) => (
              <li key={q.requestNo} className="text-sm">
                <span className="block break-words text-slate-900">{q.subject}</span>
                <span className="text-slate-500">{`${q.requestNo}, ${longDay(todayDateOnly(q.askedAt, getConfig().timeZone))}: ${q.closed ? 'done' : 'we are on it'}`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Part>
  );
}
