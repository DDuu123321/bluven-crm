// The sheet an electrician has of one visit: the day, the address, what goes in, and the few things
// they can tell us. No price is on it. Serial numbers, photos for the certificates and signatures
// stay with the platform the certificates are traded on.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Check, MapPin } from 'lucide-react';
import { notFound } from 'next/navigation';
import { formatDateOnly, pageCompany, readVisitSheet, type VisitKind, type VisitSheet } from '@bluven/core';
import { getDb } from '@bluven/db';
import { ActionButton, ActionForm, Modal } from '@/components/client';
import { Checkbox } from '@/components/ui';
import { onlyLooks, toRead } from '@/lib/outside';
import { anotherDayAction, comesAction, finishedAction, hasGoodsAction, notFinishedAction } from '../../actions';
import { Opened } from '../../opened';
import { Buttons, Call, Device, Facts, Files, Instead, Line, OTHER, OtherDay, Page, Papers, Part, QUIET, Send, Words, YES, fieldDay, longDay } from '../../parts';

export const metadata: Metadata = {
  title: { absolute: 'Job sheet · Bluven' },
  description: 'The day, the address, the equipment and what to know, on one page.',
};

const TITLE: Record<VisitKind, string> = { INSTALL: 'Installation', RETURN: 'Return visit', SERVICE: 'Service visit' };

export default async function VisitSheetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = await toRead('ELECTRICIAN');
  if (!ctx) {
    return (
      <Instead company={await pageCompany(getDb())} title="One moment, please">
        This page was loaded very often just now. Please try again in a few minutes, or call us.
      </Instead>
    );
  }
  const s = await readVisitSheet(ctx, token);
  if (!s) notFound();
  const base = `/j/${token}`;
  // From the day on, saying that it is finished is what they come here for.
  const onTheDay = !!s.day && s.day <= s.today;

  return (
    <Page company={s.company} looking={await onlyLooks('ELECTRICIAN')}>
      <Opened path={`${base}/opened`} />
      <div className="pb-1">
        <p className="text-slate-600">{[s.installer, s.orderNo].filter(Boolean).join(', ')}</p>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-[-0.02em] text-slate-900">{TITLE[s.kind]}</h1>
      </div>

      <Day token={token} s={s} onTheDay={onTheDay} />
      {s.fetch && <Fetch token={token} s={s} fetch={s.fetch} />}

      <Part id="where" title="Where and who">
        <div>
          <p className="font-medium text-slate-900">{s.address}</p>
          <p className="mt-1 text-slate-600">{s.customer.name}</p>
          {s.customer.phone && (
            <p className="mt-1">
              <Call number={s.customer.phone} />
            </p>
          )}
        </div>
        <a href={s.mapUrl} target="_blank" rel="noreferrer" className={OTHER}>
          <MapPin aria-hidden className="size-4.5" />
          Open the map
        </a>
      </Part>

      {s.note && (
        <Part id="note" title={s.kind === 'INSTALL' ? 'Please note' : 'What is to be done'}>
          <p className="whitespace-pre-line text-slate-900">{s.note}</p>
        </Part>
      )}

      {s.about && (
        <Part id="about" title="What it is about">
          <Device d={s.about} base={base} />
        </Part>
      )}

      {(s.goods.length > 0 || s.work.length > 0) && (
        <Part id="goods" title="What goes in">
          {s.goods.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {s.goods.map((g, i) => (
                <li key={i} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
                  <span className="min-w-0 break-words text-slate-900">{`${g.quantity} × ${g.name}`}</span>
                  <span className="shrink-0 text-sm text-slate-500">{g.where}</span>
                </li>
              ))}
            </ul>
          )}
          {s.delivery && <p className="text-slate-600">{s.delivery}</p>}
          {s.work.length > 0 && (
            <div>
              <p className="text-sm font-medium text-slate-700">Work on site</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-900">
                {s.work.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </Part>
      )}

      {(s.connection || s.platform) && (
        <Part id="approval" title="Approval and certificates">
          <Facts
            rows={[
              ...(s.connection ? [['Connection to the grid', <span key="c" className={s.connection.ok ? 'text-emerald-700' : 'font-medium text-amber-700'}>{s.connection.text}</span>, 'long'] as [string, ReactNode, 'long']] : []),
              ...(s.platform ? [['Certificates', s.platform.number ? `${s.platform.name}, number ${s.platform.number}` : s.platform.name, 'long'] as [string, string, 'long']] : []),
            ]}
          />
        </Part>
      )}

      {(s.site.length > 0 || s.siteNotes) && (
        <Part id="site" title="The site">
          {s.site.length > 0 && <Facts rows={s.site.map((x) => [x.label, x.value])} />}
          {s.siteNotes && <p className="whitespace-pre-line text-slate-900">{s.siteNotes}</p>}
        </Part>
      )}

      {s.devices.length > 0 && (
        <Part id="system" title="What else is installed there">
          <div className="divide-y divide-slate-100 [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
            {s.devices.map((d) => (
              <Device key={d.id} d={d} base={base} brief />
            ))}
          </div>
        </Part>
      )}

      {s.files.length > 0 && (
        <Part id="files" title="Photos and files">
          <Files files={s.files} base={base} />
        </Part>
      )}

      {s.papers.length > 0 && (
        <Part id="papers" title="Papers of the makers">
          <Papers papers={s.papers} base={base} />
        </Part>
      )}

      {!s.over && !s.said && !onTheDay && s.day && (
        <Part id="finished" title="When you are done">
          <div>
            <Finished token={token} s={s} look={OTHER} />
          </div>
        </Part>
      )}
    </Page>
  );
}

/** The day, and what they can say about it. */
function Day({ token, s, onTheDay }: { token: string; s: VisitSheet; onTheDay: boolean }) {
  const asks = !s.over && !s.said && !!s.day && ((!s.taken && !s.asked) || onTheDay);
  const comes = comesAction.bind(null, token);
  const other = (words: string, look: string) => (
    <Modal trigger={words} title="Ask for another day" triggerClassName={look} description="We look whether it can be done and get back to you. Until then the day stays as it is.">
      <ActionForm key={JSON.stringify(s.asked)} action={anotherDayAction.bind(null, token)} className="space-y-4">
        <OtherDay id="visit" first={fieldDay(s.today, 1)} asked={s.asked} why="Why this day does not suit (optional)" />
      </ActionForm>
    </Modal>
  );
  return (
    <Part id="day" title="The day" asks={asks}>
      <div>
        <p className="text-xl leading-snug font-semibold tracking-[-0.01em] text-slate-900">{s.day ? longDay(s.day) : 'There is no day yet'}</p>
        {s.over ? (
          <p className="mt-1 text-slate-600">{s.over === 'DONE' ? 'This visit is finished. Thank you.' : 'This visit does not take place. Please call us if you have a question.'}</p>
        ) : s.day ? (
          <p className="mt-1 text-slate-600">{s.customerAgreed ? 'The customer has agreed to the day.' : 'The customer has not agreed to the day yet.'}</p>
        ) : (
          <p className="mt-1 text-slate-600">We let you know as soon as there is one.</p>
        )}
      </div>

      {s.over || !s.day ? null : s.said ? (
        <div>
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <Check aria-hidden className="size-4.5" strokeWidth={2.5} />
            {s.said.comeBack ? 'You told us that somebody has to come back.' : 'You told us that the work is finished.'}
          </p>
          <p className="mt-1 text-slate-600">{[s.said.on ? `${longDay(s.said.on)}.` : '', 'We look at it and get back to you if there is anything else.'].filter(Boolean).join(' ')}</p>
          {s.said.note && <p className="mt-1 whitespace-pre-line text-slate-500">{`“${s.said.note}”`}</p>}
          <ActionButton action={notFinishedAction.bind(null, token)} triggerClassName={QUIET} saysOnPage>
            Take it back
          </ActionButton>
        </div>
      ) : (
        <>
          {s.asked ? (
            <>
              <div className="rounded-lg bg-slate-50 px-3.5 py-3 text-slate-700">
                <p>{s.asked.day ? `You asked for ${longDay(s.asked.day)}.` : 'You asked for another day.'} We will get back to you about it.</p>
                {s.asked.note && <p className="mt-1 whitespace-pre-line text-slate-500">{`“${s.asked.note}”`}</p>}
              </div>
              <Buttons>
                {other('Change what I asked for', OTHER)}
                <ActionButton action={comes} triggerClassName={OTHER} saysOnPage>
                  I will be there on the booked day
                </ActionButton>
              </Buttons>
            </>
          ) : s.taken ? (
            <div>
              <p className="flex items-center gap-2 font-medium text-emerald-700">
                <Check aria-hidden className="size-4.5" strokeWidth={2.5} />
                You told us that you will be there.
              </p>
              {!onTheDay && other('I need another day after all', QUIET)}
            </div>
          ) : (
            <Buttons>
              <ActionButton action={comes} triggerClassName={onTheDay ? OTHER : YES} saysOnPage>
                I will be there
              </ActionButton>
              {other('I need another day', OTHER)}
            </Buttons>
          )}
          {onTheDay && (
            <div>
              <Finished token={token} s={s} look={YES} />
            </div>
          )}
        </>
      )}
    </Part>
  );
}

/** The work is done, or somebody has to come back. We look at it before anything is closed. */
function Finished({ token, s, look }: { token: string; s: VisitSheet; look: string }) {
  return (
    <Modal trigger="The work is finished" title="The work is finished" triggerClassName={look} description="Please put the photos, serial numbers and signatures into the certificate platform as usual.">
      <ActionForm action={finishedAction.bind(null, token)} className="space-y-4">
        <Line id="on" name="on" type="date" label={s.kind === 'INSTALL' ? 'The day the system was switched on' : 'The day'} value={fieldDay(s.today)} max={fieldDay(s.today)} />
        <Checkbox name="comeBack" value="1" label="Something is left to do: somebody has to come back" className="text-[15px]!" />
        <Words id="said" name="note" label="Anything we should know" hint="What is left to do, what was different on site, or what you used besides." />
        <Send>Send</Send>
      </ActionForm>
    </Modal>
  );
}

/** Goods they bring along from our warehouse. */
function Fetch({ token, s, fetch }: { token: string; s: VisitSheet; fetch: NonNullable<VisitSheet['fetch']> }) {
  return (
    <Part id="fetch" title="The equipment you bring along" asks={!s.over && fetch.ready && !fetch.doneOn}>
      {fetch.doneOn ? (
        <div>
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <Check aria-hidden className="size-4.5" strokeWidth={2.5} />
            {`You have it since ${formatDateOnly(fetch.doneOn)}.`}
          </p>
          {fetch.canUndo && (
            <ActionButton action={hasGoodsAction.bind(null, token, 'no')} triggerClassName={QUIET} saysOnPage>
              I do not have it after all
            </ActionButton>
          )}
        </div>
      ) : (
        <>
          {fetch.from.map((w) => (
            <div key={w.warehouse}>
              <p className="font-medium text-slate-900">{w.warehouse}</p>
              {w.address && (
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(w.address)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-brand-700 hover:underline">
                  <MapPin aria-hidden className="size-4 shrink-0" />
                  {w.address}
                </a>
              )}
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-900">
                {w.items.map((i) => (
                  <li key={i.name}>{`${i.quantity} × ${i.name}`}</li>
                ))}
              </ul>
            </div>
          ))}
          {s.over ? null : fetch.ready ? (
            <ActionButton action={hasGoodsAction.bind(null, token, 'yes')} triggerClassName={YES} saysOnPage>
              I have picked it up
            </ActionButton>
          ) : (
            <p className="text-slate-600">Not everything is at our warehouse yet. Please wait with picking it up until it says so here.</p>
          )}
        </>
      )}
    </Part>
  );
}
