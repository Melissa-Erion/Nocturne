// When is an email reminder due? Pure functions shared by the edge function (index.ts) and the Jest tests
// (src/lib/__tests__/reminderDue.test.ts). Times are "HH:MM" in the person's own time zone; weekdays are
// Monday = 0 … Sunday = 6, as in the app.

export type Candidate = {
  user_id: string; email: string; time_zone: string | null; training_days: number[] | null; workout_time: string | null;
  day_times: Record<string, string> | null; quiet_start: string | null; quiet_end: string | null; start_date: string | null;
  reminder_id: string; type: string; time: string; freq: string; channel: string;
};

export const DEFAULT_TZ = 'America/Edmonton';
/** A reminder can go out up to this many minutes after its time (the job runs every 15 minutes). */
export const WINDOW_MIN = 90;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const toMin = (t: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Local date, minute of the day and weekday at `now` in `tz` (falls back to Edmonton for an unknown zone). */
export function localNow(tz: string | null, now: Date) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(now);
  } catch {
    return localNow(DEFAULT_TZ, now);
  }
  const get = (t: string) => parts.find(p => p.type === t)?.value || '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday: DAYS.indexOf(get('weekday')) };
}

export function inQuietHours(t: number, start: string | null, end: string | null) {
  const a = toMin(start), b = toMin(end); if (a == null || b == null || a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** Workout reminders follow that day's own workout time, like the app (domain/clock.ts reminderTimeOn). */
export function reminderMinute(c: Candidate, weekday: number) {
  const t = toMin(c.time); if (t == null) return null;
  if (c.type !== 'Start workout' && c.type !== 'Upcoming workout') return t;
  const base = toMin(c.workout_time), day = toMin(c.day_times?.[String(weekday)] || c.workout_time);
  if (base == null || day == null) return t;
  return (((t + day - base) % 1440) + 1440) % 1440;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

/** Reminders that only make sense as a phone notification (several a day, or triggered by an event). */
export const pushOnly = (freq: string) => /Every 2 h|When missed/i.test(freq);

/** Is this reminder due at `now`? Returns its local date (for the once-a-day record) when it is. */
export function due(c: Candidate, now: Date): { due: boolean; localDate: string } {
  const L = localNow(c.time_zone, now); const no = { due: false, localDate: L.date };
  if (pushOnly(c.freq)) return no;
  let dayOk = false;
  const wk = /(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.exec(c.freq);
  if (/^Daily/i.test(c.freq)) dayOk = true;
  else if (/Training days/i.test(c.freq)) dayOk = (c.training_days || []).includes(L.weekday);
  else if (wk) {
    dayOk = DAYS.indexOf(wk[1]) === L.weekday;
    if (dayOk && /2 weeks/i.test(c.freq) && c.start_date) dayOk = Math.floor(daysBetween(c.start_date, L.date) / 7) % 2 === 0;
  }
  if (!dayOk) return no;
  const t = reminderMinute(c, L.weekday); if (t == null) return no;
  if (inQuietHours(t, c.quiet_start, c.quiet_end)) return no;
  const late = L.minutes - t;
  return { due: late >= 0 && late < WINDOW_MIN, localDate: L.date };
}

/** What each reminder email says, and where its button goes in the app. */
export const CONTENT: Record<string, { subject: string; body: string; path: string; cta: string }> = {
  'Upcoming workout': { subject: 'Workout coming up', body: "Your workout is coming up. Today's targets are ready in Regimen.", path: '/app/', cta: "See today's workout" },
  'Start workout': { subject: 'Time to train', body: "It's workout time. Open Regimen to start logging.", path: '/app/', cta: 'Start workout' },
  'Progress check-in': { subject: 'Check-in day', body: "It's check-in day: your weight, measurements and how the week felt. It takes about two minutes.", path: '/app/checkins', cta: 'Do my check-in' },
  'Progress photos': { subject: 'Progress photo day', body: 'Photo day. Same pose, same light, same time as last time.', path: '/app/photos', cta: 'Add photos' },
  'Weight log': { subject: "Log this morning's weight", body: 'A quick weigh-in: after the bathroom, before breakfast.', path: '/app/', cta: 'Log my weight' },
  'Meal prep': { subject: 'Meal prep today', body: 'Meal-prep day. Your cooking amounts are worked out from your meal plan.', path: '/app/prep', cta: 'Open meal prep' },
  'Grocery shopping': { subject: 'Your grocery list is ready', body: 'Your grocery list is built from your meal plan.', path: '/app/grocery', cta: 'Open my grocery list' },
  "Prepare tomorrow's meals": { subject: "Plan tomorrow's meals", body: "Take a minute to check tomorrow's meals.", path: '/app/meals', cta: 'Open meals' },
  Supplements: { subject: 'Supplements', body: 'A reminder to take your supplements.', path: '/app/', cta: 'Open Regimen' },
  'Wind-down routine': { subject: 'Time to wind down', body: 'Time to start winding down for a good night’s sleep.', path: '/app/', cta: 'Open Regimen' },
};
export const contentFor = (type: string) => CONTENT[type] || { subject: type, body: `Reminder: ${type}.`, path: '/app/', cta: 'Open Regimen' };
