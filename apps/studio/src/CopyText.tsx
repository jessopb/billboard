import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Text to use somewhere else, with a button that copies it. */
export function CopyText({ label, text }: { label: string; text: string }) {
  const box = useRef<HTMLPreElement>(null);
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(''), 3000);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    // Browsers only offer the clipboard over HTTPS and on this computer. Elsewhere, select it for Ctrl+C.
    const copied = await (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => true, () => false);
    if (!copied) getSelection()?.selectAllChildren(box.current!);
    setResult(copied ? 'Copied' : 'Press Ctrl+C');
  };
  return (
    <div className="copy">
      <button aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}>{result === 'Copied' ? <Check /> : <Copy />}<span aria-live="polite">{result || 'Copy'}</span></button>
      <pre ref={box} aria-label={label}>{text}</pre>
    </div>
  );
}
