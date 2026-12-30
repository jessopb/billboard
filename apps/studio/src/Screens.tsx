import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Screens as ScreenList } from '@billboard/schema';
import { addDevice, loadScreens, prepareDevice, removeDevice } from './api.ts';
import { statusOf } from './screenStatus.ts';

/** The kiosks that show what this account publishes. */
export function Screens({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<ScreenList | null>(null);
  const [prepared, setPrepared] = useState<{ name: string; setupKey: string } | null>(null);
  const screens = list?.screens;
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = () => loadScreens().then(setList);
  const run = async (failed: string, action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setProblem('');
    try {
      await action();
      await refresh();
      return true;
    } catch (error) {
      setProblem(`${failed}: ${(error as Error).message}`);
      return false;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    dialog.current!.showModal();
    void run('The screens could not be loaded', refresh);
    const timer = setInterval(() => refresh().catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, []);

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (await run('Not added', () => addDevice(String(values.get('code')), String(values.get('name'))))) form.reset();
  };

  const prepare = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name'));
    if (await run('Not prepared', async () => setPrepared({ name, setupKey: await prepareDevice(name) }))) form.reset();
  };

  return (
    // A click on the dialog itself is a click outside its content.
    <dialog ref={dialog} className="gallery screens" aria-label="Screens" onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div>
        <div className="heading">
          <h2>Screens</h2>
          <button className="quiet icon" aria-label="Close" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        <p>Every screen here shows what you publish, usually within 10 seconds.</p>
        {screens?.length === 0 && <p>You have no screens yet.</p>}
        <ul>
          {screens?.map((screen) => {
            const { text, tone } = statusOf(screen);
            return (
              <li key={screen.id}>
                <div>
                  <strong>{screen.name}</strong>
                  <p className={`status ${tone}`}>{text}</p>
                </div>
                <button
                  className="quiet icon"
                  disabled={busy}
                  aria-label={`Remove ${screen.name}`}
                  title="Remove this screen"
                  onClick={() => confirm(`Remove "${screen.name}"? It keeps playing what it has, but no longer gets updates.`) && run('Not removed', () => removeDevice(screen.id))}
                >
                  <Trash2 />
                </button>
              </li>
            );
          })}
        </ul>
        {problem && <p role="alert">{problem}</p>}
        {list?.codes && (
          <>
            <h3>Add a screen that shows a code</h3>
            <form aria-label="Add with a code" onSubmit={add}>
              <label>Code shown on the screen<input name="code" placeholder="ABCD-2345" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} required /></label>
              <label>Name<input name="name" placeholder="Front window" autoComplete="off" maxLength={60} required /></label>
              <button disabled={busy}>Add screen</button>
            </form>
          </>
        )}
        <h3>Prepare a kiosk before it is installed</h3>
        <form className="short" aria-label="Prepare a kiosk" onSubmit={prepare}>
          <label>Name<input name="name" placeholder="Counter" autoComplete="off" maxLength={60} required /></label>
          <button disabled={busy}>Get setup key</button>
        </form>
        {prepared && (
          <div className="setup" role="group" aria-label={`Setup key for ${prepared.name}`}>
            <p>On the kiosk for “{prepared.name}”, add these lines to <code>/etc/billboard/billboard.env</code> and restart it. The key works once, and is not shown again.</p>
            <pre>{`BILLBOARD_SERVER=${location.origin}\nBILLBOARD_SETUP_KEY=${prepared.setupKey}`}</pre>
          </div>
        )}
        {list?.installer && (
          <details>
            <summary>Download Kiosk</summary>
            <div className="setup">
              <p>On a 64-bit Intel or AMD computer with Ubuntu Server, connected to the TV and the internet, run:</p>
              <pre aria-label="Install command">{`curl -fsSL ${location.origin}/downloads/install.sh | sudo bash -s -- ${location.origin}`}</pre>
              <p>
                Then restart it with <code>sudo reboot</code>. {list.codes ? 'The TV shows a code. Enter it above to add the screen.' : 'To add the screen, get a setup key above.'}
              </p>
              <p>To update a kiosk later, run <code>sudo /opt/billboard/current/update.sh</code> on it.</p>
              <p>
                To install by hand: <a href="/downloads/billboard-linux-x64.tar.gz">download the release</a>, its <a href="/downloads/billboard-linux-x64.sha256" download>checksum</a> and
                the checksum’s <a href="/downloads/billboard-linux-x64.sha256.sig" download>signature</a>.
              </p>
            </div>
          </details>
        )}
      </div>
    </dialog>
  );
}
