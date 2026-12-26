import Image from 'next/image';
import type { ReactNode } from 'react';
import { t } from '#i18n';
import { LanguageSwitch } from '@/components/language-switch';

/** The logo on a white tile, so its blue holds up on the dark panel as well as on a light page. */
function Mark({ size }: { size: number }) {
  return (
    <span className="inline-flex items-center justify-center rounded-xl bg-white shadow-lg ring-1 ring-black/5" style={{ width: size + 16, height: size + 16 }}>
      <Image src="/brand/bluven-mark.png" alt="" width={size} height={size} priority unoptimized />
    </span>
  );
}

/** The page somebody sees before they are signed in: the brand on one side, what they came to do on the other. */
export function SignInFrame({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <main className="grid min-h-screen bg-surface lg:grid-cols-2">
      {/* The brand panel keeps Bluven's navy in both themes. */}
      <section
        aria-hidden
        className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12"
        style={{ background: 'linear-gradient(160deg, #0b2a4f 0%, #0a1828 55%, #07111e 100%)' }}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(420px circle at 92% 4%, rgb(254 198 31 / 0.13), transparent 65%), radial-gradient(640px circle at 0% 100%, rgb(36 104 178 / 0.35), transparent 60%)',
          }}
        />
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage: 'linear-gradient(rgb(255 255 255 / 0.04) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / 0.04) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(ellipse at 30% 40%, black 20%, transparent 75%)',
          }}
        />
        <div className="relative flex items-center gap-3">
          <Mark size={30} />
          <span className="text-lg font-semibold tracking-[-0.01em] text-white">
            Bluven <span className="font-medium text-white/50">CRM</span>
          </span>
        </div>
        <div className="relative max-w-md">
          <p className="text-xs font-semibold tracking-[0.18em] text-[#fec61f] uppercase">Bluven Energy</p>
          <p className="mt-4 text-[34px] leading-[1.15] font-semibold tracking-[-0.02em] text-white">{t('From the first enquiry to the final payment.')}</p>
          <p className="mt-4 text-[15px] leading-relaxed text-white/60">{t('Leads, quotes, handoffs and installs for the whole team, in one place.')}</p>
        </div>
        <p className="relative text-xs text-white/40">{t('Solar and battery installations across Australia')}</p>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8">
            <span className="mb-6 inline-flex lg:hidden">
              <Mark size={30} />
            </span>
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-900">{title}</h1>
            {lead && <p className="mt-1.5 text-sm text-slate-500">{lead}</p>}
          </div>
          {children}
          <div className="mt-8 border-t border-slate-100 pt-5">
            <LanguageSwitch bare />
          </div>
        </div>
      </section>
    </main>
  );
}
