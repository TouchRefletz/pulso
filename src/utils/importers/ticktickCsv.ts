import type { ColorTheme, RecurrenceRule, TaskNode, TaskPriority, TaskStatus } from '../../types';
import { addDays, addHours, toLocalDateTime, toLocalISODate } from '../time';

export interface TickTickImportPreview {
  tasks: TaskNode[];
  stats: {
    totalRows: number;
    deadlineCount: number;
    continuousCount: number;
    subtaskCount: number;
    completedCount: number;
    inboxCount: number;
    lists: string[];
  };
  listColorMap: Record<string, ColorTheme>;
}

const PALETTE_CYCLE: ColorTheme[] = ['indigo', 'violet', 'cyan', 'emerald', 'amber', 'rose', 'blue'];

/** RFC-4180 CSV parser supporting quoted multiline strings and escaped "" quotes. */
export function parseCsvMatrix(raw: string): string[][] {
  const clean = raw.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (clean[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseTickTickDate(raw: string): string | null {
  const val = raw.trim();
  if (!val) return null;
  // Formats seen in TickTick backups: "2026-12-03T14:00:00+0000" or "2026-12-03 14:00:00" or "2026-12-03"
  const isoMatch = val.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  if (isoMatch) {
    const [, y, m, d, hh, mm] = isoMatch;
    // If timezone offset exists and full ISO timestamp, parse with Date to convert to local
    if (/[+-]\d{2}:?\d{2}|Z$/i.test(val) && hh !== undefined) {
      const normalized = val.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
      const parsed = new Date(normalized);
      if (!Number.isNaN(parsed.getTime())) {
        return toLocalDateTime(parsed);
      }
    }
    return `${y}-${m}-${d}T${hh ?? '09'}:${mm ?? '00'}`;
  }
  return null;
}

function parseTickTickRepeat(repeatRaw: string): RecurrenceRule | undefined {
  const r = repeatRaw.trim().toUpperCase();
  if (!r) return undefined;

  if (r.includes('FREQ=DAILY')) {
    const intMatch = r.match(/INTERVAL=(\d+)/);
    const interval = intMatch ? Number(intMatch[1]) : 1;
    return interval > 1 ? { freq: 'interval', interval } : { freq: 'daily' };
  }

  if (r.includes('FREQ=WEEKLY')) {
    const byDay = r.match(/BYDAY=([A-Z,]+)/);
    const dayMap: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    if (byDay) {
      const days = byDay[1]
        .split(',')
        .map((d) => dayMap[d.trim()])
        .filter((n) => n !== undefined)
        .sort();
      if (days.length === 5 && days.join(',') === '1,2,3,4,5') {
        return { freq: 'weekdays' };
      }
      if (days.length > 0) {
        return { freq: 'weekly_days', daysOfWeek: days };
      }
    }
    return { freq: 'weekly_days', daysOfWeek: [1] };
  }

  if (r.includes('FREQ=MONTHLY')) {
    const byMonthDay = r.match(/BYMONTHDAY=(\d+)/);
    return { freq: 'monthly', dayOfMonth: byMonthDay ? Number(byMonthDay[1]) : 1 };
  }

  return { freq: 'daily' };
}

function mapTickTickPriority(raw: string): TaskPriority {
  const n = Number(raw.trim());
  if (n >= 5) return 1;
  if (n >= 3) return 2;
  if (n >= 1) return 3;
  return 4;
}

function parseChecklistFromContent(
  content: string,
  parentStart: string,
  parentEnd: string,
  parentColor: ColorTheme,
  parentId: string
): { cleanNotes: string; checklistChildren: TaskNode[] } {
  const lines = content.replace(/\\n/g, '\n').split(/\r?\n/);
  const noteLines: string[] = [];
  const checklistChildren: TaskNode[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // TickTick exports checklist items prefixed with ▪ (done) or • / - [ ] / - [x] or □ / ☑
    const checkMatch = line.match(/^\s*(?:▪|•|□|☐|☑|✅|- \[( |x|X)\])\s+(.+)$/);
    if (checkMatch) {
      const marker = checkMatch[1];
      const isDone =
        marker?.toLowerCase() === 'x' ||
        line.trim().startsWith('☑') ||
        line.trim().startsWith('✅') ||
        line.trim().startsWith('▪');
      checklistChildren.push({
        id: `${parentId}-chk-${i}`,
        title: checkMatch[2].trim(),
        notes: '',
        color: parentColor,
        pattern: 'stars',
        urgencyModel: 'linear',
        mode: 'checklist',
        kind: 'deadline',
        done: isDone,
        startAt: parentStart,
        endAt: parentEnd,
        children: [],
      });
    } else {
      noteLines.push(line);
    }
  }

  return {
    cleanNotes: noteLines.join('\n').trim(),
    checklistChildren,
  };
}

export function parseTickTickCsv(
  rawCsv: string,
  options?: {
    includeCompleted?: boolean;
    customListColors?: Record<string, ColorTheme>;
    now?: Date;
  }
): TickTickImportPreview {
  const now = options?.now ?? new Date();
  const includeCompleted = options?.includeCompleted ?? false;
  const matrix = parseCsvMatrix(rawCsv);

  // Locate header row (TickTick puts 4-6 metadata lines before actual CSV column headers)
  let headerIdx = -1;
  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const lowered = matrix[i].map((c) => c.trim().toLowerCase());
    if (lowered.includes('title') && (lowered.includes('list name') || lowered.includes('folder name') || lowered.includes('status'))) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    return {
      tasks: [],
      stats: {
        totalRows: 0,
        deadlineCount: 0,
        continuousCount: 0,
        subtaskCount: 0,
        completedCount: 0,
        inboxCount: 0,
        lists: [],
      },
      listColorMap: {},
    };
  }

  const headers = matrix[headerIdx].map((h) => h.trim().toLowerCase());
  const col = (name: string) => headers.indexOf(name);

  const idxFolder = col('folder name');
  const idxList = col('list name');
  const idxTitle = col('title');
  const idxIsCheck = col('is check list');
  const idxContent = col('content');
  const idxStart = col('start date');
  const idxDue = col('due date');
  const idxRepeat = col('repeat');
  const idxPriority = col('priority');
  const idxStatus = col('status');
  const idxTags = col('tags');
  const idxTaskId = col('taskid');
  const idxParentId = col('parentid');

  const listColorMap: Record<string, ColorTheme> = { ...(options?.customListColors ?? {}) };
  let colorCursor = 0;
  const getListColor = (listName: string): ColorTheme => {
    const key = listName || 'Inbox';
    if (!listColorMap[key]) {
      listColorMap[key] = PALETTE_CYCLE[colorCursor % PALETTE_CYCLE.length];
      colorCursor++;
    }
    return listColorMap[key];
  };

  interface RawParsedItem {
    node: TaskNode;
    tickId: string;
    parentTickId: string;
  }

  const parsedItems: RawParsedItem[] = [];
  let completedSkippedOrIncluded = 0;
  const seenLists = new Set<string>();

  const defaultTodayStart = `${toLocalISODate(now)}T09:00`;

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((cell) => !cell.trim())) continue;

    const title = (idxTitle >= 0 ? row[idxTitle] : '')?.trim();
    if (!title) continue;

    const statusNum = idxStatus >= 0 ? Number(row[idxStatus]?.trim() || '0') : 0;
    const isDone = statusNum === 2 || statusNum === 1;
    if (isDone) completedSkippedOrIncluded++;
    if (isDone && !includeCompleted) continue;

    const listName = (idxList >= 0 ? row[idxList] : '')?.trim() || 'TickTick';
    const folderName = (idxFolder >= 0 ? row[idxFolder] : '')?.trim();
    const space = folderName && folderName !== listName ? `${folderName} / ${listName}` : listName;
    seenLists.add(space);

    const color = getListColor(space);
    const repeatRaw = idxRepeat >= 0 ? row[idxRepeat] ?? '' : '';
    const recurrence = parseTickTickRepeat(repeatRaw);
    const kind = recurrence ? 'continuous' : 'deadline';

    const rawStart = idxStart >= 0 ? parseTickTickDate(row[idxStart] ?? '') : null;
    const rawDue = idxDue >= 0 ? parseTickTickDate(row[idxDue] ?? '') : null;

    const hasAnyDate = Boolean(rawStart || rawDue);
    const startAt = rawStart ?? (rawDue ? addHours(rawDue, -4) : defaultTodayStart);
    let endAt = rawDue ?? (kind === 'continuous' ? addDays(startAt, 21) : addHours(startAt, 4));
    if (kind === 'continuous' && endAt < addDays(startAt, 7)) {
      endAt = addDays(startAt, 21);
    }
    if (endAt <= startAt) endAt = addHours(startAt, 2);

    const tickId = (idxTaskId >= 0 ? row[idxTaskId]?.trim() : '') || `tt-row-${r}`;
    const parentTickId = (idxParentId >= 0 ? row[idxParentId]?.trim() : '') || '';
    const tagsRaw = idxTags >= 0 ? row[idxTags] ?? '' : '';
    const tags = tagsRaw
      .split(/[,;\s]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter(Boolean);

    const priority = idxPriority >= 0 ? mapTickTickPriority(row[idxPriority] ?? '0') : 3;
    const contentRaw = idxContent >= 0 ? row[idxContent] ?? '' : '';
    const isChecklist = (idxIsCheck >= 0 ? row[idxIsCheck] : '')?.trim().toUpperCase() === 'Y';

    const nodeId = `tt-${tickId}`;
    const { cleanNotes, checklistChildren } = isChecklist || contentRaw.includes('▪') || contentRaw.includes('- [')
      ? parseChecklistFromContent(contentRaw, startAt, endAt, color, nodeId)
      : { cleanNotes: contentRaw.trim(), checklistChildren: [] };

    const status: TaskStatus = isDone ? 'done' : 'todo';

    const node: TaskNode = {
      id: nodeId,
      externalId: `ticktick:${tickId}`,
      title,
      notes: cleanNotes,
      color,
      pattern: kind === 'continuous' ? 'dots' : 'stars',
      urgencyModel: kind === 'continuous' ? 'linear' : 'hyperbolic',
      mode: 'checklist',
      kind,
      done: isDone,
      status,
      priority,
      tags,
      space,
      inbox: !hasAnyDate && !parentTickId,
      recurrence,
      completedDates: isDone && kind === 'continuous' ? [toLocalISODate(now)] : [],
      startAt,
      endAt,
      expanded: checklistChildren.length > 0,
      children: checklistChildren,
    };

    parsedItems.push({ node, tickId, parentTickId });
  }

  // Reconstruct parentId hierarchy
  const byTickId = new Map<string, TaskNode>();
  for (const item of parsedItems) {
    byTickId.set(item.tickId, item.node);
  }

  const roots: TaskNode[] = [];
  let subtaskCount = 0;

  for (const item of parsedItems) {
    subtaskCount += item.node.children.length;
    if (item.parentTickId && byTickId.has(item.parentTickId)) {
      const parent = byTickId.get(item.parentTickId)!;
      item.node.inbox = false;
      parent.expanded = true;
      parent.children.push(item.node);
      if (item.node.startAt < parent.startAt) parent.startAt = item.node.startAt;
      if (item.node.endAt > parent.endAt) parent.endAt = item.node.endAt;
      subtaskCount++;
    } else {
      roots.push(item.node);
    }
  }

  const deadlineCount = parsedItems.filter((i) => i.node.kind === 'deadline').length;
  const continuousCount = parsedItems.filter((i) => i.node.kind === 'continuous').length;
  const inboxCount = roots.filter((r) => r.inbox).length;

  return {
    tasks: roots,
    stats: {
      totalRows: parsedItems.length,
      deadlineCount,
      continuousCount,
      subtaskCount,
      completedCount: completedSkippedOrIncluded,
      inboxCount,
      lists: Array.from(seenLists),
    },
    listColorMap,
  };
}

export function mergeImportedTasks(
  existing: TaskNode[],
  incoming: TaskNode[],
  dedupMode: 'skip' | 'update' | 'duplicate'
): { merged: TaskNode[]; added: number; updated: number; skipped: number } {
  const existingByExt = new Map<string, TaskNode>();
  const collect = (list: TaskNode[]) => {
    for (const n of list) {
      if (n.externalId) existingByExt.set(n.externalId, n);
      if (n.children.length > 0) collect(n.children);
    }
  };
  collect(existing);

  let added = 0;
  let updated = 0;
  let skipped = 0;

  let next = [...existing];
  const replaceByExt = (list: TaskNode[], target: TaskNode): TaskNode[] =>
    list.map((n) => {
      if (n.externalId && n.externalId === target.externalId) {
        return { ...target, id: n.id };
      }
      if (n.children.length > 0) {
        return { ...n, children: replaceByExt(n.children, target) };
      }
      return n;
    });

  for (const imp of incoming) {
    if (imp.externalId && existingByExt.has(imp.externalId)) {
      if (dedupMode === 'skip') {
        skipped++;
        continue;
      }
      if (dedupMode === 'update') {
        next = replaceByExt(next, imp);
        updated++;
        continue;
      }
    }
    const freshId =
      dedupMode === 'duplicate'
        ? { ...imp, id: `${imp.id}-${Math.random().toString(36).slice(2, 6)}` }
        : imp;
    next = [freshId, ...next];
    added++;
  }

  return { merged: next, added, updated, skipped };
}

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function exportTasksToTickTickCsv(tasks: TaskNode[]): string {
  const headers = [
    'Folder Name',
    'List Name',
    'Title',
    'Is Check list',
    'Content',
    'Start Date',
    'Due Date',
    'Repeat',
    'Priority',
    'Status',
    'Tags',
    'taskId',
    'parentId',
  ];
  const rows: string[][] = [headers];

  const mapPriority = (p?: TaskPriority) => (p === 1 ? '5' : p === 2 ? '3' : p === 3 ? '1' : '0');
  const mapRepeat = (r?: RecurrenceRule) => {
    if (!r) return '';
    if (r.freq === 'daily') return 'RRULE:FREQ=DAILY;INTERVAL=1';
    if (r.freq === 'weekdays') return 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
    if (r.freq === 'interval') return `RRULE:FREQ=DAILY;INTERVAL=${r.interval ?? 2}`;
    if (r.freq === 'monthly') return `RRULE:FREQ=MONTHLY;BYMONTHDAY=${r.dayOfMonth ?? 1}`;
    if (r.freq === 'weekly_days') {
      const code = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
      const days = (r.daysOfWeek ?? [1]).map((d) => code[d]).join(',');
      return `RRULE:FREQ=WEEKLY;BYDAY=${days}`;
    }
    return 'RRULE:FREQ=DAILY;INTERVAL=1';
  };

  const walk = (node: TaskNode, parentId: string) => {
    rows.push([
      node.space || 'Pulso',
      node.space || 'Pulso',
      node.title,
      'N',
      node.notes || '',
      node.inbox ? '' : `${node.startAt}:00`,
      node.inbox ? '' : `${node.endAt}:00`,
      node.kind === 'continuous' ? mapRepeat(node.recurrence) : '',
      mapPriority(node.priority),
      node.done || node.status === 'done' ? '2' : '0',
      (node.tags ?? []).join(','),
      node.id,
      parentId,
    ]);
    for (const c of node.children) {
      walk(c, node.id);
    }
  };

  for (const t of tasks) walk(t, '');
  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}
