import type { HistorySnapshot, TaskNode } from '../types';

const SNAPSHOTS_KEY = 'pulso_snapshots_v1';
const MAX_SNAPSHOTS = 5;

export interface UndoRedoStack {
  past: TaskNode[][];
  future: TaskNode[][];
}

export function pushHistoryState(
  stack: UndoRedoStack,
  previousTasks: TaskNode[],
  limit: number = 50
): UndoRedoStack {
  const nextPast = [...stack.past, previousTasks];
  if (nextPast.length > limit) {
    nextPast.shift();
  }
  return {
    past: nextPast,
    future: [],
  };
}

export function loadLocalSnapshots(): HistorySnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistorySnapshot[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalSnapshot(tasks: TaskNode[], label: string): HistorySnapshot[] {
  try {
    const current = loadLocalSnapshots();
    const nextEntry: HistorySnapshot = {
      id: `snap-${Date.now()}`,
      createdAt: new Date().toISOString(),
      label,
      taskCount: tasks.length,
      tasks,
    };
    const updated = [nextEntry, ...current].slice(0, MAX_SNAPSHOTS);
    localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return loadLocalSnapshots();
  }
}
