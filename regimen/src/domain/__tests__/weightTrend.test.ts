// The weight trend averages by calendar days, not by the last N weigh-ins, so sparse weigh-ins aren't mixed
// with readings from weeks earlier, and the chart spaces points by date.
import { datePts, weightTrend } from '../misc';

const lb = (n: number) => n / 2.20462;

test('a weigh-in weeks after the last one is not averaged with the old ones', () => {
  const t = weightTrend([{ date: '2026-11-21', kg: lb(113.1) }, { date: '2026-11-22', kg: lb(113.1) }, { date: '2026-12-16', kg: lb(110) }], 7);
  expect(t.map(x => Math.round(x.avg * 2.20462 * 10) / 10)).toEqual([113.1, 113.1, 110]);
  // change since the first weigh-in in the window: −3.1 lb, not "no change"
  expect(Math.round((t[2].avg - t[0].avg) * 2.20462 * 10) / 10).toBe(-3.1);
});

test('weigh-ins within the window are averaged; order and zero readings are handled', () => {
  const t = weightTrend([{ date: '2026-12-03', kg: 70 }, { date: '2026-12-01', kg: 72 }, { date: '2026-12-02', kg: 0 }, { date: '2026-12-09', kg: 68 }], 7);
  expect(t.map(x => x.date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-09']);
  expect(t.map(x => x.avg)).toEqual([72, 71, 69]); // Dec 9's 7-day window (Dec 3–9) holds 70 and 68
});

test('chart points are placed by date', () => {
  const p = datePts([{ date: '2026-12-01', v: 0 }, { date: '2026-12-11', v: 10 }], '2026-12-01', '2026-12-21', 100, 10, 0, 10);
  expect(p).toBe('0.0,10.0 50.0,0.0');
});
