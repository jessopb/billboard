import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@billboard/schema';
import { loadSession, signIn } from './api.ts';

export function Login({ again, onSignedIn }: { again: boolean; onSignedIn(session: Session): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => dialog.current!.showModal(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setProblem('');
    try {
      await signIn(String(form.get('username')), String(form.get('password')));
      onSignedIn(await loadSession());
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };
  return (
    <dialog ref={dialog} className="login" aria-label="Sign in" onCancel={(event) => event.preventDefault()}>
      <form onSubmit={submit}>
        <h1>Billboard</h1>
        <p>{again ? 'You were signed out. Sign in to carry on; your unsaved changes are still here.' : 'Sign in to continue.'}</p>
        <label>Username<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {problem && <p role="alert">{problem}</p>}
        <button className="primary" disabled={busy}>Sign in</button>
        {!again && <a className="home" href="/">About Billboard</a>}
      </form>
    </dialog>
  );
}
