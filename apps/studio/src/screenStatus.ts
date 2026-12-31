import type { Device } from '@billboard/schema';
import type { Status } from './useTask.ts';

export const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function statusOf({ online, lastSeenAt, setupUntil, current, playing, error }: Device): { text: string; tone: Status['tone'] } {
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

/** Where a published presentation is really showing. Screens that were never started don't count yet. */
export function reachOf(screens: Device[]): Status {
  const tones = screens.filter((screen) => !screen.setupUntil).map((screen) => statusOf(screen).tone);
  const showing = tones.filter((tone) => tone === 'done').length;
  if (!tones.length) return { text: 'Published. No screens yet', tone: 'unsaved' };
  if (showing === tones.length) return { text: showing === 1 ? 'Published. On your screen' : `Published. On all ${showing} screens`, tone: 'done' };
  return { text: `Published. On ${showing} of ${tones.length} ${tones.length === 1 ? 'screen' : 'screens'}`, tone: tones.some((tone) => tone === 'unsaved' || tone === 'failed') ? 'unsaved' : 'busy' };
}
