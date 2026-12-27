import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  episodeTitle,
  filterNotes,
  formatDue,
  kindLabel,
  relativeTime,
  sortNotes,
  sourceLabel,
  summarizeStats,
} from '../src/ui/memoryView.js';

const NOW = new Date(2026, 10, 20, 20, 0); // Fri 20 Nov 2026, 20:00 local

test('formatDue', () => {
  assert.equal(formatDue('2026-11-20', NOW), 'today');
  assert.equal(formatDue('2026-11-21', NOW), 'tomorrow');
  assert.equal(formatDue('2026-11-19', NOW), 'yesterday');
  assert.equal(formatDue('2026-11-10', NOW), 'overdue');
  assert.equal(formatDue('2026-11-25', NOW), 'in 5 days');
  assert.match(formatDue('2026-12-05', NOW), /5 Dec/);
  assert.equal(formatDue(null, NOW), '');
  assert.equal(formatDue('nonsense', NOW), '');
});

test('relativeTime', () => {
  const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
  assert.equal(relativeTime(ago(10_000), NOW), 'just now');
  assert.equal(relativeTime(ago(5 * 60_000), NOW), '5 min ago');
  assert.equal(relativeTime(ago(3 * 3_600_000), NOW), '3 h ago');
  assert.equal(relativeTime(ago(30 * 3_600_000), NOW), 'yesterday');
  assert.equal(relativeTime(ago(4 * 86_400_000), NOW), '4 days ago');
  assert.equal(relativeTime('nonsense', NOW), '');
});

test('Labels with fallback', () => {
  assert.equal(kindLabel('moment'), 'Event');
  assert.equal(kindLabel('xyz'), 'xyz');
  assert.equal(sourceLabel('user'), 'you asked');
  assert.equal(sourceLabel(null), 'learned');
  assert.equal(sourceLabel('other'), 'other');
});

test('sortNotes: appointments first by date, then importance, then recency', () => {
  const notes = [
    { id: 1, text: 'a', importance: 1, updated_at: '2026-11-01' },
    { id: 2, text: 'b', importance: 3, updated_at: '2026-10-01' },
    { id: 3, text: 'c', due_at: '2026-12-01', importance: 1 },
    { id: 4, text: 'd', due_at: '2026-11-25', importance: 1 },
    { id: 5, text: 'e', importance: 1, updated_at: '2026-11-10' },
  ];
  assert.deepEqual(
    sortNotes(notes).map((n) => n.id),
    [4, 3, 2, 5, 1],
  );
  assert.equal(notes[0].id, 1); // input stays unchanged
});

test('filterNotes: all words, case-insensitive', () => {
  const notes = [
    { text: 'User plays guitar in a band', kind: 'fact' },
    { text: 'Mia lives in Hamburg', kind: 'person', subject: 'mia' },
  ];
  assert.equal(filterNotes(notes, '').length, 2);
  assert.deepEqual(
    filterNotes(notes, 'GUITAR band').map((n) => n.text),
    ['User plays guitar in a band'],
  );
  assert.deepEqual(
    filterNotes(notes, 'person').map((n) => n.subject),
    ['mia'],
  );
  assert.equal(filterNotes(notes, 'guitar hamburg').length, 0);
});

test('summarizeStats and episodeTitle', () => {
  assert.equal(
    summarizeStats({ active_notes: 12, open_loops: 2, episodes: 4 }),
    '12 notes · 2 upcoming · 4 past sessions',
  );
  assert.equal(summarizeStats({}), '0 notes · 0 past sessions');
  assert.match(episodeTitle({ ended_at: '2026-11-20T21:00:00+00:00', turns: 12 }), /20 Nov · 12 turns/);
  assert.equal(episodeTitle({}), 'Session');
});
