import { useEffect, useState } from 'react';

/** Applies on Enter or when leaving the field, so half-typed numbers never take effect. */
export function NumberField({ label, value, min, onCommit }: { label: string; value: number; min?: number; onCommit(value: number): void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const number = Math.round(Number(draft));
    if (draft.trim() === '' || !Number.isFinite(number) || (min !== undefined && number < min)) setDraft(String(value));
    else if (number !== value) onCommit(number);
  };
  return (
    <label>
      {label}
      <input type="number" value={draft} min={min} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </label>
  );
}
