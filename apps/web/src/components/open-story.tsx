'use client';

// Opens every step of the timeline on its card, and folds them again. Each step opens by itself as well.
import { useState } from 'react';
import { t } from '#i18n';
import { buttonClass } from './ui';

export function OpenStory() {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={open}
      className={buttonClass('ghost', 'sm')}
      onClick={(e) => {
        e.currentTarget
          .closest('section')
          ?.querySelectorAll<HTMLDetailsElement>('details[data-story]')
          .forEach((part) => {
            // The latest step stays open.
            part.open = !open || part.dataset.story === 'latest';
          });
        setOpen(!open);
      }}
    >
      {open ? t('Fold|timeline') : t('Show all')}
    </button>
  );
}
