import { useEffect, useState } from 'react';
import type { Session } from '@billboard/schema';
import { loadSession } from './api.ts';
import { Admin } from './Admin.tsx';
import { App } from './App.tsx';
import { Login } from './Login.tsx';

/** Asks for a login where there is one. The local service has none. */
export function Root() {
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    loadSession().then(setSession, (error: Error) => setProblem(`Studio could not start: ${error.message}`));
    const onSignedOut = () => setSignedOut(true);
    addEventListener('billboard:signed-out', onSignedOut);
    return () => removeEventListener('billboard:signed-out', onSignedOut);
  }, []);

  if (problem) return <p className="notice" role="alert">{problem}</p>;
  if (!session) return null;
  if (session.mode === 'local') return <App />;
  const { username } = session;
  const onSignedIn = (next: Session) => {
    // Someone else must not carry on with, and save, the previous person's slides.
    if (username && !(next.mode === 'central' && next.username === username)) return location.reload();
    setSession(next);
    setSignedOut(false);
  };
  return (
    <>
      {username && (session.admin ? <Admin username={username} /> : <App username={username} />)}
      {/* On top of Studio when a session runs out, so unsaved work stays. */}
      {(!username || signedOut) && <Login again={Boolean(username)} onSignedIn={onSignedIn} />}
    </>
  );
}
