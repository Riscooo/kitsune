import assert from 'node:assert/strict';
import test from 'node:test';
import { dayKey, lastDays, emptyData, sanitize, addTime, addSearch, addPage, addCount, prune, categoryOf, siteName, summarize, compare, byMonth, shares, axis, CATEGORY_HUE, CATEGORIES, formatDuration } from '../zero/modules/zero-stats.mjs';

// Las estadísticas de Zero (Risco, 9-11): dónde se pasa el tiempo, cuántas búsquedas y en qué se gasta.

test('days are local keys and the last N days end today, across month ends', () => {
  assert.equal(dayKey(new Date(2026, 10, 9, 23, 59)), '2026-11-09');
  assert.deepEqual(lastDays('2026-11-02', 4), ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
  assert.deepEqual(lastDays('2026-11-09', 1), ['2026-11-09']);
});

test('time adds up per site and day; bad sites, negative time and absurd totals are refused', () => {
  const data = emptyData();
  assert.ok(addTime(data, '2026-11-09', 'youtube.com', 5));
  addTime(data, '2026-11-09', 'YouTube.com', 10);
  assert.equal(data.days['2026-11-09'].sites['youtube.com'], 15);
  assert.equal(addTime(data, '2026-11-09', 'javascript:alert(1)', 5), false);
  assert.equal(addTime(data, '2026-11-09', 'github.com', -3), false);
  addTime(data, '2026-11-09', 'github.com', 90000);
  assert.equal(data.days['2026-11-09'].sites['github.com'], 86400);
  addSearch(data, '2026-11-09'); addSearch(data, '2026-11-09'); addPage(data, '2026-11-09');
  assert.equal(data.days['2026-11-09'].searches, 2);
  assert.equal(data.days['2026-11-09'].pages, 1);
});

test('what is read from disk is checked: anything with the wrong shape is dropped, nothing throws', () => {
  for (const value of [null, 3, 'x', { days: 5 }, { days: { 'no-es-un-dia': {} } }]) assert.deepEqual(sanitize(value), emptyData());
  const clean = sanitize({ days: { '2026-11-09': { sites: { 'a.com': 30, 'b c': 5, 'd.com': -1, 'e.com': 'x' }, searches: 3.4, pages: -2 } } });
  assert.deepEqual(clean.days['2026-11-09'], { sites: { 'a.com': 30 }, searches: 3, pages: 0 });
});

test('old days are pruned', () => {
  const data = sanitize({ days: { '2026-01-01': { sites: { 'a.com': 1 } }, '2026-11-09': { sites: { 'b.com': 1 } } } });
  prune(data, '2026-11-09', 90);
  assert.deepEqual(Object.keys(data.days), ['2026-11-09']);
});

test('sites fall into categories by their domain or a parent of it', () => {
  assert.equal(categoryOf('youtube.com'), 'video');
  assert.equal(categoryOf('m.youtube.com'), 'video');
  assert.equal(categoryOf('docs.google.com'), 'study');
  assert.equal(categoryOf('www.instagram.com'), 'social');
  assert.equal(categoryOf('claude.ai'), 'ai');
  assert.equal(categoryOf('ejemplo.org'), 'other');
});

test('the summary of a span sorts sites and categories by time and gives every day, even empty ones', () => {
  const data = emptyData();
  addTime(data, '2026-11-08', 'youtube.com', 600);
  addTime(data, '2026-11-09', 'youtube.com', 300);
  addTime(data, '2026-11-09', 'docs.google.com', 1200);
  addTime(data, '2026-11-09', 'twitch.tv', 100);
  addSearch(data, '2026-11-09'); addSearch(data, '2026-11-08');
  addPage(data, '2026-11-09');
  const today = summarize(data, '2026-11-09', 1);
  assert.equal(today.total, 1600);
  assert.equal(today.searches, 1);
  assert.deepEqual(today.sites.map(s => s.site), ['docs.google.com', 'youtube.com', 'twitch.tv']);
  assert.deepEqual(today.categories.map(c => [c.id, c.seconds]), [['study', 1200], ['video', 400]]);
  const week = summarize(data, '2026-11-09', 7);
  assert.equal(week.days.length, 7);
  assert.deepEqual(week.days.slice(-2).map(d => d.seconds), [600, 1600]);
  assert.equal(week.searches, 2);
  assert.equal(week.sites[0].site, 'docs.google.com');
  assert.equal(week.categories[0].id, 'study');
  assert.equal(week.categories[1].seconds, 1000);
});

test('class platforms keep their whole name and count as study (Risco, 08-12: his campus fell into «Otras»)', () => {
  assert.equal(siteName('campus.digitechfp.com', 'digitechfp.com'), 'campus.digitechfp.com');
  assert.equal(siteName('aulavirtual.educa.madrid.org', 'madrid.org'), 'aulavirtual.educa.madrid.org');
  assert.equal(siteName('www.youtube.com', 'youtube.com'), 'youtube.com');
  assert.equal(siteName('docs.google.com', 'google.com'), 'google.com');
  assert.equal(siteName('www.ejemplo.org'), 'ejemplo.org');
  assert.equal(categoryOf('campus.digitechfp.com'), 'study');
  assert.equal(categoryOf('moodle.uam.es'), 'study');
  assert.equal(categoryOf('digitechfp.com'), 'other');
  assert.equal(categoryOf('campus.com'), 'other');
});

test('every category has a colour, and «En qué» never shows two with the same one', () => {
  for (const { id } of CATEGORIES) if (id !== 'other') assert.ok(CATEGORY_HUE[id], id);
  const list = [['study', 5000], ['ai', 3000], ['search', 1500], ['video', 1200], ['other', 900], ['music', 800], ['shop', 40]].map(([id, seconds]) => ({ id, seconds }));
  const got = shares(list);
  // «search» comparte tono con «ai» (más grande): se va a «Lo demás»; como mucho cuatro con nombre; «Otras», al final.
  assert.deepEqual(got.map(s => s.id), ['study', 'ai', 'video', 'music', 'rest']);
  assert.deepEqual(new Set(got.map(s => s.hue)).size, got.length);
  const rest = got.at(-1);
  assert.deepEqual(rest.folded.map(f => f.id), ['search', 'other', 'shop']);
  assert.equal(rest.seconds, 1500 + 900 + 40);
  assert.ok(Math.abs(got.reduce((a, s) => a + s.share, 0) - 1) < 1e-9);
  // Lo de menos del 3 %, también a «Lo demás»; y sin nada, nada.
  assert.deepEqual(shares([{ id: 'video', seconds: 990 }, { id: 'music', seconds: 10 }]).map(s => s.id), ['video', 'rest']);
  assert.deepEqual(shares([]), []);
});

test('the axis ends on a round time above the highest column, with one to four lines', () => {
  assert.deepEqual(axis(5 * 3600 + 100), { top: 6 * 3600, ticks: [2, 4, 6].map(h => h * 3600) });
  assert.deepEqual(axis(40 * 60).ticks, [900, 1800, 2700]);
  assert.equal(axis(0).top, 900);
  assert.equal(axis(151 * 3600).top, 200 * 3600);
  for (const max of [61, 3599, 7201, 23 * 3600, 400 * 3600]) {
    const { top, ticks } = axis(max);
    assert.ok(top >= max && ticks.length >= 1 && ticks.length <= 4 && ticks.at(-1) === top, String(max));
  }
});

test('today is compared with yesterday up to the same hour, when yesterday was counted by hours', () => {
  const data = emptyData();
  addTime(data, '2026-12-07', 'a.com', 3000, 10);
  addTime(data, '2026-12-07', 'a.com', 3000, 20);
  addTime(data, '2026-12-08', 'a.com', 4500, 11);
  assert.deepEqual(compare(data, '2026-12-08', 1, 12), { antes: 3000, cambio: 0.5 });
  assert.deepEqual(compare(data, '2026-12-08', 1), { antes: 6000, cambio: -0.25 });
});

test('months carry their study time too', () => {
  const data = emptyData();
  addTime(data, '2026-11-30', 'a.com', 600); addCount(data, '2026-11-30', 'estudio', 300);
  addTime(data, '2026-12-01', 'a.com', 900); addCount(data, '2026-12-01', 'estudio', 120);
  addTime(data, '2026-12-02', 'a.com', 60);
  assert.deepEqual(byMonth(summarize(data, '2026-12-02', 3).days), [{ month: '2026-11', seconds: 600, estudio: 300 }, { month: '2026-12', seconds: 960, estudio: 120 }]);
});

test('durations read like people say them', () => {
  assert.equal(formatDuration(20), 'menos de 1 min');
  assert.equal(formatDuration(35 * 60), '35 min');
  assert.equal(formatDuration(2 * 3600 + 5 * 60), '2 h 05 min');
  assert.equal(formatDuration(3 * 3600), '3 h');
  assert.equal(formatDuration(10, (es, en) => en), 'under 1 min');
});
