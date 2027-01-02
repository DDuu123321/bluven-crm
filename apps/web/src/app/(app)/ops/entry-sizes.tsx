'use client';

import { useEffect, useRef, useState } from 'react';
import { likelyWattHours, likelyWatts, unitsToKiloInput } from '@bluven/core/domain';
import { t } from '#i18n';
import { FieldError } from '@/components/client';
import { Input, Label } from '@/components/ui';

type Size = 'watts' | 'power' | 'usable' | 'nominal';

/**
 * How large an entry of the catalogue is: a panel's rated power, an inverter's, a battery's usable
 * size and the size on its label. Shown for the kind chosen in the surrounding form, which it watches together
 * with the name. While a size is empty and the name states one ("440 W", "13.5 kWh"), that one is
 * filled in, for whoever keeps the catalogue to check.
 */
export function EntrySizes({ id, category, name, watts, usableWh, nominalWh }: { id: string; category: string; name: string; watts: number | null; usableWh: number | null; nominalWh: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [entry, setEntry] = useState({ category, name });
  // What somebody typed into a size, which no suggestion replaces.
  const [typed, setTyped] = useState<Partial<Record<Size, string>>>({});

  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const valueOf = (field: string): string => (form.elements.namedItem(field) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
    const read = () => setEntry({ category: valueOf('category'), name: valueOf('name') });
    const onInput = (event: Event) => {
      const field = (event.target as HTMLInputElement | null)?.name;
      if (field === 'category' || field === 'name') read();
    };
    // A form that is put back has its first values only once the event is over.
    const onReset = () => {
      setTyped({});
      setTimeout(read);
    };
    form.addEventListener('input', onInput);
    form.addEventListener('reset', onReset);
    return () => {
      form.removeEventListener('input', onInput);
      form.removeEventListener('reset', onReset);
    };
  }, []);

  const saved: Record<Size, string> = { watts: watts === null ? '' : String(watts), power: unitsToKiloInput(watts), usable: unitsToKiloInput(usableWh), nominal: unitsToKiloInput(nominalWh) };
  const suggested: Record<Size, string> = { watts: String(likelyWatts(entry.name) ?? ''), power: '', usable: unitsToKiloInput(likelyWattHours(entry.name)), nominal: '' };
  const field = (size: Size, label: string, hint: string) => {
    const fromName = typed[size] === undefined && !saved[size] && !!suggested[size];
    return (
      <div>
        <Label htmlFor={`${id}-${size}`} optional>
          {label}
        </Label>
        <Input id={`${id}-${size}`} name={size} inputMode={size === 'watts' ? 'numeric' : 'decimal'} autoComplete="off" value={typed[size] ?? (saved[size] || suggested[size])} onChange={(e) => setTyped((was) => ({ ...was, [size]: e.target.value }))} />
        <p className="mt-1 text-xs text-slate-500">{fromName ? t('Read from the name. Check it against the data sheet.') : hint}</p>
        <FieldError name={size} />
      </div>
    );
  };

  if (entry.category !== 'PANEL' && entry.category !== 'INVERTER' && entry.category !== 'BATTERY') return <div ref={ref} hidden />;
  return (
    <div ref={ref} className="grid gap-3 sm:grid-cols-2">
      {entry.category === 'PANEL' ? (
        field('watts', t('Rated power (W)'), t('Of one panel. Pricing works out the size of a system and its price per watt from it.'))
      ) : entry.category === 'INVERTER' ? (
        field('power', t('Rated power (kW)'), t('What it feeds into the house and the grid, as on its data sheet.'))
      ) : (
        <>
          {field('usable', t('Usable size (kWh)'), t('What one battery can give. Pricing takes the size of the battery from it.'))}
          {field('nominal', t('Size on its label (kWh)'), t('Left empty, it counts as the usable size.'))}
        </>
      )}
    </div>
  );
}
