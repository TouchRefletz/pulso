import type { RecurrencePause, RecurrenceRule, TaskNode } from '../types';
import { addDays, addMinutes, diffMinutes, parseLocalDateTime, parseLocalISODate, toLocalISODate } from './time';

const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function getDefaultRecurrence(): RecurrenceRule {
  return { freq: 'daily' };
}

export function normalizePauseRanges(ranges?: RecurrencePause[]): RecurrencePause[] {
  if (!ranges || ranges.length === 0) return [];
  const valid = ranges
    .map((r) => ({
      id: r.id,
      startDate: r.startDate.slice(0, 10),
      resumeDate: r.resumeDate.slice(0, 10),
      reason: r.reason?.trim() ? r.reason.trim() : undefined,
    }))
    .filter((r) => Boolean(r.id) && r.startDate < r.resumeDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.resumeDate.localeCompare(b.resumeDate));

  const merged: RecurrencePause[] = [];
  for (const item of valid) {
    const prev = merged[merged.length - 1];
    if (prev && prev.resumeDate >= item.startDate) {
      if (item.resumeDate > prev.resumeDate) {
        prev.resumeDate = item.resumeDate;
      }
      if (item.reason) {
        prev.reason = item.reason;
      }
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

export function isDatePausedInRanges(dateIso: string, pauseRanges?: RecurrencePause[]): boolean {
  if (!pauseRanges || pauseRanges.length === 0) return false;
  const day = dateIso.slice(0, 10);
  return pauseRanges.some((p) => p.startDate.slice(0, 10) <= day && day < p.resumeDate.slice(0, 10));
}

export function getActivePauseForDate(node: TaskNode, dateIso: string): RecurrencePause | null {
  const day = dateIso.slice(0, 10);
  for (const p of node.pauseRanges ?? []) {
    const s = p.startDate.slice(0, 10);
    const r = p.resumeDate.slice(0, 10);
    if (s <= day && day < r) return p;
  }
  return null;
}

export function isDatePaused(node: TaskNode, dateIso: string): boolean {
  return isDatePausedInRanges(dateIso, node.pauseRanges);
}

export function getUpcomingPauses(node: TaskNode, fromDateIso: string): RecurrencePause[] {
  const fromDay = fromDateIso.slice(0, 10);
  return normalizePauseRanges(node.pauseRanges).filter((p) => p.startDate > fromDay);
}

export function pauseRecurrenceUntil(
  node: TaskNode,
  startDateIso: string,
  resumeDateIso: string,
  reason?: string
): TaskNode {
  const startDay = startDateIso.slice(0, 10);
  const resumeDay = resumeDateIso.slice(0, 10);
  if (resumeDay <= startDay) return node;
  const cleanReason = reason?.trim() ? reason.trim() : undefined;
  const nextPause: RecurrencePause = {
    id: `pause-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    startDate: startDay,
    resumeDate: resumeDay,
    reason: cleanReason,
  };
  const merged = normalizePauseRanges([...(node.pauseRanges ?? []), nextPause]);
  return {
    ...node,
    pauseRanges: merged.length > 0 ? merged : undefined,
  };
}

export function updateRecurrencePause(
  node: TaskNode,
  pauseId: string,
  startDateIso: string,
  resumeDateIso: string,
  reason?: string
): TaskNode {
  const startDay = startDateIso.slice(0, 10);
  const resumeDay = resumeDateIso.slice(0, 10);
  if (resumeDay <= startDay) return node;
  const cleanReason = reason?.trim() ? reason.trim() : undefined;
  const replaced = (node.pauseRanges ?? []).map((p) =>
    p.id === pauseId
      ? { ...p, startDate: startDay, resumeDate: resumeDay, reason: cleanReason }
      : p
  );
  const merged = normalizePauseRanges(replaced);
  return {
    ...node,
    pauseRanges: merged.length > 0 ? merged : undefined,
  };
}

export function resumeRecurrenceNow(node: TaskNode, nowAt: string): TaskNode {
  const today = nowAt.slice(0, 10);
  const nextRanges: RecurrencePause[] = [];
  for (const p of node.pauseRanges ?? []) {
    const s = p.startDate.slice(0, 10);
    const r = p.resumeDate.slice(0, 10);
    if (s <= today && today < r) {
      if (s < today) {
        nextRanges.push({ ...p, resumeDate: today });
      }
    } else {
      nextRanges.push(p);
    }
  }
  const normalized = normalizePauseRanges(nextRanges);
  return {
    ...node,
    pauseRanges: normalized.length > 0 ? normalized : undefined,
  };
}

export function removeRecurrencePause(node: TaskNode, pauseId: string): TaskNode {
  const nextRanges = (node.pauseRanges ?? []).filter((p) => p.id !== pauseId);
  return {
    ...node,
    pauseRanges: nextRanges.length > 0 ? nextRanges : undefined,
  };
}

export function isDateScheduledForRecurrence(
  dateIso: string,
  startIso: string,
  rule?: RecurrenceRule,
  pauseRanges?: RecurrencePause[]
): boolean {
  const day = dateIso.slice(0, 10);
  if (day < startIso.slice(0, 10)) return false;
  if (isDatePausedInRanges(day, pauseRanges)) return false;
  const r = rule ?? { freq: 'daily' };
  const d = parseLocalISODate(day);
  const startD = parseLocalISODate(startIso.slice(0, 10));
  const dayOfWeek = d.getDay();

  switch (r.freq) {
    case 'daily':
      return true;
    case 'weekdays':
      return dayOfWeek >= 1 && dayOfWeek <= 5;
    case 'weekly_days': {
      const days = r.daysOfWeek && r.daysOfWeek.length > 0 ? r.daysOfWeek : [startD.getDay()];
      return days.includes(dayOfWeek);
    }
    case 'interval': {
      const interval = Math.max(1, r.interval ?? 2);
      const diffDays = Math.round((d.getTime() - startD.getTime()) / 86400000);
      return diffDays >= 0 && diffDays % interval === 0;
    }
    case 'times_per_week':
      // Flexible weekly cadence: any day is eligible for check-in
      return true;
    case 'monthly': {
      const targetDom = r.dayOfMonth ?? startD.getDate();
      return d.getDate() === targetDom;
    }
  }
}

export function getScheduledDatesInRange(
  startDateIso: string,
  endDateIso: string,
  taskStartAt: string,
  rule?: RecurrenceRule,
  pauseRanges?: RecurrencePause[]
): string[] {
  const out: string[] = [];
  let cursor = startDateIso.slice(0, 10);
  const end = endDateIso.slice(0, 10);
  let guard = 0;
  while (cursor <= end && guard < 400) {
    if (isDateScheduledForRecurrence(cursor, taskStartAt, rule, pauseRanges)) {
      out.push(cursor);
    }
    cursor = addDays(`${cursor}T00:00`, 1).slice(0, 10);
    guard++;
  }
  return out;
}

export function isContinuousChildDoneOnDate(child: TaskNode, dateIso: string): boolean {
  const day = dateIso.slice(0, 10);
  return (child.completedDates ?? []).some((d) => d.slice(0, 10) === day);
}

function setNodeCompletedDate(node: TaskNode, day: string, checked: boolean): TaskNode {
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  if (checked) {
    completed.add(day);
    rest.delete(day);
  } else {
    completed.delete(day);
  }
  return {
    ...node,
    completedDates: Array.from(completed).sort(),
    restDates: Array.from(rest).sort(),
  };
}

function weekStartIso(dateIso: string, weekStartDay: 0 | 1): string {
  const d = parseLocalISODate(dateIso.slice(0, 10));
  const diff = weekStartDay === 1 ? (d.getDay() + 6) % 7 : d.getDay();
  d.setDate(d.getDate() - diff);
  return toLocalISODate(d);
}

export function isSameIsoWeek(aIso: string, bIso: string): boolean {
  return weekStartIso(aIso, 1) === weekStartIso(bIso, 1);
}

export function isSameSunSatWeek(aIso: string, bIso: string): boolean {
  return weekStartIso(aIso, 0) === weekStartIso(bIso, 0);
}

export function formatShortWeekdayWithDate(dateIso: string): string {
  const d = parseLocalISODate(dateIso.slice(0, 10));
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${WEEKDAY_LABELS[d.getDay()]} ${dd}/${mm}`;
}

export function getNextCalendarScheduledDate(node: TaskNode, afterDateIso: string): string | null {
  const baseDay = afterDateIso.slice(0, 10);
  let cursor = addDays(`${baseDay}T00:00`, 1).slice(0, 10);
  for (let i = 0; i < 400; i++) {
    const activePause = getActivePauseForDate(node, cursor);
    if (activePause) {
      cursor = activePause.resumeDate.slice(0, 10);
      continue;
    }
    if (isDateScheduledForRecurrence(cursor, node.startAt, node.recurrence, node.pauseRanges)) {
      return cursor;
    }
    cursor = addDays(`${cursor}T00:00`, 1).slice(0, 10);
  }
  return null;
}

export function getNextScheduledDate(node: TaskNode, afterDateIso: string): string | null {
  const baseDay = afterDateIso.slice(0, 10);
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  let cursor = addDays(`${baseDay}T00:00`, 1).slice(0, 10);
  for (let i = 0; i < 400; i++) {
    const activePause = getActivePauseForDate(node, cursor);
    if (activePause) {
      cursor = activePause.resumeDate.slice(0, 10);
      continue;
    }
    if (
      isDateScheduledForRecurrence(cursor, node.startAt, node.recurrence, node.pauseRanges) &&
      !completed.has(cursor) &&
      !rest.has(cursor)
    ) {
      return cursor;
    }
    cursor = addDays(`${cursor}T00:00`, 1).slice(0, 10);
  }
  return null;
}

export function resolveEffectiveCycleDate(
  node: TaskNode,
  dateIso: string
): { targetDate: string; isAdvanced: boolean } {
  const day = dateIso.slice(0, 10);
  if (isDatePaused(node, day)) {
    return { targetDate: day, isAdvanced: false };
  }
  const rule = node.recurrence ?? { freq: 'daily' };
  if (isDateScheduledForRecurrence(day, node.startAt, rule, node.pauseRanges)) {
    return { targetDate: day, isAdvanced: false };
  }
  const nextCalendar = getNextCalendarScheduledDate(node, day);
  if (!nextCalendar) {
    return { targetDate: day, isAdvanced: false };
  }
  if (rule.freq === 'weekly_days') {
    if (isSameIsoWeek(day, nextCalendar) || isSameSunSatWeek(day, nextCalendar)) {
      return { targetDate: nextCalendar, isAdvanced: true };
    }
  } else if (rule.freq === 'interval') {
    const interval = Math.max(1, rule.interval ?? 2);
    const diffDays = Math.round(
      (parseLocalISODate(nextCalendar).getTime() - parseLocalISODate(day).getTime()) / 86400000
    );
    if (
      interval >= 2 &&
      diffDays > 0 &&
      diffDays < interval &&
      (isSameIsoWeek(day, nextCalendar) || isSameSunSatWeek(day, nextCalendar))
    ) {
      return { targetDate: nextCalendar, isAdvanced: true };
    }
  } else if (rule.freq === 'monthly') {
    if (nextCalendar.slice(0, 7) === day.slice(0, 7)) {
      return { targetDate: nextCalendar, isAdvanced: true };
    }
  }
  return { targetDate: day, isAdvanced: false };
}

export function toggleContinuousChildCheckin(
  parent: TaskNode,
  childId: string,
  dateIso: string
): TaskNode {
  const today = dateIso.slice(0, 10);
  const { targetDate: day, isAdvanced } = resolveEffectiveCycleDate(parent, dateIso);
  const nextChildren = parent.children.map((c) => {
    if (c.id !== childId) return c;
    const wasDone =
      isContinuousChildDoneOnDate(c, day) ||
      (isAdvanced && isContinuousChildDoneOnDate(c, today));
    const nextDone = !wasDone;
    let updated = setNodeCompletedDate(c, day, nextDone);
    if (isAdvanced && today !== day) {
      updated = setNodeCompletedDate(updated, today, false);
    }
    return updated;
  });

  const allChildrenDone =
    nextChildren.length > 0 && nextChildren.every((c) => isContinuousChildDoneOnDate(c, day));

  const parentCompleted = new Set((parent.completedDates ?? []).map((d) => d.slice(0, 10)));
  const parentRest = new Set((parent.restDates ?? []).map((d) => d.slice(0, 10)));
  if (allChildrenDone) {
    parentCompleted.add(day);
    parentRest.delete(day);
    if (isAdvanced && today !== day) {
      parentCompleted.delete(today);
      parentRest.delete(today);
    }
  } else {
    parentCompleted.delete(day);
    if (isAdvanced && today !== day) {
      parentCompleted.delete(today);
    }
  }

  return {
    ...parent,
    completedDates: Array.from(parentCompleted).sort(),
    restDates: Array.from(parentRest).sort(),
    children: nextChildren,
  };
}

export function toggleCycleCheckin(node: TaskNode, dateIso: string): TaskNode {
  const day = dateIso.slice(0, 10);
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  const checking = !completed.has(day);
  if (checking) {
    completed.add(day);
    rest.delete(day);
  } else {
    completed.delete(day);
  }
  return {
    ...node,
    completedDates: Array.from(completed).sort(),
    restDates: Array.from(rest).sort(),
    children:
      node.children.length > 0
        ? node.children.map((c) => setNodeCompletedDate(c, day, checking))
        : node.children,
  };
}

export function toggleCurrentCycleCheckin(node: TaskNode, nowAt: string): TaskNode {
  const today = nowAt.slice(0, 10);
  const { targetDate, isAdvanced } = resolveEffectiveCycleDate(node, nowAt);
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  const wasDone = completed.has(targetDate) || (isAdvanced && completed.has(today));
  const checking = !wasDone;

  if (checking) {
    completed.add(targetDate);
    rest.delete(targetDate);
    if (isAdvanced && today !== targetDate) {
      completed.delete(today);
      rest.delete(today);
    }
  } else {
    completed.delete(targetDate);
    if (isAdvanced && today !== targetDate) {
      completed.delete(today);
    }
  }

  return {
    ...node,
    completedDates: Array.from(completed).sort(),
    restDates: Array.from(rest).sort(),
    children:
      node.children.length > 0
        ? node.children.map((c) => {
            let updated = setNodeCompletedDate(c, targetDate, checking);
            if (isAdvanced && today !== targetDate) {
              updated = setNodeCompletedDate(updated, today, false);
            }
            return updated;
          })
        : node.children,
  };
}

export function toggleRestDate(node: TaskNode, dateIso: string): TaskNode {
  const day = dateIso.slice(0, 10);
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  if (rest.has(day)) {
    rest.delete(day);
  } else {
    rest.add(day);
    completed.delete(day);
  }
  return {
    ...node,
    restDates: Array.from(rest).sort(),
    completedDates: Array.from(completed).sort(),
  };
}

export function toggleCurrentCycleRestDate(node: TaskNode, nowAt: string): TaskNode {
  const today = nowAt.slice(0, 10);
  const { targetDate, isAdvanced } = resolveEffectiveCycleDate(node, nowAt);
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const wasRest = rest.has(targetDate) || (isAdvanced && rest.has(today));
  if (wasRest) {
    rest.delete(targetDate);
    if (isAdvanced && today !== targetDate) {
      rest.delete(today);
    }
  } else {
    rest.add(targetDate);
    completed.delete(targetDate);
    if (isAdvanced && today !== targetDate) {
      rest.delete(today);
      completed.delete(today);
    }
  }
  return {
    ...node,
    restDates: Array.from(rest).sort(),
    completedDates: Array.from(completed).sort(),
  };
}

export interface StreakStats {
  currentStreak: number;
  bestStreak: number;
  totalCheckins: number;
  consistency30d: number; // 0..100
  scheduled30dCount: number;
  last90Days: Array<{ date: string; state: 'done' | 'rest' | 'paused' | 'missed' | 'unscheduled' }>;
}

export function computeStreakStats(node: TaskNode, todayIso: string): StreakStats {
  const today = todayIso.slice(0, 10);
  const completedSet = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const restSet = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  const rule = node.recurrence ?? { freq: 'daily' };
  const startDay = node.startAt.slice(0, 10);

  // Build 90-day window ending today
  const last90Days: StreakStats['last90Days'] = [];
  for (let offset = 89; offset >= 0; offset--) {
    const d = parseLocalISODate(today);
    d.setDate(d.getDate() - offset);
    const iso = toLocalISODate(d);

    if (iso < startDay) {
      last90Days.push({ date: iso, state: 'unscheduled' });
      continue;
    }

    if (completedSet.has(iso)) {
      last90Days.push({ date: iso, state: 'done' });
    } else if (isDatePaused(node, iso)) {
      last90Days.push({ date: iso, state: 'paused' });
    } else if (restSet.has(iso)) {
      last90Days.push({ date: iso, state: 'rest' });
    } else if (isDateScheduledForRecurrence(iso, node.startAt, rule)) {
      last90Days.push({ date: iso, state: 'missed' });
    } else {
      last90Days.push({ date: iso, state: 'unscheduled' });
    }
  }

  // Current streak backwards from today (if today isn't checked yet, allow yesterday to carry streak)
  let currentStreak = 0;
  let startedCounting = false;
  for (let i = last90Days.length - 1; i >= 0; i--) {
    const item = last90Days[i];
    if (item.state === 'done') {
      currentStreak++;
      startedCounting = true;
    } else if (item.state === 'rest' || item.state === 'paused' || item.state === 'unscheduled') {
      continue;
    } else if (!startedCounting && item.date === today) {
      // Today still open
      continue;
    } else {
      break;
    }
  }

  // Best streak over 90 days
  let bestStreak = 0;
  let running = 0;
  for (const item of last90Days) {
    if (item.state === 'done') {
      running++;
      if (running > bestStreak) bestStreak = running;
    } else if (item.state === 'missed') {
      running = 0;
    }
  }

  // 30-day consistency
  const last30 = last90Days.slice(-30);
  let scheduledCount = 0;
  let doneCount = 0;
  let activeDays30 = 0;
  for (const item of last30) {
    if (item.date >= startDay && item.state !== 'paused') {
      activeDays30++;
    }
    if (item.state === 'done') {
      scheduledCount++;
      doneCount++;
    } else if (item.state === 'missed') {
      scheduledCount++;
    }
  }
  const consistency30d =
    rule.freq === 'times_per_week'
      ? activeDays30 === 0
        ? doneCount > 0
          ? 100
          : 0
        : Math.min(
            100,
            Math.round((doneCount / Math.max(1, ((rule.timesPerWeek ?? 3) * activeDays30) / 7)) * 100)
          )
      : scheduledCount === 0
      ? 0
      : Math.round((doneCount / scheduledCount) * 100);

  const upcomingDoneCount = Array.from(completedSet).filter((d) => d > today).length;
  const todayCell = last90Days[last90Days.length - 1];
  if (upcomingDoneCount > 0 && todayCell?.state !== 'missed') {
    currentStreak += upcomingDoneCount;
  }

  return {
    currentStreak,
    bestStreak: Math.max(bestStreak, currentStreak),
    totalCheckins: completedSet.size,
    consistency30d,
    scheduled30dCount: scheduledCount,
    last90Days,
  };
}

export function formatRecurrenceLabel(rule?: RecurrenceRule): string {
  if (!rule) return 'Diária';
  switch (rule.freq) {
    case 'daily':
      return 'Todos os dias';
    case 'weekdays':
      return 'Dias úteis (Seg–Sex)';
    case 'weekly_days': {
      const days = (rule.daysOfWeek ?? [1, 3, 5]).slice().sort();
      return days.map((d) => WEEKDAY_LABELS[d]).join(', ');
    }
    case 'interval':
      return `A cada ${rule.interval ?? 2} dias`;
    case 'times_per_week':
      return `${rule.timesPerWeek ?? 3}x por semana`;
    case 'monthly':
      return `Todo dia ${rule.dayOfMonth ?? 1}`;
  }
}

export function getContinuousCycleRange(node: TaskNode, nowAt: string): {
  isDueToday: boolean;
  isDoneToday: boolean;
  isRestToday: boolean;
  isPausedToday: boolean;
  activePause: RecurrencePause | null;
  targetCycleDate: string;
  isAdvancedCycle: boolean;
  isDoneForCycle: boolean;
  isRestForCycle: boolean;
} {
  const today = nowAt.slice(0, 10);
  const completed = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const rest = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));
  const activePause = getActivePauseForDate(node, today);
  const isPausedToday = Boolean(activePause);
  const isDueToday =
    !isPausedToday &&
    isDateScheduledForRecurrence(today, node.startAt, node.recurrence, node.pauseRanges);
  const { targetDate: targetCycleDate, isAdvanced: isAdvancedCycle } = resolveEffectiveCycleDate(
    node,
    nowAt
  );
  const isDoneForCycle = completed.has(targetCycleDate);
  const isRestForCycle = rest.has(targetCycleDate);
  return {
    isDueToday,
    isDoneToday: completed.has(today) || (isAdvancedCycle && isDoneForCycle),
    isRestToday: rest.has(today) || (isAdvancedCycle && isRestForCycle),
    isPausedToday,
    activePause,
    targetCycleDate,
    isAdvancedCycle,
    isDoneForCycle,
    isRestForCycle,
  };
}

export function computeContinuousProgress(node: TaskNode, nowAt: string): number {
  if (node.mode === 'numeric') {
    const target = node.targetValue ?? 0;
    const current = node.currentValue ?? 0;
    return target <= 0 ? 0 : Math.min(100, Math.round((current / target) * 100));
  }
  const stats = computeStreakStats(node, nowAt);
  // Blend 30d consistency with active cycle completion
  const todayDone = getContinuousCycleRange(node, nowAt).isDoneToday;
  if (stats.totalCheckins === 0 && !todayDone) return 0;
  return Math.max(todayDone ? 15 : 0, stats.consistency30d);
}

export function formatShortWeekday(dateIso: string): string {
  const d = parseLocalISODate(dateIso.slice(0, 10));
  return WEEKDAY_LABELS[d.getDay()];
}

const SHORT_MONTHS_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

export interface HabitCycleItem {
  date: string;
  label: string;
  subLabel?: string;
  isCurrent: boolean;
  state: 'done' | 'rest' | 'paused' | 'missed' | 'upcoming' | 'unscheduled';
}

export function getHabitCycleStrip(
  node: TaskNode,
  todayIso: string
): {
  kind: 'daily' | 'cycles' | 'monthly';
  unitLabel: string;
  caption: string;
  cycles: HabitCycleItem[];
} {
  const rule = node.recurrence ?? { freq: 'daily' };
  const today = todayIso.slice(0, 10);
  const startDay = node.startAt.slice(0, 10);
  const completedSet = new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
  const restSet = new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));

  const evalCellState = (dateIso: string): HabitCycleItem['state'] => {
    if (completedSet.has(dateIso)) return 'done';
    if (isDatePaused(node, dateIso)) return 'paused';
    if (restSet.has(dateIso)) return 'rest';
    if (dateIso > today) return 'upcoming';
    if (dateIso < startDay) return 'unscheduled';
    return 'missed';
  };

  if (rule.freq === 'monthly') {
    const todayDate = parseLocalISODate(today);
    const startDom = rule.dayOfMonth ?? parseLocalISODate(startDay).getDate();
    const cycles: HabitCycleItem[] = [];
    for (let offset = -2; offset <= 5; offset++) {
      const mFirst = new Date(todayDate.getFullYear(), todayDate.getMonth() + offset, 1);
      const daysInMonth = new Date(mFirst.getFullYear(), mFirst.getMonth() + 1, 0).getDate();
      const dom = Math.min(startDom, daysInMonth);
      const dt = new Date(mFirst.getFullYear(), mFirst.getMonth(), dom);
      const iso = toLocalISODate(dt);
      cycles.push({
        date: iso,
        label: SHORT_MONTHS_PT[dt.getMonth()],
        subLabel: `dia ${String(dom).padStart(2, '0')}`,
        isCurrent: offset === 0,
        state: evalCellState(iso),
      });
    }
    return {
      kind: 'monthly',
      unitLabel: 'meses',
      caption: 'Ciclos mensais (clique para registrar)',
      cycles,
    };
  }

  const isCoarseCadence =
    rule.freq === 'weekly_days' ||
    rule.freq === 'times_per_week' ||
    (rule.freq === 'interval' && (rule.interval ?? 2) > 3);

  if (isCoarseCadence) {
    const windowStart = addDays(`${today}T00:00`, -35).slice(0, 10);
    const windowEnd = addDays(`${today}T00:00`, 56).slice(0, 10);
    const allDates =
      rule.freq === 'times_per_week'
        ? (() => {
            // Weekly bucket anchors (every Monday across the 8-week span)
            const out: string[] = [];
            for (let w = -3; w <= 4; w++) {
              out.push(addDays(`${today}T00:00`, w * 7).slice(0, 10));
            }
            return out;
          })()
        : getScheduledDatesInRange(windowStart, windowEnd, node.startAt, rule, node.pauseRanges);

    const pastOrToday = allDates.filter((d) => d <= today).slice(-3);
    const future = allDates.filter((d) => d > today).slice(0, 8 - pastOrToday.length);
    const picked = [...pastOrToday, ...future].slice(0, 8);
    if (future.length === 0) {
      const next = getNextCalendarScheduledDate(node, today);
      if (next && !picked.includes(next)) picked.push(next);
    }

    return {
      kind: 'cycles',
      unitLabel: 'ciclos',
      caption: 'Próximos e últimos ciclos programados',
      cycles: picked.map((iso) => {
        const dt = parseLocalISODate(iso);
        const dd = String(dt.getDate()).padStart(2, '0');
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        return {
          date: iso,
          label: `${dd}/${mm}`,
          subLabel: WEEKDAY_LABELS[dt.getDay()],
          isCurrent: iso === today,
          state: evalCellState(iso),
        };
      }),
    };
  }

  return {
    kind: 'daily',
    unitLabel: 'dias',
    caption: 'Últimos 90 dias',
    cycles: [],
  };
}

export function getCycleHourOffset(node: TaskNode, dateIso: string): string {
  const d = parseLocalDateTime(node.startAt);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dateIso.slice(0, 10)}T${hh}:${mm}`;
}

export interface ContinuousProgressSegment {
  startIso: string;
  endIso: string;
  kind: 'completed' | 'today';
}

export function getContinuousTimelineProgressSegments(
  node: TaskNode,
  nowAt: string,
  startAt: string,
  endAt: string,
  dailyNumericTarget?: number
): ContinuousProgressSegment[] {
  const todayIso = nowAt.slice(0, 10);
  const todayStartIso = `${todayIso}T00:00`;
  const todayEndIso = addDays(todayStartIso, 1);

  const completedDates = Array.from(
    new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)))
  ).sort();

  const { targetDate } = resolveEffectiveCycleDate(node, nowAt);
  const effectiveCutoff = targetDate > todayIso ? targetDate : todayIso;
  const isDoneToday = completedDates.includes(todayIso) || completedDates.includes(targetDate);
  const pastOrTodayCompleted = completedDates.filter((d) => d <= effectiveCutoff);
  const lastDoneDate =
    pastOrTodayCompleted.length > 0
      ? pastOrTodayCompleted[pastOrTodayCompleted.length - 1]
      : null;

  const segments: ContinuousProgressSegment[] = [];

  // 1. Cobertura concluída: do início até a próxima ocorrência programada após a última vez concluída (sem invadir dias pausados)
  if (lastDoneDate) {
    const nextDueDate = getNextScheduledDate(node, lastDoneDate);
    let completedEndIso = nextDueDate
      ? `${nextDueDate}T00:00`
      : addDays(`${lastDoneDate}T00:00`, 1);
    const dayAfterLastDone = addDays(`${lastDoneDate}T00:00`, 1).slice(0, 10);
    if (isDatePaused(node, dayAfterLastDone)) {
      const dayAfterIso = `${dayAfterLastDone}T00:00`;
      if (dayAfterIso < completedEndIso) completedEndIso = dayAfterIso;
    } else {
      for (const p of node.pauseRanges ?? []) {
        const pStart = p.startDate.slice(0, 10);
        if (pStart > lastDoneDate) {
          const pStartIso = `${pStart}T00:00`;
          if (pStartIso < completedEndIso) {
            completedEndIso = pStartIso;
          }
        }
      }
    }
    const clampedEnd = diffMinutes(completedEndIso, endAt) > 0 ? completedEndIso : endAt;
    if (diffMinutes(startAt, clampedEnd) > 0) {
      segments.push({
        startIso: startAt,
        endIso: clampedEnd,
        kind: 'completed',
      });
    }
  }

  // 2. Progresso em andamento hoje: restrito apenas ao dia atual enquanto o ciclo de hoje não foi finalizado e não está pausado
  if (!isDoneToday && !isDatePaused(node, todayIso)) {
    let todayProgressRatio = 0;

    if (node.mode === 'checklist' && node.children.length > 0) {
      const doneTodayCount = node.children.filter((c) =>
        isContinuousChildDoneOnDate(c, targetDate)
      ).length;
      todayProgressRatio = doneTodayCount / node.children.length;
    } else if (node.mode === 'numeric') {
      const todayLogged = (node.numericLogs ?? [])
        .filter((log) => log.date.slice(0, 10) === todayIso)
        .reduce((sum, log) => sum + Math.max(0, log.delta), 0);
      const target =
        dailyNumericTarget && dailyNumericTarget > 0
          ? dailyNumericTarget
          : node.targetValue ?? 0;
      if (todayLogged > 0 && target > 0) {
        todayProgressRatio = Math.min(1, todayLogged / target);
      }
    }

    if (todayProgressRatio > 0) {
      const dayStart = diffMinutes(todayStartIso, startAt) > 0 ? startAt : todayStartIso;
      const dayEnd = diffMinutes(endAt, todayEndIso) > 0 ? endAt : todayEndIso;
      const daySpanMins = diffMinutes(dayStart, dayEnd);
      if (daySpanMins > 0) {
        const fillMins = Math.max(1, Math.round(daySpanMins * todayProgressRatio));
        const dayFillEnd = addMinutes(dayStart, fillMins);
        const clampedDayFillEnd = diffMinutes(dayFillEnd, dayEnd) > 0 ? dayFillEnd : dayEnd;

        if (diffMinutes(dayStart, clampedDayFillEnd) > 0) {
          const prev = segments[segments.length - 1];
          if (prev && diffMinutes(dayStart, prev.endIso) >= 0) {
            if (diffMinutes(prev.endIso, clampedDayFillEnd) > 0) {
              prev.endIso = clampedDayFillEnd;
            }
          } else {
            segments.push({
              startIso: dayStart,
              endIso: clampedDayFillEnd,
              kind: 'today',
            });
          }
        }
      }
    }
  }

  return segments;
}
