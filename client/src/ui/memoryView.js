// src/ui/memoryView.js
//
// Pure display logic of the memory inspector (no DOM): date/time values, labels,
// sorting and search. Separate from MemoryPanel.js so it can be tested without a browser.

const DAY_MS = 86_400_000;

const KIND_LABELS = { fact: 'Fact', thread: 'Topic', person: 'Person', moment: 'Event' };
const SOURCE_LABELS = {
  user: 'you asked',
  manual: 'added by you',
  notepad: 'from a session',
  llm: 'learned',
};

export const NOTE_KINDS = Object.keys(KIND_LABELS);

export const kindLabel = (kind) => KIND_LABELS[kind] ?? kind ?? '';
export const sourceLabel = (source) => SOURCE_LABELS[source] ?? (source ? String(source) : 'learned');

/** 'YYYY-MM-DD' -> Date at local midnight (or null). */
function parseDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Due date as short text: 'today', 'tomorrow', 'in 6 days', 'Fri 27 Nov', 'overdue'. */
export function formatDue(due, now = new Date()) {
  const day = parseDay(due);
  if (!day) return '';
  const diff = Math.round((day - startOfDay(now)) / DAY_MS);
  if (diff < 0) return diff === -1 ? 'yesterday' : 'overdue';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff < 7) return `in ${diff} days`;
  return day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** ISO timestamp -> 'just now', '5 min ago', 'yesterday', '3 days ago', otherwise date. */
export function relativeTime(iso, now = new Date()) {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return '';
  const seconds = Math.round((now.getTime() - t) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86_400);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Active notes: due dates first (by date), then important/recent. */
export function sortNotes(notes) {
  return [...notes].sort((a, b) => {
    const aDue = a.due_at ? 0 : 1;
    const bDue = b.due_at ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;
    if (a.due_at && b.due_at && a.due_at !== b.due_at) return a.due_at < b.due_at ? -1 : 1;
    if ((b.importance ?? 1) !== (a.importance ?? 1)) return (b.importance ?? 1) - (a.importance ?? 1);
    return String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? ''));
  });
}

/** Simple search over text, kind and subject (all words must be present). */
export function filterNotes(notes, query) {
  const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return notes;
  return notes.filter((n) => {
    const hay = `${n.text} ${kindLabel(n.kind)} ${n.subject ?? ''} ${n.attr ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Summary of the counters for the header line. */
export function summarizeStats(stats = {}) {
  const parts = [`${stats.active_notes ?? 0} notes`];
  if (stats.open_loops) parts.push(`${stats.open_loops} upcoming`);
  parts.push(`${stats.episodes ?? 0} past sessions`);
  return parts.join(' · ');
}

/** Title of a past session: 'Fri 20 Nov · 12 turns'. */
export function episodeTitle(episode) {
  const day = parseDay(String(episode?.ended_at ?? '').slice(0, 10));
  const label = day
    ? day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
    : 'Session';
  return episode?.turns ? `${label} · ${episode.turns} turns` : label;
}
