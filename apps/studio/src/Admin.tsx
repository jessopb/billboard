import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { signOut } from './api.ts';

/** What an administrator sees instead of Studio. Managing customers here comes next. */
export function Admin({ username }: { username: string }) {
  const [problem, setProblem] = useState('');
  return (
    <section className="admin">
      <h1>Service administration</h1>
      <p>You are signed in as {username}, an administrator. This login has no slides of its own, and can't open a customer's.</p>
      <p>For now, customers are added on the computer you deploy from:</p>
      <pre>make add-account name=NAME</pre>
      <p>They can then sign in at this address to make their slideshows.</p>
      {problem && <p role="alert">{problem}</p>}
      <button onClick={() => signOut().then(() => location.reload(), (error: Error) => setProblem(error.message))}><LogOut />Sign out</button>
    </section>
  );
}
