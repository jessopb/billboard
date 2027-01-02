import { CopyText } from './CopyText.tsx';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { CustomerDetails, CustomerStatus, NewLogin } from '@billboard/schema';
import { STATUS, usedOf } from './Admin.tsx';
import { changeCustomer, loadCustomer, resetPassword } from './api.ts';
import { inMB, MB } from './format.ts';
import { dateFormat, statusOf } from './screenStatus.ts';

/** What to pass on to the customer. The password can't be looked up again. */
export function Handoff({ login }: { login: NewLogin }) {
  return (
    <div className="setup" role="group" aria-label={`Login for ${login.username}`}>
      <p>Give this to the customer. The password is not shown again, and has to be changed at the next sign-in.</p>
      <CopyText label="Login" text={`${location.origin}/login\nUsername: ${login.username}\nPassword: ${login.password}`} />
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
  const [saved, setSaved] = useState(false);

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
    // Once: every customer gets a panel of its own.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (status: CustomerStatus) => run('Not changed', () => changeCustomer(id, { status }));
  const savePlan = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name)).trim();
    const number = (name: string) => (text(name) === '' ? null : Number(text(name)));
    const megabytes = number('storage');
    void run('Not saved', async () => {
      await changeCustomer(id, { plan: text('plan'), maxScreens: number('screens'), maxBytes: megabytes === null ? null : megabytes * MB, renewsOn: text('renews') || null, notes: text('notes') });
      setSaved(true);
    });
  };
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
            <p><span className={`status ${STATUS[customer.status].tone}`}>{STATUS[customer.status].text}</span> · {usedOf(inMB(customer.bytes), customer.maxBytes === null ? null : inMB(customer.maxBytes))} stored</p>
            <div className="group">
              {customer.status === 'active'
                ? <button disabled={busy} onClick={() => confirm(`Suspend "${customer.name}"?\n\n${KEEPS_PLAYING}`) && change('suspended')}>Suspend</button>
                : <button disabled={busy} onClick={() => change('active')}>Reinstate</button>}
              {customer.status !== 'cancelled' && <button disabled={busy} onClick={() => confirm(`Cancel "${customer.name}"?\n\n${KEEPS_PLAYING} Nothing is deleted, and you can reinstate them later.`) && change('cancelled')}>Cancel service</button>}
              <button disabled={busy} onClick={rename}>Rename…</button>
            </div>
            {problem && <p role="alert">{problem}</p>}

            <h3>Plan</h3>
            <form className="plan" aria-label="Plan" onSubmit={savePlan} onChange={() => setSaved(false)}>
              <label>Name of the plan<input name="plan" defaultValue={customer.plan} autoComplete="off" maxLength={60} /></label>
              <label>Renews on<input name="renews" type="date" defaultValue={customer.renewsOn ?? ''} /></label>
              <label>Screens<input name="screens" type="number" min={0} max={200} placeholder="No limit" defaultValue={customer.maxScreens ?? ''} /></label>
              <label>Storage in MB<input name="storage" type="number" min={0} max={10_000_000} placeholder="No limit" defaultValue={customer.maxBytes === null ? '' : customer.maxBytes / MB} /></label>
              <label className="wide">Notes, which the customer never sees<textarea name="notes" rows={2} maxLength={2000} defaultValue={customer.notes} /></label>
              <button disabled={busy}>Save plan</button>
              <p role="status">{saved && 'Saved.'}</p>
            </form>
            <p>The renewal date is a reminder. Nothing is switched off by itself, and lowering a limit never removes anything.</p>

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
