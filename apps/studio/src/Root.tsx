import { useEffect, useState } from 'react';
import type { Session } from '@billboard/schema';
import { loadSession } from './api.ts';
import { Admin } from './Admin.tsx';
import { App } from './App.tsx';
import { ChangePassword } from './ChangePassword.tsx';
import { reload } from './leaving.ts';
import { Login } from './Login.tsx';

/** Asks for a login where there is one. The local service has none. */
export function Root() {
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  const [changing, setChanging] = useState(false);
  /** Nothing loads before this person has a password of their own. Once open, it stays, with any unsaved work. */
  const [open, setOpen] = useState(false);

  const show = (next: Session) => {
    setSession(next);
    if (next.mode === 'central' && next.username && !next.mustChange) setOpen(true);
  };
  useEffect(() => {
    loadSession().then(show, (error: Error) => setProblem(`Studio could not start: ${error.message}`));
    const onSignedOut = () => setSignedOut(true);
    addEventListener('billboard:signed-out', onSignedOut);
    return () => removeEventListener('billboard:signed-out', onSignedOut);
  }, []);

  // The central server has both addresses open this page, whether or not someone is signed in.
  const address = session?.mode === 'central' ? (session.username ? '/manage' : '/login') : null;
  useEffect(() => {
    if (address && location.pathname !== address) history.replaceState(null, '', address);
  }, [address]);

  if (problem) return <p className="notice" role="alert">{problem}</p>;
  if (!session) return null;
  if (session.mode === 'local') return <App />;
  const { username, mustChange } = session;
  const onSignedIn = (next: Session) => {
    // Someone else must not carry on with, and save, the previous person's slides.
    if (username && !(next.mode === 'central' && next.username === username)) return reload();
    show(next);
    setSignedOut(false);
  };
  const onPassword = () => setChanging(true);
  return (
    <>
      {username && open && (session.admin ? <Admin username={username} onPassword={onPassword} /> : <App username={username} onPassword={onPassword} />)}
      {/* On top of Studio when a session runs out, so unsaved work stays. */}
      {!username || signedOut
        ? <Login again={Boolean(username)} onSignedIn={onSignedIn} />
        : (mustChange || changing) && <ChangePassword required={mustChange} onClose={() => setChanging(false)} onChanged={async () => show(await loadSession())} />}
    </>
  );
}
