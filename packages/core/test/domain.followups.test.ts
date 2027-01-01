// The rules for following a customer up: which day is next, what counts as a follow-up, when it
// is time to decide, and which version of the proposal the customer is to answer.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOLLOW_UP_LIMITS,
  addWorkingDays,
  calendarDaysOf,
  decidesAfterToday,
  designTitle,
  designWords,
  designWork,
  followUpAheadMax,
  followUpEvent,
  followUpOf,
  followUpTitle,
  followUpWords,
  proposalInHand,
  proposalMeant,
  proposalReworked,
  type FollowUpEvent,
  type FollowUpFacts,
  type ProposalVersion,
} from '../src/domain';
import { recordsTranslator } from '../src/i18n/records';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string, time = '10:00') => new Date(`${iso}T${time}:00Z`);
const e = (kind: FollowUpEvent['kind'], iso: string, more: { time?: string; next?: string } = {}): FollowUpEvent => ({ at: at(iso, more.time), day: day(iso), kind, nextOn: more.next ? day(more.next) : null });

// Monday 4 January 2027, at nine: the proposal goes out, or the job is opened.
const start: Omit<FollowUpFacts, 'today' | 'events'> = { step: 'PROPOSAL_SENT', from: at('2027-01-04', '09:00'), startedOn: day('2027-01-04'), ownerSince: null, accepted: false, limits: DEFAULT_FOLLOW_UP_LIMITS };
const sent = (events: FollowUpEvent[], today: string, more: Partial<FollowUpFacts> = {}) => followUpOf({ ...start, events, today: day(today), ...more });
const opened = (events: FollowUpEvent[], today: string, more: Partial<FollowUpFacts> = {}) => sent(events, today, { step: 'FOLLOW_UP', ...more });
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** What is next, its day, and the two lines that are said. */
const said = (f: ReturnType<typeof followUpOf>) => [f.next, iso(f.on), followUpTitle(f), followUpWords(f)];

describe('following up a proposal', () => {
  it('gives the customer two working days, and is due from that day on', () => {
    expect(said(sent([], '2027-01-05'))).toEqual(['CONTACT', '2027-01-06', 'Follow-up 1', 'Just sent, waiting for an answer']);
    expect(sent([], '2027-01-05')).toMatchObject({ due: false, past: false, tries: 0, left: 3 });
    expect(sent([], '2027-01-06')).toMatchObject({ due: true, past: false, silentDays: 2 });
    expect(said(sent([], '2027-01-08'))).toEqual(['CONTACT', '2027-01-06', 'Follow-up 1', 'No answer for 4 days']);
    expect(sent([], '2027-01-08').past).toBe(true);
    // Sent on a Thursday: the weekend does not count.
    expect(iso(sent([], '2027-01-08', { from: at('2027-01-07'), startedOn: day('2027-01-07') }).on)).toBe('2027-01-11');
  });

  it('comes back every three working days, and says how often the customer was followed up', () => {
    const once = [e('NO_ANSWER', '2027-01-06')];
    expect(said(sent(once, '2027-01-06'))).toEqual(['CONTACT', '2027-01-11', 'Follow-up 2', 'No answer for 2 days · followed up once']);
    expect(said(sent([...once, e('NO_ANSWER', '2027-01-11')], '2027-01-12'))).toEqual(['CONTACT', '2027-01-14', 'Follow-up 3', 'No answer for 8 days · followed up 2 times']);
  });

  it('asks for a decision after three without a result, and begins a new round when it goes on', () => {
    const three = [e('NO_ANSWER', '2027-01-06'), e('NO_ANSWER', '2027-01-11'), e('NO_ANSWER', '2027-01-14')];
    expect(said(sent(three, '2027-01-19'))).toEqual(['DECIDE', '2027-01-19', 'Decide how to go on', 'No answer for 15 days · followed up 3 times']);
    // The customer has the usual days to answer before it comes to that.
    expect(sent(three, '2027-01-15')).toMatchObject({ next: 'DECIDE', due: false, left: 0 });
    const on = [...three, e('GO_ON', '2027-01-19')];
    expect(said(sent(on, '2027-01-19'))).toEqual(['CONTACT', '2027-01-19', 'Follow-up 4', 'No answer for 15 days · followed up 3 times']);
    expect(sent(on, '2027-01-19')).toMatchObject({ due: true, left: 3 });
    expect(sent([...on, e('NO_ANSWER', '2027-01-19', { time: '11:00' })], '2027-01-19')).toMatchObject({ next: 'CONTACT', due: false, tries: 4, left: 2 });
  });

  it('leaves the day as it is when it is decided to go on, and makes it today when it has passed', () => {
    const three = [e('NO_ANSWER', '2027-01-06'), e('NO_ANSWER', '2027-01-11'), e('NO_ANSWER', '2027-01-14')];
    // Decided on the day of the third: the customer still has the usual days.
    expect(said(sent([...three, e('GO_ON', '2027-01-14', { time: '11:00' })], '2027-01-14')).slice(0, 3)).toEqual(['CONTACT', '2027-01-19', 'Follow-up 4']);
    const agreed = [...three.slice(0, 2), e('THINKING', '2027-01-14', { next: '2027-01-22' })];
    expect(sent([...agreed, e('GO_ON', '2027-01-15')], '2027-01-15')).toMatchObject({ next: 'CONTACT', on: day('2027-01-22'), due: false, left: 3 });
    // Decided two days late.
    expect(sent([...three, e('GO_ON', '2027-01-21')], '2027-01-21')).toMatchObject({ next: 'CONTACT', on: day('2027-01-21'), due: true, past: false });
  });

  it('counts what is said with a press each time, and what is on the timeline once a day', () => {
    // Three presses on the same day are three follow-ups.
    expect(sent([e('NO_ANSWER', '2027-01-06'), e('NO_ANSWER', '2027-01-06', { time: '11:00' }), e('NO_ANSWER', '2027-01-06', { time: '12:00' })], '2027-01-06')).toMatchObject({ tries: 3, next: 'DECIDE' });
    // A call and a letter on the same day are one.
    expect(sent([e('CONTACT', '2027-01-06'), e('CONTACT', '2027-01-06', { time: '11:00' })], '2027-01-06')).toMatchObject({ tries: 1, times: 1 });
    // A call that is on the timeline, and the press that says how it went, are one. So is a letter that follows it.
    expect(sent([e('CONTACT', '2027-01-06'), e('NO_ANSWER', '2027-01-06', { time: '11:00' }), e('CONTACT', '2027-01-06', { time: '12:00' })], '2027-01-06')).toMatchObject({ tries: 1, times: 1 });
  });

  it('does not take the letter that carries the proposal for a follow-up', () => {
    const letter = [e('CONTACT', '2027-01-04', { time: '09:00' })];
    expect(said(sent(letter, '2027-01-05'))).toEqual(['CONTACT', '2027-01-06', 'Follow-up 1', 'Just sent, waiting for an answer']);
    // What is said with a press counts on that day too.
    expect(sent([...letter, e('NO_ANSWER', '2027-01-04')], '2027-01-04')).toMatchObject({ tries: 1, silentDays: 0 });
    expect(followUpWords(sent([e('NO_ANSWER', '2027-01-04')], '2027-01-04'))).toBe('No answer yet · followed up once');
  });

  it('leaves out what happened before the proposal went out, on the same day too', () => {
    expect(said(sent([e('WROTE', '2027-01-04', { time: '08:00' }), e('NO_ANSWER', '2027-01-03')], '2027-01-05'))).toEqual(['CONTACT', '2027-01-06', 'Follow-up 1', 'Just sent, waiting for an answer']);
  });

  it('puts a customer who wrote first, at once, whatever day was planned', () => {
    const wrote = [e('THINKING', '2027-01-06', { next: '2027-01-12' }), e('WROTE', '2027-01-07')];
    expect(said(sent(wrote, '2027-01-07'))).toEqual(['ANSWER', '2027-01-07', 'Answer the customer', 'The customer wrote on 7 Jan 2027, not answered yet']);
    expect(sent(wrote, '2027-01-07')).toMatchObject({ due: true, past: false, tries: 0, chosenOn: null });
    expect(sent(wrote, '2027-01-08').past).toBe(true);
    // A second letter does not make the first one younger.
    expect(iso(sent([...wrote, e('WROTE', '2027-01-08')], '2027-01-08').on)).toBe('2027-01-07');
    // The answer is a new beginning and not a follow-up.
    const answered = [...wrote, e('CONTACT', '2027-01-08')];
    expect(said(sent(answered, '2027-01-08'))).toEqual(['CONTACT', '2027-01-13', 'Follow-up 1', 'Waiting for an answer']);
    expect(followUpWords(sent(answered, '2027-01-13'))).toBe('No answer for 5 days');
    // Rung in answer to it, without reaching them: that is a try.
    expect(sent([...wrote, e('NO_ANSWER', '2027-01-08')], '2027-01-08')).toMatchObject({ next: 'CONTACT', tries: 1, silentDays: 0 });
  });

  it('tells a call that was missed from one that was taken', () => {
    expect(said(sent([e('RANG', '2027-01-06')], '2027-01-06'))).toEqual(['ANSWER', '2027-01-06', 'Call the customer back', 'The customer rang on 6 Jan 2027, not called back yet']);
    expect(said(sent([e('RANG', '2027-01-06'), e('SPOKE', '2027-01-07')], '2027-01-07'))).toEqual(['CONTACT', '2027-01-12', 'Follow-up 1', 'Still thinking']);
  });

  it('keeps to the day that was chosen', () => {
    const thinking = [e('THINKING', '2027-01-06', { next: '2027-01-08' })];
    expect(said(sent(thinking, '2027-01-07'))).toEqual(['CONTACT', '2027-01-08', 'Follow-up 2', 'Still thinking · followed up once']);
    // A letter before that day does not move it, one on that day does what it was for.
    expect(iso(sent([...thinking, e('CONTACT', '2027-01-07')], '2027-01-07').on)).toBe('2027-01-08');
    expect(iso(sent([...thinking, e('CONTACT', '2027-01-08')], '2027-01-08').on)).toBe('2027-01-13');
  });

  it('can be put on another day without counting as a follow-up, which also settles a letter that needs no answer', () => {
    expect(sent([e('MOVED', '2027-01-05', { next: '2027-01-08' })], '2027-01-06')).toMatchObject({ on: day('2027-01-08'), due: false, tries: 0, chosenOn: day('2027-01-08') });
    expect(sent([e('WROTE', '2027-01-05'), e('MOVED', '2027-01-05', { time: '11:00', next: '2027-01-08' })], '2027-01-05')).toMatchObject({ next: 'CONTACT', on: day('2027-01-08'), heard: null });
  });

  it('says whether one more without a result leads to the decision, and counts a call of today once', () => {
    expect(decidesAfterToday(sent([], '2027-01-05'))).toBe(false);
    expect(decidesAfterToday(sent([e('NO_ANSWER', '2027-01-05')], '2027-01-08'))).toBe(false);
    expect(decidesAfterToday(sent([e('NO_ANSWER', '2027-01-05'), e('NO_ANSWER', '2027-01-08')], '2027-01-13'))).toBe(true);
    // The second one is a call of today that is on the timeline: saying how it went is still the second.
    const rang = sent([e('NO_ANSWER', '2027-01-05'), e('CONTACT', '2027-01-08')], '2027-01-08');
    expect(rang).toMatchObject({ tries: 2, left: 1, triedToday: true });
    expect(decidesAfterToday(rang)).toBe(false);
    expect(decidesAfterToday(sent([e('NO_ANSWER', '2027-01-05'), e('CONTACT', '2027-01-08')], '2027-01-09'))).toBe(true);
  });

  it('asks about the deposit once the customer has said yes', () => {
    expect(said(sent([e('NO_ANSWER', '2027-01-06'), e('AGREED', '2027-01-07')], '2027-01-08'))).toEqual(['CONTACT', '2027-01-12', 'Ask about the deposit', 'Said yes, waiting for the deposit']);
    expect(followUpWords(sent([e('AGREED', '2027-01-07'), e('NO_ANSWER', '2027-01-12')], '2027-01-12'))).toBe('Said yes, waiting for the deposit · followed up once');
    expect(followUpWords(sent([e('AGREED', '2027-01-07'), e('THINKING', '2027-01-12')], '2027-01-12'))).toBe('Still thinking · followed up once');
    // The version is marked as accepted: the same is known without a press, whatever was said before it was marked, and until the mark is taken off.
    expect(followUpTitle(sent([], '2027-01-05', { accepted: true }))).toBe('Ask about the deposit');
    expect(said(sent([e('THINKING', '2027-01-06')], '2027-01-06', { accepted: true })).slice(2)).toEqual(['Ask about the deposit', 'Said yes, waiting for the deposit · followed up once']);
  });

  it('begins again after a hold or a loss: the customer is contacted at once', () => {
    const again = [e('NO_ANSWER', '2027-01-06'), e('NO_ANSWER', '2027-01-11'), e('AGAIN', '2027-02-01')];
    expect(said(sent(again, '2027-02-01'))).toEqual(['CONTACT', '2027-02-01', 'Contact the customer again', 'Active again since 1 Feb 2027']);
    expect(said(sent([...again, e('NO_ANSWER', '2027-02-01', { time: '11:00' })], '2027-02-02'))).toEqual(['CONTACT', '2027-02-04', 'Follow-up 2', 'No answer for 1 day · followed up once']);
  });

  it('was not due for a salesperson before the order came to them', () => {
    expect(sent([], '2027-01-20', { ownerSince: day('2027-01-20') })).toMatchObject({ on: day('2027-01-20'), due: true, past: false });
    expect(iso(sent([], '2027-01-05', { ownerSince: day('2027-01-05') }).on)).toBe('2027-01-06');
  });
});

describe('finding out what the customer needs', () => {
  it('begins at once when the job is opened', () => {
    expect(said(opened([], '2027-01-04'))).toEqual(['CONTACT', '2027-01-04', 'Contact the customer', 'Not contacted yet']);
    expect(opened([], '2027-01-04')).toMatchObject({ due: true, past: false });
    expect(opened([], '2027-01-05').past).toBe(true);
  });

  it('goes on every three working days, counting what the customer does not answer', () => {
    expect(said(opened([e('CONTACT', '2027-01-04')], '2027-01-04'))).toEqual(['CONTACT', '2027-01-07', 'Contact the customer again', 'Contacted once · no answer yet']);
    const reached = [e('CONTACT', '2027-01-04'), e('REACHED', '2027-01-05')];
    expect(said(opened(reached, '2027-01-05'))).toEqual(['CONTACT', '2027-01-08', 'Contact the customer again', 'Contacted 2 times']);
    expect(opened([...reached, e('NO_ANSWER', '2027-01-08'), e('NO_ANSWER', '2027-01-13'), e('NO_ANSWER', '2027-01-18')], '2027-01-18').next).toBe('DECIDE');
    // Having spoken to them is what it was for: the count begins again.
    expect(opened([e('NO_ANSWER', '2027-01-04'), e('NO_ANSWER', '2027-01-07'), e('TALKED', '2027-01-08', { next: '2027-01-12' })], '2027-01-08')).toMatchObject({ next: 'CONTACT', on: day('2027-01-12'), tries: 0, left: 3, times: 3 });
  });
});

describe('what an entry of the timeline says', () => {
  const entry = (type: string, payload: unknown = {}) => followUpEvent({ type, occurredAt: at('2027-01-06'), payload }, day('2027-01-06'));

  it('tells who got in touch with whom, and whether they spoke', () => {
    expect(entry('EMAIL_IN')?.kind).toBe('WROTE');
    expect(entry('EMAIL_OUT')?.kind).toBe('CONTACT');
    expect(entry('MESSAGE')?.kind).toBe('CONTACT');
    expect(entry('MEETING')?.kind).toBe('REACHED');
    expect(entry('CALL', { direction: 'outbound', outcome: 'connected' })?.kind).toBe('REACHED');
    expect(entry('CALL', { direction: 'outbound', outcome: 'voicemail' })?.kind).toBe('CONTACT');
    expect(entry('CALL', { direction: 'inbound', outcome: 'connected' })?.kind).toBe('SPOKE');
    expect(entry('CALL', { direction: 'inbound', outcome: 'no_answer' })?.kind).toBe('RANG');
    // Entries from before calls carried these.
    expect(entry('CALL')?.kind).toBe('CONTACT');
  });

  it('leaves out automatic replies, other entries, and results that were taken back', () => {
    expect(entry('EMAIL_IN', { automatic: true })).toBeNull();
    expect(entry('NOTE')).toBeNull();
    expect(entry('FOLLOW_UP', { result: 'NO_ANSWER', undone: true })).toBeNull();
    expect(entry('FOLLOW_UP', { result: 'SOMETHING_ELSE' })).toBeNull();
    expect(entry('FOLLOW_UP', null)).toBeNull();
    expect(entry('FOLLOW_UP', { result: 'THINKING', nextOn: '2027-01-12' })).toEqual({ at: at('2027-01-06'), day: day('2027-01-06'), kind: 'THINKING', nextOn: day('2027-01-12') });
  });
});

describe('the version the customer is to answer', () => {
  const v = (version: number, sentOn: string | null, more: Partial<ProposalVersion> = {}): ProposalVersion => ({ version, createdAt: at('2027-01-04'), sentAt: sentOn ? at(sentOn, '12:00') : null, changesWantedAt: null, isAccepted: false, ...more });
  const words = (versions: ProposalVersion[]) => [designTitle(designWork(versions)), designWords(designWork(versions))];

  it('is the last that went out', () => {
    expect(proposalInHand([])).toBeNull();
    expect(proposalInHand([v(1, null)])).toBeNull();
    expect(proposalInHand([v(1, '2027-01-05'), v(2, '2027-01-07'), v(3, null)])?.version).toBe(2);
    expect(proposalInHand([v(1, '2027-01-07'), v(2, '2027-01-05')])?.version).toBe(1);
  });

  it('is none while they want it changed, until the next one goes out', () => {
    const asked = [v(1, '2027-01-05', { changesWantedAt: at('2027-01-06') })];
    expect(proposalInHand(asked)).toBeNull();
    expect(proposalReworked(asked)).toBe(true);
    expect(proposalInHand([...asked, v(2, '2027-01-07')])?.version).toBe(2);
    expect(proposalReworked([...asked, v(2, '2027-01-07')])).toBe(false);
  });

  it('is being worked on again when a newer version has been made and has not gone out', () => {
    expect(proposalReworked([])).toBe(false);
    expect(proposalReworked([v(1, null)])).toBe(false);
    expect(proposalReworked([v(1, '2027-01-05')])).toBe(false);
    expect(proposalReworked([v(1, '2027-01-05'), v(2, null, { createdAt: at('2027-01-06') })])).toBe(true);
    // Two were made and one of them was sent: the other is not a change to it.
    expect(proposalReworked([v(1, '2027-01-05'), v(2, null)])).toBe(false);
    // The customer said yes to what they have: what is made afterwards does not take that back. Changes they ask for do.
    expect(proposalReworked([v(1, '2027-01-05', { isAccepted: true }), v(2, null, { createdAt: at('2027-01-06') })])).toBe(false);
    expect(proposalReworked([v(1, '2027-01-05', { isAccepted: true, changesWantedAt: at('2027-01-06') })])).toBe(true);
  });

  it('is the one a yes is about, where it can be no other', () => {
    expect(proposalMeant([])).toBeNull();
    // The only one there is, sent or not: the customer may have had it on paper.
    expect(proposalMeant([v(1, null)])?.version).toBe(1);
    // Two that are both in their hands: the salesperson has to say which.
    expect(proposalMeant([v(1, '2027-01-05'), v(2, '2027-01-07')])).toBeNull();
    expect(proposalMeant([v(1, '2027-01-05', { changesWantedAt: at('2027-01-06') }), v(2, '2027-01-07')])?.version).toBe(2);
    expect(proposalMeant([v(1, null), v(2, '2027-01-07')])?.version).toBe(2);
    // A newer one that has not gone out may be what they paid for all the same.
    expect(proposalMeant([v(1, '2027-01-05'), v(2, null)])).toBeNull();
    expect(proposalMeant([v(1, '2027-01-05', { isAccepted: true }), v(2, '2027-01-07')])?.version).toBe(1);
  });

  it('is told by its number while it is made', () => {
    expect(words([])).toEqual(['Finish the design and send the proposal', '']);
    expect(words([v(1, null)])).toEqual(['Finish the design and send the proposal', 'The proposal is not sent yet']);
    expect(words([v(1, '2027-01-05', { changesWantedAt: at('2027-01-06') })])).toEqual(['Finish version 2 and send it to the customer', 'The customer wants changes: version 2']);
    expect(words([v(1, '2027-01-05'), v(2, null)])).toEqual(['Finish version 2 and send it to the customer', 'Version 2 is not sent yet']);
    expect(designTitle(null)).toBe('Finish the design and send the proposal');
  });
});

describe('the limits', () => {
  it('know how long working days can take, whatever day they begin on', () => {
    for (let n = 1; n <= 20; n++) {
      const longest = Math.max(...[4, 5, 6, 7, 8, 9, 10].map((d) => (addWorkingDays(day(`2027-01-${String(d).padStart(2, '0')}`), n).getTime() - day(`2027-01-${String(d).padStart(2, '0')}`).getTime()) / 86_400_000));
      expect(calendarDaysOf(n)).toBe(longest);
    }
  });

  it('let the next contact be planned up to the day before the managers are told', () => {
    expect(followUpAheadMax({ remindManagerDays: 8 })).toBe(7);
    expect(followUpAheadMax({ remindManagerDays: 1 })).toBe(1);
  });
});

describe('what is said of a follow-up', () => {
  it('is told in Chinese', () => {
    const { retell } = recordsTranslator('zh');
    const all = [
      opened([], '2027-01-04'),
      opened([e('CONTACT', '2027-01-04')], '2027-01-04'),
      opened([e('NO_ANSWER', '2027-01-04'), e('NO_ANSWER', '2027-01-07')], '2027-01-07'),
      opened([e('REACHED', '2027-01-04')], '2027-01-04'),
      opened([e('REACHED', '2027-01-04'), e('REACHED', '2027-01-07')], '2027-01-07'),
      sent([], '2027-01-05'),
      sent([], '2027-01-08'),
      sent([e('NO_ANSWER', '2027-01-04')], '2027-01-04'),
      sent([e('NO_ANSWER', '2027-01-05')], '2027-01-05'),
      sent([e('NO_ANSWER', '2027-01-06'), e('NO_ANSWER', '2027-01-11'), e('NO_ANSWER', '2027-01-14')], '2027-01-19'),
      sent([e('WROTE', '2027-01-06')], '2027-01-06'),
      sent([e('WROTE', '2027-01-06'), e('CONTACT', '2027-01-06')], '2027-01-07'),
      sent([e('RANG', '2027-01-06')], '2027-01-06'),
      sent([e('THINKING', '2027-01-06')], '2027-01-06'),
      sent([e('AGREED', '2027-01-06')], '2027-01-06'),
      sent([e('AGAIN', '2027-01-06')], '2027-01-06'),
    ];
    const versions: ProposalVersion = { version: 1, createdAt: at('2027-01-04'), sentAt: at('2027-01-05'), changesWantedAt: at('2027-01-06'), isAccepted: false };
    const works = [designWork([]), designWork([{ ...versions, sentAt: null }]), designWork([versions]), designWork([versions, { ...versions, version: 2, sentAt: null }])];
    for (const text of [...all.flatMap((f) => [followUpWords(f), followUpTitle(f)]), ...works.flatMap((d) => [designWords(d), designTitle(d)])]) expect([text, /[A-Za-z]/.test(retell(text))]).toEqual([text, false]);
  });
});
