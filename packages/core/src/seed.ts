// Prepares a database for use: reference data plus the first admin account. Also where an
// administrator who is locked out is given a temporary password from the settings.
// Run with `pnpm db:seed`. Safe to run again at any time.
import { getDb, loadRootEnv } from '@bluven/db';
import { describeAdminRecovery, ensureFirstAdmin, recoverAdmin } from './services/auth';
import { ensureReferenceData } from './services/reference';

async function main(): Promise<void> {
  loadRootEnv();
  const db = getDb();
  await ensureReferenceData(db);
  console.log('Reference data is in place (document types, lost reasons, lead sources).');

  const email = process.env.SEED_ADMIN_EMAIL?.trim();
  const password = process.env.SEED_ADMIN_PASSWORD ?? '';
  if (!email) {
    console.log('SEED_ADMIN_EMAIL is not set: no admin account was created.');
  } else {
    const outcome = await ensureFirstAdmin(db, { email, name: process.env.SEED_ADMIN_NAME ?? 'Admin', password });
    console.log(
      outcome === 'created'
        ? `Created the first admin account: ${email}. You will be asked to choose a new password at first sign-in.`
        : 'Users already exist: no admin account was created.',
    );
  }

  // An administrator who is locked out, with nobody left to reset the password in the application,
  // is let in again from the settings. Whatever is wrong with the values is said and passed over:
  // it must not keep the CRM from starting.
  const resetEmail = process.env.RESET_ADMIN_EMAIL?.trim();
  if (resetEmail) {
    try {
      console.log(describeAdminRecovery(await recoverAdmin(db, { email: resetEmail, password: process.env.RESET_ADMIN_PASSWORD ?? '' })));
    } catch (e) {
      console.error('RESET_ADMIN_EMAIL: the password could not be set.', e instanceof Error ? e.message : e);
    }
  } else if (process.env.RESET_ADMIN_PASSWORD) {
    console.log('RESET_ADMIN_PASSWORD is set without RESET_ADMIN_EMAIL: no password was changed.');
  }
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
