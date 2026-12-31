import { expect, test } from 'vitest';
import type { Device } from '@billboard/schema';
import { reachOf } from '../../apps/studio/src/screenStatus.ts';

const screen = (changes: Partial<Device> = {}): Device => ({
  id: '00000000-0000-4000-8000-000000000000', name: 'Window', online: true, lastSeenAt: '2026-12-30T12:00:00.000Z', setupUntil: null, current: true, playing: 'current', error: null, ...changes,
});
const prepared = screen({ online: false, lastSeenAt: null, setupUntil: '2099-01-01T00:00:00.000Z', current: false, playing: 'nothing' });

test('says where a published presentation is really showing', () => {
  const offline = screen({ online: false });
  const updating = screen({ current: false, playing: 'other' });
  for (const [screens, text, tone] of [
    [[], 'Published. No screens yet', 'unsaved'],
    [[prepared], 'Published. No screens yet', 'unsaved'],
    [[screen(), prepared], 'Published. On your screen', 'done'],
    [[screen(), screen()], 'Published. On all 2 screens', 'done'],
    [[updating], 'Published. On 0 of 1 screen', 'busy'],
    [[screen(), updating], 'Published. On 1 of 2 screens', 'busy'],
    [[screen(), offline], 'Published. On 1 of 2 screens', 'unsaved'],
    [[updating, screen({ error: 'No space' })], 'Published. On 0 of 2 screens', 'unsaved'],
  ] as const) expect(reachOf([...screens])).toEqual({ text, tone });
});
