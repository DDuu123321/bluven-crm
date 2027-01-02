import type { Metadata } from 'next';
import { getDb } from '@bluven/db';
import { pageCompany } from '@bluven/core';
import { Instead } from './parts';

export const metadata: Metadata = { title: { absolute: 'Bluven' } };

/** An address that was replaced, switched off, or never was one. It does not say which. */
export default async function GonePage() {
  return (
    <Instead company={await pageCompany(getDb())} title="This page is no longer in use">
      If you still need it, please call or write to us, and we send you a new link.
    </Instead>
  );
}
