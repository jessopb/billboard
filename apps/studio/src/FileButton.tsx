import { useRef, type ReactNode } from 'react';

interface Props {
  label: string;
  inputLabel: string;
  accept: string;
  disabled?: boolean;
  className?: string;
  onFile(file: File): void;
  children: ReactNode;
}

/** A button that asks for one file. */
export function FileButton({ label, inputLabel, accept, disabled, className, onFile, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className={className} aria-label={label} disabled={disabled} onClick={() => input.current?.click()}>{children}</button>
      <input
        ref={input}
        type="file"
        hidden
        aria-label={inputLabel}
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Lets the same file be chosen again.
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </>
  );
}
