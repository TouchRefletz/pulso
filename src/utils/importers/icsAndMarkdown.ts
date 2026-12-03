import type { ColorTheme, RecurrenceRule, TaskNode } from '../../types';
import { COLOR_THEMES, getTaskProgress } from '../models';
import { addDays, addHours, diffMinutes, toLocalDateTime, toLocalISODate } from '../time';

function parseIcsDate(raw: string): string | null {
  const clean = raw.trim().replace(/Z$/, '');
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, hh, mm] = m;
  return `${y}-${mo}-${d}T${hh ?? '09'}:${mm ?? '00'}`;
}

function parseIcsRrule(raw: string): RecurrenceRule | undefined {
  const up = raw.toUpperCase();
  if (!up) return undefined;
  if (up.includes('FREQ=DAILY')) {
    const m = up.match(/INTERVAL=(\d+)/);
    return m && Number(m[1]) > 1 ? { freq: 'interval', interval: Number(m[1]) } : { freq: 'daily' };
  }
  if (up.includes('FREQ=WEEKLY')) {
    const byDay = up.match(/BYDAY=([A-Z,]+)/);
    const map: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    if (byDay) {
      const days = byDay[1]
        .split(',')
        .map((x) => map[x])
        .filter((n) => n !== undefined)
        .sort();
      if (days.length > 0) return { freq: 'weekly_days', daysOfWeek: days };
    }
    return { freq: 'weekly_days', daysOfWeek: [1] };
  }
  if (up.includes('FREQ=MONTHLY')) return { freq: 'monthly', dayOfMonth: 1 };
  return undefined;
}

export function parseIcsCalendar(rawIcs: string, now: Date = new Date()): TaskNode[] {
  // Unfold RFC 5545 folded lines
  const unfolded = rawIcs.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const nodes: TaskNode[] = [];
  let inBlock: 'VEVENT' | 'VTODO' | null = null;
  let current: Record<string, string> = {};
  const colors: ColorTheme[] = ['blue', 'indigo', 'cyan', 'violet', 'emerald', 'amber', 'rose'];

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inBlock = 'VEVENT';
      current = {};
      continue;
    }
    if (line === 'BEGIN:VTODO') {
      inBlock = 'VTODO';
      current = {};
      continue;
    }
    if (line === 'END:VEVENT' || line === 'END:VTODO') {
      if (inBlock && current.SUMMARY) {
        const startAt =
          parseIcsDate(current.DTSTART || current.DUE || '') ?? `${toLocalISODate(now)}T09:00`;
        let endAt = parseIcsDate(current.DTEND || current.DUE || '') ?? addHours(startAt, 2);
        if (endAt <= startAt) endAt = addHours(startAt, 2);
        const rec = parseIcsRrule(current.RRULE || '');
        const kind = rec ? 'continuous' : 'deadline';
        const uid = current.UID || `${current.SUMMARY}-${startAt}`;
        const done = current.STATUS?.toUpperCase() === 'COMPLETED';
        nodes.push({
          id: `ics-${Date.now()}-${nodes.length}`,
          externalId: `ics:${uid}`,
          title: current.SUMMARY.replace(/\\n/g, ' ').replace(/\\,/g, ','),
          notes: (current.DESCRIPTION || '').replace(/\\n/g, '\n').replace(/\\,/g, ','),
          color: colors[nodes.length % colors.length],
          pattern: kind === 'continuous' ? 'dots' : 'stars',
          urgencyModel: kind === 'continuous' ? 'linear' : 'hyperbolic',
          mode: 'checklist',
          kind,
          done,
          status: done ? 'done' : 'todo',
          priority: 3,
          recurrence: rec,
          startAt,
          endAt: kind === 'continuous' && endAt <= addHours(startAt, 24) ? addDays(startAt, 21) : endAt,
          space: 'Calendário',
          children: [],
        });
      }
      inBlock = null;
      continue;
    }
    if (!inBlock) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const keyPart = line.slice(0, colonIdx).split(';')[0].toUpperCase();
    const valPart = line.slice(colonIdx + 1);
    current[keyPart] = valPart;
  }
  return nodes;
}

export function exportTasksToIcs(tasks: TaskNode[]): string {
  const fmt = (dt: string) => `${dt.replace(/[-:]/g, '')}00`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Pulso//Timeline Planner//PT-BR',
  ];
  for (const t of tasks) {
    if (t.inbox || t.archived) continue;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${t.id}@pulso.app`);
    lines.push(`DTSTART:${fmt(t.startAt)}`);
    lines.push(`DTEND:${fmt(t.endAt)}`);
    lines.push(`SUMMARY:${t.title.replace(/\n/g, ' ')}`);
    if (t.notes) lines.push(`DESCRIPTION:${t.notes.replace(/\n/g, '\\n')}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function parseMarkdownChecklistPaste(
  rawMd: string,
  rootTitle: string = 'Importado de Notas',
  now: Date = new Date()
): TaskNode {
  const startBase = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0, 0);
  const startAt = toLocalDateTime(startBase);
  const lines = rawMd.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const children: TaskNode[] = [];

  lines.forEach((line, idx) => {
    const m = line.match(/^\s*(?:[-*]|\d+\.)\s*(?:\[( |x|X)\]\s*)?(.+)$/);
    const title = (m ? m[2] : line.trim()).trim();
    const done = Boolean(m && m[1] && m[1].toLowerCase() === 'x');
    if (!title) return;
    const itemStart = addDays(startAt, idx);
    children.push({
      id: `md-${Date.now()}-${idx}`,
      title,
      notes: '',
      color: 'indigo',
      pattern: 'stars',
      urgencyModel: 'linear',
      mode: 'checklist',
      kind: 'deadline',
      done,
      startAt: itemStart,
      endAt: addHours(itemStart, 8),
      children: [],
    });
  });

  const endAt = children.length > 0 ? children[children.length - 1].endAt : addDays(startAt, 3);
  return {
    id: `md-root-${Date.now()}`,
    title: rootTitle.trim() || 'Bloco importado',
    notes: '',
    color: 'indigo',
    pattern: 'stars',
    urgencyModel: 'hyperbolic',
    mode: 'checklist',
    kind: 'deadline',
    done: false,
    expanded: children.length > 0,
    startAt,
    endAt,
    children,
  };
}

export function exportTasksToMarkdown(tasks: TaskNode[]): string {
  const out: string[] = ['# Pulso — Exportação de Timeline', ''];
  const walk = (node: TaskNode, depth: number) => {
    const indent = '  '.repeat(depth);
    const done = getTaskProgress(node) === 100;
    const tagStr = (node.tags ?? []).map((t) => `#${t}`).join(' ');
    const kindBadge = node.kind === 'continuous' ? '*(Contínua)*' : '*(Prazo)*';
    out.push(
      `${indent}- [${done ? 'x' : ' '}] **${node.title}** ${kindBadge} · ${node.startAt} → ${node.endAt}${
        tagStr ? ` ${tagStr}` : ''
      }`
    );
    if (node.notes) {
      out.push(`${indent}  > ${node.notes.replace(/\n/g, ' ')}`);
    }
    for (const c of node.children) walk(c, depth + 1);
  };
  for (const t of tasks) walk(t, 0);
  return out.join('\n');
}

export function generateTimelineSvgSnapshot(tasks: TaskNode[]): string {
  const active = tasks.filter((t) => !t.inbox && !t.archived).slice(0, 18);
  const minMs = active.length
    ? Math.min(...active.map((t) => new Date(t.startAt).getTime()))
    : Date.now();
  const maxMs = active.length
    ? Math.max(...active.map((t) => new Date(t.endAt).getTime()))
    : Date.now() + 7 * 86400000;
  const spanHrs = Math.max(24, (maxMs - minMs) / 3600000);
  const width = 1200;
  const padX = 48;
  const usableW = width - padX * 2;
  const rowH = 54;
  const height = 110 + active.length * rowH;

  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const barsSvg = active
    .map((t, idx) => {
      const startH = Math.max(0, (new Date(t.startAt).getTime() - minMs) / 3600000);
      const durH = Math.max(2, diffMinutes(t.startAt, t.endAt) / 60);
      const x = padX + (startH / spanHrs) * usableW;
      const w = Math.max(40, (durH / spanHrs) * usableW);
      const y = 78 + idx * rowH;
      const swatch = COLOR_THEMES[t.color].swatch;
      const prog = getTaskProgress(t);
      const fillW = Math.round((w * prog) / 100);
      return `
        <g>
          <rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="38" rx="9" fill="${swatch}" fill-opacity="0.24" stroke="${swatch}" stroke-opacity="0.55"/>
          <rect x="${x.toFixed(1)}" y="${y}" width="${fillW.toFixed(1)}" height="38" rx="9" fill="${swatch}" fill-opacity="0.45"/>
          <text x="${(x + 12).toFixed(1)}" y="${y + 23}" fill="#F5F5F7" font-family="Inter, sans-serif" font-size="13" font-weight="600">${esc(t.title)} (${prog}%)</text>
        </g>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#08090D"/>
  <text x="${padX}" y="42" fill="#F5F5F7" font-family="Inter, sans-serif" font-size="20" font-weight="700">Pulso — Snapshot da Timeline</text>
  <text x="${width - padX}" y="42" text-anchor="end" fill="#71717A" font-family="monospace" font-size="12">${active.length} linhas</text>
  ${barsSvg}
</svg>`;
}
