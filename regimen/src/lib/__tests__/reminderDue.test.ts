// Email reminders (supabase/functions/reminder-emails/due.ts): when each reminder is due, in the person's time zone.
import { type Candidate, due, localNow, pushOnly, reminderMinute } from '../../../supabase/functions/reminder-emails/due';

const base: Candidate = {
  user_id: 'u', email: 'a@b.c', time_zone: 'America/Regina', training_days: [0, 2, 4], workout_time: '17:30', day_times: null,
  quiet_start: '22:30', quiet_end: '06:30', start_date: '2026-12-06', reminder_id: 'r4', type: 'Progress check-in', time: '08:00', freq: 'Weekly · Sun', channel: 'Push + email',
};
// Regina is UTC−6 all year. Sun 20 Dec 2026, 08:10 in Regina = 14:10 UTC
const sun0810 = new Date('2026-12-20T14:10:00Z');

test('local time, date and weekday come from the time zone (Monday = 0)', () => {
  expect(localNow('America/Regina', sun0810)).toEqual({ date: '2026-12-20', minutes: 8 * 60 + 10, weekday: 6 });
  expect(localNow('America/Toronto', sun0810)).toEqual({ date: '2026-12-20', minutes: 9 * 60 + 10, weekday: 6 });
  expect(localNow('Not/AZone', sun0810).date).toBe(localNow('America/Edmonton', sun0810).date); // unknown zone falls back to Edmonton
});

test('a weekly reminder is due on its day, from its time until 90 minutes later', () => {
  expect(due(base, sun0810)).toEqual({ due: true, localDate: '2026-12-20' });
  expect(due(base, new Date('2026-12-20T13:55:00Z')).due).toBe(false); // 07:55, too early
  expect(due(base, new Date('2026-12-20T15:35:00Z')).due).toBe(false); // 09:35, window passed
  expect(due(base, new Date('2026-12-21T14:10:00Z')).due).toBe(false); // Monday
  // 13:10 UTC is 07:10 in Regina (not yet) but 08:10 in Toronto (due): each person gets it at their own 8:00.
  expect(due(base, new Date('2026-12-20T13:10:00Z')).due).toBe(false);
  expect(due({ ...base, time_zone: 'America/Toronto' }, new Date('2026-12-20T13:10:00Z')).due).toBe(true);
});

test('every 2 weeks counts from the start date', () => {
  const c = { ...base, freq: 'Every 2 weeks · Sun' };
  expect(due(c, sun0810).due).toBe(true); // 14 days after Dec 6
  expect(due(c, new Date('2026-12-13T14:10:00Z')).due).toBe(false); // 7 days after
});

test('training-day reminders follow the training days and that day\'s workout time', () => {
  const c = { ...base, type: 'Start workout', freq: 'Training days', time: '17:30' };
  const monAt1735 = new Date('2026-12-21T23:35:00Z'); // Mon 21 Dec 17:35 Regina
  expect(due(c, monAt1735).due).toBe(true);
  expect(due(c, new Date('2026-12-22T23:35:00Z')).due).toBe(false); // Tuesday: not a training day
  expect(reminderMinute({ ...c, day_times: { '0': '06:00' } }, 0)).toBe(6 * 60); // Monday workout moved to 6 am
});

test('quiet hours and push-only reminders are never emailed', () => {
  expect(due({ ...base, freq: 'Daily', time: '23:00' }, new Date('2026-12-21T05:10:00Z')).due).toBe(false); // 23:10, quiet
  expect(pushOnly('Every 2 h, 10:00–18:00')).toBe(true);
  expect(pushOnly('When missed')).toBe(true);
  expect(due({ ...base, freq: 'When missed' }, sun0810).due).toBe(false);
});
