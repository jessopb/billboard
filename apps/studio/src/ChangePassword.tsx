import { useEffect, useRef, useState, type FormEvent } from 'react';
import { changePassword } from './api.ts';

/** Someone changing their own password. `required` after getting one from an administrator. */
export function ChangePassword({ required, onClose, onChanged }: { required: boolean; onClose(): void; onChanged(): Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => dialog.current!.showModal(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = String(form.get('next'));
    if (next !== form.get('repeat')) return setProblem('The two new passwords are different.');
    setBusy(true);
    setProblem('');
    try {
      await changePassword(String(form.get('current')), next);
      await onChanged();
      onClose();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };
  return (
    <dialog ref={dialog} className="login" aria-label="Change password" onCancel={(event) => required && event.preventDefault()} onClose={onClose}>
      <form onSubmit={submit}>
        <h1>{required ? 'Choose your own password' : 'Change password'}</h1>
        <p>{required ? 'The one you were given only works for this step.' : 'You will be signed out everywhere else.'}</p>
        <label>Current password<input name="current" type="password" autoComplete="current-password" maxLength={200} required autoFocus /></label>
        <label>New password, at least 10 characters<input name="next" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
        <label>New password again<input name="repeat" type="password" autoComplete="new-password" maxLength={200} required /></label>
        {problem && <p role="alert">{problem}</p>}
        <button className="primary" disabled={busy}>Change password</button>
        {!required && <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>}
      </form>
    </dialog>
  );
}
