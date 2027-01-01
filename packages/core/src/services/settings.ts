import type { DbOrTx, Prisma } from '@bluven/db';
import { actorId, inTx, type Ctx } from '../context';
import { DEFAULT_FOLLOW_UP_LIMITS, DEFAULT_IDLE_THRESHOLDS, DEFAULT_RETENTION, FOLLOW_UPS_MAX, calendarDaysOf, can, followUpAheadMax, type FollowUpLimits, type IdleThresholds, type RetentionSettings } from '../domain';
import { FieldErrors, ForbiddenError } from '../errors';
import { audit } from './audit';

export interface AppSettings {
  idle: IdleThresholds;
  /** How often a customer is followed up, and when it is time to decide. */
  followUp: FollowUpLimits;
  /** Suggested deposit as a percentage of the quote total when the quote carries no deposit amount. */
  defaultDepositPercent: number;
  /** How long documents are kept after their order ended, and what happens at the end. */
  retention: RetentionSettings;
}

/** What a settings form sends. A part that is left out keeps the value it has. */
export type AppSettingsInput = Omit<AppSettings, 'retention' | 'followUp'> & { retention?: RetentionSettings; followUp?: FollowUpLimits };

export const DEFAULT_SETTINGS: AppSettings = {
  idle: DEFAULT_IDLE_THRESHOLDS,
  followUp: DEFAULT_FOLLOW_UP_LIMITS,
  defaultDepositPercent: 10,
  retention: DEFAULT_RETENTION,
};

const KEY = 'app';

function sanitize(value: unknown): AppSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<AppSettings>;
  const idle = { ...DEFAULT_IDLE_THRESHOLDS, ...(v.idle ?? {}) };
  const pct = typeof v.defaultDepositPercent === 'number' ? v.defaultDepositPercent : DEFAULT_SETTINGS.defaultDepositPercent;
  // Settings saved before a part existed do not carry it: the defaults apply.
  const f = (typeof v.followUp === 'object' && v.followUp !== null ? v.followUp : {}) as Partial<FollowUpLimits>;
  const atLeastOne = (n: number | undefined, otherwise: number): number => (Number.isInteger(n) && n! >= 1 ? n! : otherwise);
  const followUp: FollowUpLimits = {
    firstDays: atLeastOne(f.firstDays, DEFAULT_FOLLOW_UP_LIMITS.firstDays),
    everyDays: atLeastOne(f.everyDays, DEFAULT_FOLLOW_UP_LIMITS.everyDays),
    decideAfter: atLeastOne(f.decideAfter, DEFAULT_FOLLOW_UP_LIMITS.decideAfter),
  };
  const r = (typeof v.retention === 'object' && v.retention !== null ? v.retention : {}) as Partial<RetentionSettings>;
  const retention: RetentionSettings = {
    years: Number.isInteger(r.years) && r.years! >= 1 ? r.years! : DEFAULT_RETENTION.years,
    reminderDays: Number.isInteger(r.reminderDays) && r.reminderDays! >= 1 ? r.reminderDays! : DEFAULT_RETENTION.reminderDays,
    autoDelete: r.autoDelete === true,
  };
  return { idle, followUp, defaultDepositPercent: pct, retention };
}

export async function getSettings(db: DbOrTx): Promise<AppSettings> {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  return sanitize(row?.value);
}

export async function updateSettings(ctx: Ctx, next: AppSettingsInput): Promise<AppSettings> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'admin.settings')) throw new ForbiddenError();
  const errors = new FieldErrors();
  const { remindOwnerDays: a, remindManagerDays: b, returnToPoolDays: c } = next.idle;
  const whole = (n: number) => Number.isInteger(n) && n >= 1 && n <= 365;
  if (!whole(a)) errors.add('remindOwnerDays', 'Enter a whole number of days between 1 and 365.');
  if (!whole(b)) errors.add('remindManagerDays', 'Enter a whole number of days between 1 and 365.');
  if (!whole(c)) errors.add('returnToPoolDays', 'Enter a whole number of days between 1 and 365.');
  if (whole(a) && whole(b) && b <= a) errors.add('remindManagerDays', 'Must be later than the salesperson reminder.');
  if (whole(b) && whole(c) && c <= b) errors.add('returnToPoolDays', 'Must be later than the manager reminder.');
  if (next.followUp) {
    const { firstDays, everyDays, decideAfter } = next.followUp;
    // A follow-up is due before the managers are told that nothing happens on the order, weekends included.
    const most = whole(b) ? followUpAheadMax({ remindManagerDays: b }) : 365;
    for (const [field, days] of [['followUpFirstDays', firstDays], ['followUpEveryDays', everyDays]] as const) {
      if (!Number.isInteger(days) || days < 1) errors.add(field, 'Enter a whole number of working days, at least 1.');
      else if (calendarDaysOf(days) > most) errors.add(field, `With weekends this can take ${calendarDaysOf(days)} days. It has to be less than the ${b} days after which the manager is reminded.`);
    }
    if (!Number.isInteger(decideAfter) || decideAfter < 1 || decideAfter > FOLLOW_UPS_MAX) errors.add('followUpDecideAfter', `Enter a whole number between 1 and ${FOLLOW_UPS_MAX}.`);
  }
  if (!(next.defaultDepositPercent >= 0 && next.defaultDepositPercent <= 100)) {
    errors.add('defaultDepositPercent', 'Enter a percentage between 0 and 100.');
  }
  if (next.retention) {
    const { years, reminderDays, autoDelete } = next.retention;
    const yearsOk = Number.isInteger(years) && years >= 1 && years <= 50;
    if (!yearsOk) errors.add('retentionYears', 'Enter a whole number of years between 1 and 50.');
    if (!whole(reminderDays)) errors.add('retentionReminderDays', 'Enter a whole number of days between 1 and 365.');
    // A reminder that would be due before the order has even ended makes no sense.
    else if (yearsOk && reminderDays >= years * 365) errors.add('retentionReminderDays', 'Must be shorter than the retention period.');
    if (typeof autoDelete !== 'boolean') errors.add('retentionAutoDelete', 'Choose whether to delete automatically.');
  }
  errors.throwIfAny();

  return inTx(ctx.db, async (tx) => {
    const before = await getSettings(tx);
    const saved: AppSettings = {
      idle: { remindOwnerDays: a, remindManagerDays: b, returnToPoolDays: c },
      followUp: next.followUp ? { firstDays: next.followUp.firstDays, everyDays: next.followUp.everyDays, decideAfter: next.followUp.decideAfter } : before.followUp,
      defaultDepositPercent: next.defaultDepositPercent,
      retention: next.retention ? { years: next.retention.years, reminderDays: next.retention.reminderDays, autoDelete: next.retention.autoDelete } : before.retention,
    };
    const value = saved as unknown as Prisma.InputJsonValue;
    await tx.setting.upsert({
      where: { key: KEY },
      create: { key: KEY, value, updatedById: actorId(ctx) },
      update: { value, updatedById: actorId(ctx) },
    });
    await audit(tx, ctx, {
      action: 'settings.update',
      entityType: 'Setting',
      entityId: KEY,
      summary: 'Updated application settings',
      before,
      after: saved,
    });
    return saved;
  });
}
