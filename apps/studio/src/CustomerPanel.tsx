import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { CustomerDetails, CustomerStatus, NewLogin } from '@billboard/schema';
import { inMB, STATUS } from './Admin.tsx';
import { changeCustomer, loadCustomer, resetPassword } from './api.ts';
import { dateFormat, statusOf } from './screenStatus.ts';

/** What to pass on to the customer. The password can't be looked up again. */
export function Handoff({ login }: { login: NewLogin }) {
  return (
    <div className="setup" role="group" aria-label={`Login for ${login.username}`}>
      <p>Give this to the customer. The password is not shown again, and has to be changed at the next sign-in.</p>
      <pre>{`${location.origin}\nUsername: ${login.username}\nPassword: ${login.password}`}</pre>
    </div>
  );
}

const KEEPS_PLAYING = 'They are signed out, and can\'t sign in or publish. Their screens keep playing what they have.';

export function CustomerPanel({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [customer, setCustomer] = useState<CustomerDetails | null>(null);
  const [login, setLogin] = useState<NewLogin | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = () => loadCustomer(id).then(setCustomer);
  const run = async (failed: string, action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem('');
    try {
      await action();
      await refresh();
      onChanged();
    } catch (error) {
      setProblem(`${failed}: ${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    dialog.current!.showModal();
    refresh().catch((error: Error) => setProblem(`The customer could not be loaded: ${error.message}`));
    const timer = setInterval(() => refresh().catch(() => {}), 10_000);
    return () => clearInterval(timer);
  }, []);

  const change = (status: CustomerStatus) => run('Not changed', () => changeCustomer(id, { status }));
  const rename = () => {
    const name = prompt('Name of the business', customer!.name)?.trim();
    if (name) void run('Not renamed', () => changeCustomer(id, { name }));
  };
  return (
    <dialog ref={dialog} className="gallery screens customer" aria-label="Customer" onClose={onClose}>
      <div>
        <div className="heading">
          <h2>{customer?.name}</h2>
          <button className="quiet icon" aria-label="Close" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        {customer && (
          <>
            <p><span className={`status ${STATUS[customer.status].tone}`}>{STATUS[customer.status].text}</span> · {inMB(customer.bytes)} stored</p>
            <div className="group">
              {customer.status === 'active'
                ? <button disabled={busy} onClick={() => confirm(`Suspend "${customer.name}"?\n\n${KEEPS_PLAYING}`) && change('suspended')}>Suspend</button>
                : <button disabled={busy} onClick={() => change('active')}>Reinstate</button>}
              {customer.status !== 'cancelled' && <button disabled={busy} onClick={() => confirm(`Cancel "${customer.name}"?\n\n${KEEPS_PLAYING} Nothing is deleted, and you can reinstate them later.`) && change('cancelled')}>Cancel service</button>}
              <button disabled={busy} onClick={rename}>Rename…</button>
            </div>
            {problem && <p role="alert">{problem}</p>}

            <h3>Logins</h3>
            <ul aria-label="Logins">
              {customer.users.map(({ username, lastSignInAt, mustChange }) => (
                <li key={username}>
                  <div>
                    <strong>{username}</strong>
                    <p>{lastSignInAt ? `Last signed in ${dateFormat.format(new Date(lastSignInAt))}` : 'Has not signed in yet'}{mustChange && '. Still has to choose a password'}.</p>
                  </div>
                  <button disabled={busy} onClick={() => confirm(`Reset the password of "${username}"? They are signed out everywhere, and the old one stops working.`) && run('Not reset', async () => setLogin(await resetPassword(id, username)))}>Reset password</button>
                </li>
              ))}
            </ul>
            {login && <Handoff login={login} />}

            <h3>Screens</h3>
            {customer.devices.length === 0 && <p>No screens yet.</p>}
            <ul aria-label="Screens">
              {customer.devices.map((device) => {
                const { text, tone } = statusOf(device);
                const paused = customer.status !== 'active' && device.online && !device.error;
                return (
                  <li key={device.id}>
                    <div>
                      <strong>{device.name}</strong>
                      <p className={`status ${paused ? 'unsaved' : tone}`}>{paused ? 'Online, playing what it has. Updates are paused.' : text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>

            <h3>History</h3>
            <ul aria-label="History" className="history">
              {customer.log.map(({ at, actor, action, username }, index) => <li key={index}><p>{dateFormat.format(new Date(at))}: {actor} {action} ({username})</p></li>)}
            </ul>
          </>
        )}
        {!customer && problem && <p role="alert">{problem}</p>}
      </div>
    </dialog>
  );
}
