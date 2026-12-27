import { useEffect, useRef, useState } from 'react';

/** Applies every valid number as it is typed. An empty or too small one goes back on leaving the field. */
export function NumberField({ label, value, min, onChange }: { label: string; value: number; min?: number; onChange(value: number): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    // Never replace what is being typed.
    if (document.activeElement !== input.current) setDraft(String(value));
  }, [value]);
  const type = (text: string) => {
    setDraft(text);
    const number = Math.round(Number(text));
    if (text.trim() !== '' && Number.isFinite(number) && (min === undefined || number >= min)) onChange(number);
  };
  return (
    <label>
      {label}
      <input ref={input} type="number" value={draft} min={min} onChange={(e) => type(e.target.value)} onBlur={() => setDraft(String(value))} />
    </label>
  );
}
