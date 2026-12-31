import { HelpMenu } from './HelpMenu.tsx';
import { goHome } from './leaving.ts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, LogOut, Plus } from 'lucide-react';
import type { Customer, CustomerStatus, NewLogin } from '@billboard/schema';
import { addCustomer, loadCustomers, signOut } from './api.ts';
import { CustomerPanel, Handoff } from './CustomerPanel.tsx';
import { inMB, renewalOf } from './format.ts';
import { dateFormat } from './screenStatus.ts';

export const STATUS: Record<CustomerStatus, { text: string; tone: string }> = {
  active: { text: 'Active', tone: 'done' },
  suspended: { text: 'Suspended', tone: 'unsaved' },
  cancelled: { text: 'Cancelled', tone: 'failed' },
};
/** What is used, and how much there may be. */
export const usedOf = (used: string, most: string | null) => (most === null ? used : `${used} of ${most}`);

/** What an administrator sees instead of Studio: every customer, but none of their slides. */
export function Admin({ username, onPassword }: { username: string; onPassword(): void }) {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [problem, setProblem] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<CustomerStatus | 'due' | ''>('');
  const [openId, setOpenId] = useState('');
  const [adding, setAdding] = useState(false);

  const refresh = () => loadCustomers().then((list) => {
    setCustomers(list);
    setProblem('');
  }, (error: Error) => setProblem(`The customers could not be loaded: ${error.message}`));
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, []);

  const shown = customers?.filter((customer) => (!status || (status === 'due' ? customer.status !== 'cancelled' && renewalOf(customer.renewsOn).due : customer.status === status)) && customer.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="admin">
      <header>
        <h1>Customers</h1>
        <HelpMenu />
        <button className="quiet" onClick={onPassword}><KeyRound />Change password…</button>
        <button className="quiet" onClick={() => signOut().then(goHome, (error: Error) => setProblem(error.message))}><LogOut />Sign out {username}</button>
      </header>
      <div className="filters">
        <input type="search" aria-label="Search customers" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
        <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
          <option value="">Every status</option>
          {Object.entries(STATUS).map(([value, { text }]) => <option key={value} value={value}>{text}</option>)}
          <option value="due">Renewal due</option>
        </select>
        <button className="primary" onClick={() => setAdding(true)}><Plus />Add customer</button>
      </div>
      {problem && <p role="alert">{problem}</p>}
      {customers?.length === 0 && <p>There are no customers yet.</p>}
      {customers && customers.length > 0 && shown?.length === 0 && <p>No customer matches.</p>}
      {shown && shown.length > 0 && (
        <div className="table">
          <table>
            <thead><tr><th>Name</th><th>Status</th><th>Plan</th><th>Renews</th><th>Screens</th><th>Storage</th><th>Last sign-in</th></tr></thead>
            <tbody>
              {shown.map((customer) => (
                <tr key={customer.id}>
                  <td><button className="quiet" onClick={() => setOpenId(customer.id)}>{customer.name}</button></td>
                  <td><span className={`status ${STATUS[customer.status].tone}`}>{STATUS[customer.status].text}</span></td>
                  <td>{customer.plan}</td>
                  <td><Renewal customer={customer} /></td>
                  <td>{usedOf(String(customer.screens), customer.maxScreens === null ? null : String(customer.maxScreens))}{customer.screens > 0 && `, ${customer.online} online`}</td>
                  <td>{usedOf(inMB(customer.bytes), customer.maxBytes === null ? null : inMB(customer.maxBytes))}</td>
                  <td>{customer.lastSignInAt ? dateFormat.format(new Date(customer.lastSignInAt)) : 'Not yet'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <AddCustomer onClose={() => setAdding(false)} onAdded={refresh} />}
      {openId && <CustomerPanel key={openId} id={openId} onClose={() => setOpenId('')} onChanged={refresh} />}
    </div>
  );
}

function Renewal({ customer: { renewsOn, status } }: { customer: Customer }) {
  const { text, tone } = renewalOf(renewsOn);
  return <span className={`status ${status === 'cancelled' ? '' : tone}`}>{renewsOn ? text : ''}</span>;
}

function AddCustomer({ onClose, onAdded }: { onClose(): void; onAdded(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [login, setLogin] = useState<NewLogin | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => dialog.current!.showModal(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setProblem('');
    try {
      setLogin(await addCustomer(String(form.get('name')), String(form.get('username'))));
      onAdded();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog ref={dialog} className="login" aria-label="Add customer" onClose={onClose}>
      {login ? (
        <div className="stack">
          <h1>Customer added</h1>
          <Handoff login={login} />
          <button className="primary" onClick={() => dialog.current?.close()}>Done</button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <h1>Add customer</h1>
          <label>Name of the business<input name="name" autoComplete="off" maxLength={80} required autoFocus /></label>
          <label>Username to sign in with<input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} required /></label>
          <p>A password is made up for them, and they choose their own when they first sign in.</p>
          {problem && <p role="alert">{problem}</p>}
          <button className="primary" disabled={busy}>Add customer</button>
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        </form>
      )}
    </dialog>
  );
}
