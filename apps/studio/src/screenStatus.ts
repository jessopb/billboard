import type { Device } from '@billboard/schema';

export const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function statusOf({ online, lastSeenAt, setupUntil, current, playing, error }: Device): { text: string; tone: string } {
  if (setupUntil) {
    const until = new Date(setupUntil);
    if (until < new Date()) return { text: 'The setup key ran out. Remove this screen and prepare it again.', tone: 'failed' };
    return { text: `Waiting for its first start. The setup key works until ${dateFormat.format(until)}.`, tone: 'busy' };
  }
  if (!lastSeenAt) return { text: 'Connecting…', tone: 'busy' };
  if (!online) return { text: `Offline since ${dateFormat.format(new Date(lastSeenAt))}. It keeps playing what it has.`, tone: 'unsaved' };
  if (error) return { text: `${current ? 'Could not show it' : 'Could not update'}: ${error}`, tone: 'failed' };
  if (!current || playing === 'other') return { text: 'Updating…', tone: 'busy' };
  if (playing === 'nothing') return { text: 'Online, but the Player is not showing anything.', tone: 'failed' };
  return { text: 'Online, up to date', tone: 'done' };
}
