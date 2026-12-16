export type ColorTheme =
  | 'indigo'
  | 'blue'
  | 'violet'
  | 'rose'
  | 'amber'
  | 'emerald'
  | 'cyan';

export type PatternStyle = 'stars' | 'stripes' | 'dots' | 'solid';

export type UrgencyModel =
  | 'hyperbolic'
  | 'exponential'
  | 'linear'
  | 'goal-gradient'
  | 'adaptive';

export type TaskMode = 'checklist' | 'numeric';

export type EnergyLevel = 'high' | 'medium' | 'low';

export type PulseTimerMode = 'pomodoro' | 'deep' | 'flow' | 'break';

export type AmbientSound = 'off' | 'rain' | 'brown' | 'cafe';

export type TaskKind = 'deadline' | 'continuous';

export type TaskPriority = 1 | 2 | 3 | 4;

export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'review' | 'done';

export type AppView = 'timeline' | 'eisenhower' | 'kanban' | 'calendar' | 'habits';

export type GroupByMode = 'kind' | 'horizon' | 'space' | 'priority' | 'energy' | 'none';

export type SortByMode = 'urgency' | 'deadline' | 'start' | 'progress' | 'manual';

export type ThemeMode = 'obsidian' | 'graphite' | 'oled' | 'light';

export type RecurrenceFreq =
  | 'daily'
  | 'weekdays'
  | 'weekly_days'
  | 'interval'
  | 'times_per_week'
  | 'monthly';

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  interval?: number;      // Every N days
  daysOfWeek?: number[];  // 0 (Sun) .. 6 (Sat)
  timesPerWeek?: number;
  dayOfMonth?: number;    // 1..31
}

export interface RecurrencePause {
  id: string;
  startDate: string;  // YYYY-MM-DD (inclusive)
  resumeDate: string; // YYYY-MM-DD (exclusive: first day active again)
  reason?: string;
}

export interface TaskLink {
  id: string;
  label: string;
  url: string;
}

export interface NumericLogEntry {
  id: string;
  date: string; // YYYY-MM-DDTHH:mm
  delta: number;
  note?: string;
}

export interface ReminderConfig {
  offsetMinutes: number; // 0 = exact time, 15 = 15m before, 60 = 1h before, 1440 = 1d before
  firedAt?: string;
}

export interface PulseSession {
  nodeId: string;
  mode: PulseTimerMode;
  startedAtMs: number;
  durationSec: number; // 1500 (25m), 3000 (50m), 300 (5m break), 0 (flow)
  elapsedBeforePauseSec: number;
  running: boolean;
  ambientSound?: AmbientSound;
}

export interface TaskNode {
  id: string;
  title: string;
  notes: string;
  color: ColorTheme;
  pattern: PatternStyle;
  urgencyModel: UrgencyModel;
  mode: TaskMode;
  kind: TaskKind;
  done: boolean;
  startAt: string; // Local YYYY-MM-DDTHH:mm
  endAt: string;   // Local YYYY-MM-DDTHH:mm
  expanded?: boolean;
  isMilestone?: boolean;
  optional?: boolean;
  indefinite?: boolean;       // For continuous tasks with no end date
  dailyTime?: string;         // Optional HH:mm start time for recurring cycles
  dailyEndTime?: string;      // Optional HH:mm end time for recurring cycles
  recurrence?: RecurrenceRule;
  completedDates?: string[]; // YYYY-MM-DD cycle check-ins for continuous tasks
  restDates?: string[];      // YYYY-MM-DD rest days without breaking streak
  pauseRanges?: RecurrencePause[]; // Date ranges where recurring schedule is paused
  targetValue?: number;
  currentValue?: number;
  unit?: string;
  numericLogs?: NumericLogEntry[];
  energy?: EnergyLevel;
  trigger?: string;
  focusedMinutes?: number;
  estimatedMinutes?: number;
  tags?: string[];
  space?: string;
  priority?: TaskPriority;
  status?: TaskStatus;
  pinned?: boolean;
  archived?: boolean;
  inbox?: boolean;
  order?: number;
  laneGroupId?: string;
  soloRow?: boolean;
  dependsOn?: string[];
  links?: TaskLink[];
  reminder?: ReminderConfig;
  externalId?: string;
  children: TaskNode[];
}

export interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  clickX: number;
}

export interface SavedView {
  id: string;
  name: string;
  groupBy: GroupByMode;
  sortBy: SortByMode;
  kindFilter: TaskKind | 'all';
  spaceFilter: string | 'all';
  energyFilter: EnergyLevel | 'all';
  tagFilter: string | 'all';
}

export interface TaskTemplate {
  id: string;
  name: string;
  description: string;
  root: TaskNode;
}

export interface RoutineZone {
  id: string;
  label: string;
  startHour: number; // 0..23
  endHour: number;   // 1..24
  color: string;
}

export interface HistorySnapshot {
  id: string;
  createdAt: string;
  label: string;
  taskCount: number;
  tasks: TaskNode[];
}

export const DEFAULT_LIST_NAME = 'Caixa de Entrada';

export function getTaskListName(node: { space?: string }): string {
  const s = node.space?.trim();
  if (!s || s.toLowerCase() === 'inbox' || s.toLowerCase() === 'caixa de entrada') {
    return DEFAULT_LIST_NAME;
  }
  return s;
}
