import { describe, expect, it } from 'vitest';
import { storyMoments, storySteps, type StoryLine } from '../src/domain';

const DAY = Date.UTC(2026, 10, 10, 1);
interface Line extends StoryLine {
  id: string;
}
/** An entry so many minutes after the start of the day. */
const at = (minute: number, id: string, type: string, actorId: string | null = 'sam', payload: unknown = {}): Line => ({ id, type, actorId, occurredAt: new Date(DAY + minute * 60_000), payload });
const moved = (minute: number, from: string, to: string, actorId: string | null = 'sam') => at(minute, `${from}>${to}`, 'STAGE_CHANGE', actorId, { from, to });
const told = (moments: ReturnType<typeof storyMoments<Line>>) => moments.map((m) => [m.entry.id, ...m.files.map((f) => f.id)]);

describe('what happened, with the files that belong to it', () => {
  it('files go with what the same person did around them', () => {
    const entries = [at(62, 'archived', 'CONTRACT'), at(62, 'signed.jpg', 'DOCUMENT'), at(50, 'letter', 'EMAIL_IN', null), at(31, 'proposal.pdf', 'DOCUMENT'), at(30, 'sent', 'QUOTE')];
    expect(told(storyMoments(entries))).toEqual([['archived', 'signed.jpg'], ['letter'], ['sent', 'proposal.pdf']]);
  });

  it('files that came by themselves are one moment while the same person filed them one after the other', () => {
    const entries = [at(100, 'c.jpg', 'DOCUMENT'), at(95, 'b.jpg', 'DOCUMENT'), at(90, 'a.jpg', 'DOCUMENT'), at(60, 'other.pdf', 'DOCUMENT', 'olly'), at(20, 'note', 'NOTE')];
    expect(told(storyMoments(entries))).toEqual([['c.jpg', 'b.jpg', 'a.jpg'], ['other.pdf'], ['note']]);
  });
});

describe('the steps an order went through', () => {
  it('a line for each, the latest first, and what moved the order on is the first thing of the step it led to', () => {
    const entries = [
      at(200, 'answer', 'EMAIL_IN', null),
      moved(120, 'DESIGN', 'PROPOSAL_SENT'),
      at(120, 'proposal.pdf', 'DOCUMENT'),
      at(120, 'sent', 'QUOTE'),
      at(90, 'from the design tool', 'QUOTE', null),
      moved(60, 'FOLLOW_UP', 'DESIGN'),
      at(60, 'wants a proposal', 'FOLLOW_UP'),
      at(40, 'call', 'CALL'),
      moved(30, 'NEW', 'FOLLOW_UP'),
      at(30, 'opened', 'ASSIGNMENT'),
      at(0, 'enquiry', 'LEAD', null),
    ];
    const steps = storySteps(entries);
    expect(steps.map((s) => s.stage)).toEqual(['PROPOSAL_SENT', 'DESIGN', 'FOLLOW_UP', 'NEW']);
    expect(steps.map((s) => told(s.moments))).toEqual([[['answer'], ['sent', 'proposal.pdf']], [['from the design tool'], ['wants a proposal']], [['call'], ['opened']], [['enquiry']]]);
    expect(steps.map((s) => s.since.getTime() - DAY)).toEqual([120, 60, 30, 0].map((m) => m * 60_000));
  });

  it('a step the order only passed through is left out, and the one it is at never is', () => {
    const entries = [moved(61, 'PROPOSAL_SENT', 'DEPOSIT_PAID', 'olly'), moved(60, 'DESIGN', 'PROPOSAL_SENT'), at(60, 'sent', 'QUOTE'), moved(59, 'FOLLOW_UP', 'DESIGN'), at(10, 'call', 'CALL')];
    expect(storySteps(entries).map((s) => [s.stage, told(s.moments)])).toEqual([
      ['DEPOSIT_PAID', []],
      ['PROPOSAL_SENT', [['sent']]],
      ['FOLLOW_UP', [['call']]],
    ]);
  });

  it('a lead nobody has opened has one step, and an unknown stage does not cut the story', () => {
    expect(storySteps([at(5, 'note', 'NOTE'), at(0, 'enquiry', 'LEAD', null)]).map((s) => [s.stage, told(s.moments)])).toEqual([['NEW', [['note'], ['enquiry']]]]);
    expect(storySteps([moved(5, 'NEW', 'QUOTED'), at(0, 'enquiry', 'LEAD', null)]).map((s) => s.stage)).toEqual(['NEW']);
    expect(storySteps([])).toEqual([]);
  });
});
