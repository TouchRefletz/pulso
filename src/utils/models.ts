import type {
  ColorTheme,
  EnergyLevel,
  PatternStyle,
  SortByMode,
  TaskNode,
  TaskPriority,
  TaskStatus,
  UrgencyModel,
} from '../types';
import { diffHours, nowLocalDateTime, parseLocalDateTime, toLocalDateTime } from './time';
import {
  computeContinuousProgress,
  computeStreakStats,
  formatShortWeekdayWithDate,
  getContinuousCycleRange,
  getNextScheduledDate,
  isContinuousChildDoneOnDate,
  resolveEffectiveCycleDate,
} from './recurrence';

export interface ColorThemeSpec {
  id: ColorTheme;
  label: string;
  rgb: [number, number, number];
  highlightRgb: [number, number, number];
  swatch: string;
}

export const COLOR_THEMES: Record<ColorTheme, ColorThemeSpec> = {
  indigo: {
    id: 'indigo',
    label: 'Índigo',
    rgb: [94, 92, 230],
    highlightRgb: [148, 146, 255],
    swatch: '#5E5CE6',
  },
  blue: {
    id: 'blue',
    label: 'Azul',
    rgb: [10, 132, 255],
    highlightRgb: [90, 180, 255],
    swatch: '#0A84FF',
  },
  violet: {
    id: 'violet',
    label: 'Violeta',
    rgb: [191, 90, 242],
    highlightRgb: [222, 146, 255],
    swatch: '#BF5AF2',
  },
  rose: {
    id: 'rose',
    label: 'Carmim',
    rgb: [255, 55, 95],
    highlightRgb: [255, 118, 145],
    swatch: '#FF375F',
  },
  amber: {
    id: 'amber',
    label: 'Âmbar',
    rgb: [255, 159, 10],
    highlightRgb: [255, 198, 92],
    swatch: '#FF9F0A',
  },
  emerald: {
    id: 'emerald',
    label: 'Esmeralda',
    rgb: [48, 209, 88],
    highlightRgb: [108, 235, 140],
    swatch: '#30D158',
  },
  cyan: {
    id: 'cyan',
    label: 'Ciano',
    rgb: [100, 210, 255],
    highlightRgb: [164, 232, 255],
    swatch: '#64D2FF',
  },
};

export interface UrgencyModelSpec {
  id: UrgencyModel;
  name: string;
  science: string;
  description: string;
}

export const URGENCY_MODELS: UrgencyModelSpec[] = [
  {
    id: 'hyperbolic',
    name: 'Hiperbólico',
    science: 'Desconto Hiperbólico (Ainslie/Mazur)',
    description: 'Calmo no início e intensifica rápido perto do prazo final.',
  },
  {
    id: 'exponential',
    name: 'Exponencial',
    science: 'Lei de Parkinson (t^2.4)',
    description: 'Pressão cresce de forma acelerada conforme o tempo encurta.',
  },
  {
    id: 'linear',
    name: 'Linear',
    science: 'Ritmo Proporcional',
    description: 'Aumento constante e uniforme de prioridade do começo ao fim.',
  },
  {
    id: 'goal-gradient',
    name: 'Gradiente de Meta',
    science: 'Curva S (Kivetz / Hull)',
    description: 'Arranque suave com aceleração decisiva na reta final.',
  },
  {
    id: 'adaptive',
    name: 'Adaptativo',
    science: 'Progresso vs. Tempo Real',
    description: 'Antecipa a cor intensa se o avanço estiver atrás de Agora.',
  },
];

export function evaluateUrgency(
  model: UrgencyModel,
  t: number,
  progressRatio: number,
  nowRatio: number
): number {
  const x = Math.max(0, Math.min(1, t));
  let u = x;

  switch (model) {
    case 'hyperbolic': {
      const k = 5.5;
      u = 1 / (1 + k * (1 - x));
      const minU = 1 / (1 + k);
      u = (u - minU) / (1 - minU);
      break;
    }
    case 'exponential': {
      u = Math.pow(x, 2.4);
      break;
    }
    case 'linear': {
      u = x;
      break;
    }
    case 'goal-gradient': {
      const shifted = (x - 0.52) * 7.5;
      const sig = 1 / (1 + Math.exp(-shifted));
      const sig0 = 1 / (1 + Math.exp(-(-0.52 * 7.5)));
      const sig1 = 1 / (1 + Math.exp(-(0.48 * 7.5)));
      u = (sig - sig0) / (sig1 - sig0);
      break;
    }
    case 'adaptive': {
      const lag = Math.max(0, Math.min(0.65, nowRatio - progressRatio));
      const base = Math.pow(x, 1.85);
      u = Math.min(1, base + lag * (0.45 + 0.55 * x));
      break;
    }
  }

  return 0.14 + u * 0.86;
}

export function buildUrgencyGradient(
  color: ColorTheme,
  model: UrgencyModel,
  progressRatio: number,
  nowRatio: number,
  isCompleted: boolean = false
): string {
  const theme = COLOR_THEMES[color] || COLOR_THEMES.indigo;
  const [r0, g0, b0] = theme.rgb;
  const [r1, g1, b1] = theme.highlightRgb;

  if (isCompleted) {
    return `linear-gradient(90deg, rgba(${r0}, ${g0}, ${b0}, 0.26) 0%, rgba(${r0}, ${g0}, ${b0}, 0.38) 100%)`;
  }

  const stops: string[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = evaluateUrgency(model, t, progressRatio, nowRatio);
    const mix = Math.max(0, (u - 0.55) / 0.45);
    const r = Math.round(r0 + (r1 - r0) * mix * 0.35);
    const g = Math.round(g0 + (g1 - g0) * mix * 0.35);
    const b = Math.round(b0 + (b1 - b0) * mix * 0.35);
    const alpha = (0.16 + u * 0.72).toFixed(3);
    stops.push(`rgba(${r}, ${g}, ${b}, ${alpha}) ${Math.round(t * 100)}%`);
  }

  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export function getCurvePointAt(
  model: UrgencyModel,
  t: number,
  progressRatio: number,
  nowRatio: number,
  width: number,
  height: number
): { x: number; y: number } {
  const padX = 4;
  const padY = 5;
  const w = width - padX * 2;
  const h = height - padY * 2;
  const clampedT = Math.max(0, Math.min(1, t));
  const u = evaluateUrgency(model, clampedT, progressRatio, nowRatio);
  const norm = (u - 0.14) / 0.86;
  return {
    x: Number((padX + clampedT * w).toFixed(1)),
    y: Number((padY + (1 - norm) * h).toFixed(1)),
  };
}

export function buildCurvePolylinePoints(
  model: UrgencyModel,
  progressRatio: number,
  nowRatio: number,
  width: number,
  height: number
): string {
  const pts: string[] = [];
  const samples = 24;

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = getCurvePointAt(model, t, progressRatio, nowRatio, width, height);
    pts.push(`${pt.x},${pt.y}`);
  }
  return pts.join(' ');
}

export interface PatternSpec {
  id: PatternStyle;
  label: string;
}

export const PATTERN_STYLES: PatternSpec[] = [
  { id: 'stars', label: 'Estrelas' },
  { id: 'stripes', label: 'Listras' },
  { id: 'dots', label: 'Pontos' },
  { id: 'solid', label: 'Vidro' },
];

const PATTERN_CSS_CACHE: Partial<
  Record<PatternStyle, { backgroundImage: string; backgroundSize: string }>
> = {};

export function getPatternBackgroundCss(pattern: PatternStyle): {
  backgroundImage: string;
  backgroundSize: string;
} {
  const cached = PATTERN_CSS_CACHE[pattern];
  if (cached) return cached;

  let res: { backgroundImage: string; backgroundSize: string };
  switch (pattern) {
    case 'stars': {
      // Crisp staggered 4-point geometric star pattern (28x28) clearly visible across the completed span
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'><path d='M7 2.4 L8.1 5.9 L11.6 7 L8.1 8.1 L7 11.6 L5.9 8.1 L2.4 7 L5.9 5.9 Z' fill='rgba(255,255,255,0.52)'/><path d='M21 16.4 L21.85 19.15 L24.6 20 L21.85 20.85 L21 23.6 L20.15 20.85 L17.4 20 L20.15 19.15 Z' fill='rgba(255,255,255,0.34)'/></svg>`;
      res = {
        backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
        backgroundSize: '28px 28px',
      };
      break;
    }
    case 'stripes': {
      // Crisp architectural 45-degree diagonal lines
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M-2 12 L12 -2 M0 14 L14 0' stroke='rgba(255,255,255,0.28)' stroke-width='2'/></svg>`;
      res = {
        backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
        backgroundSize: '12px 12px',
      };
      break;
    }
    case 'dots': {
      // Clean Swiss dot matrix
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10'><circle cx='3' cy='3' r='1.4' fill='rgba(255,255,255,0.40)'/><circle cx='8' cy='8' r='1.1' fill='rgba(255,255,255,0.24)'/></svg>`;
      res = {
        backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
        backgroundSize: '10px 10px',
      };
      break;
    }
    case 'solid': {
      res = {
        backgroundImage: 'none',
        backgroundSize: 'auto',
      };
      break;
    }
  }
  PATTERN_CSS_CACHE[pattern] = res;
  return res;
}

export interface TaskProgressDetail {
  progress: number;
  requiredTotal: number;
  requiredDone: number;
  optionalTotal: number;
  optionalDone: number;
  optionalRemaining: number;
  allRequiredDone: boolean;
  hasPendingOptionals: boolean;
  bonusRatio: number;
  pendingOptionalTitles: string[];
}

export function getTaskProgressDetail(
  node: TaskNode,
  nowAt: string = nowLocalDateTime()
): TaskProgressDetail {
  if (node.mode === 'numeric') {
    const target = node.targetValue ?? 0;
    const current = node.currentValue ?? 0;
    const progress = target <= 0 ? 0 : Math.min(100, Math.round((current / target) * 100));
    return {
      progress,
      requiredTotal: 0,
      requiredDone: 0,
      optionalTotal: 0,
      optionalDone: 0,
      optionalRemaining: 0,
      allRequiredDone: progress >= 100,
      hasPendingOptionals: false,
      bonusRatio: 0,
      pendingOptionalTitles: [],
    };
  }

  if (node.kind === 'continuous') {
    if (node.mode === 'checklist' && node.children.length > 0) {
      const cycleDate = resolveEffectiveCycleDate(node, nowAt).targetDate;
      const required = node.children.filter((c) => !c.optional);
      const optional = node.children.filter((c) => c.optional);
      const reqDone = required.filter((c) => isContinuousChildDoneOnDate(c, cycleDate)).length;
      const optPending = optional.filter((c) => !isContinuousChildDoneOnDate(c, cycleDate));
      const optDone = optional.length - optPending.length;
      const effectiveList = required.length > 0 ? required : node.children;
      const effectiveDone =
        required.length > 0
          ? reqDone
          : node.children.filter((c) => isContinuousChildDoneOnDate(c, cycleDate)).length;
      const progress = Math.round((effectiveDone / effectiveList.length) * 100);
      return {
        progress,
        requiredTotal: required.length,
        requiredDone: reqDone,
        optionalTotal: optional.length,
        optionalDone: optDone,
        optionalRemaining: optPending.length,
        allRequiredDone: progress >= 100,
        hasPendingOptionals: optPending.length > 0,
        bonusRatio: optional.length > 0 ? optDone / optional.length : 0,
        pendingOptionalTitles: optPending.map((c) => c.title),
      };
    }
    const progress = computeContinuousProgress(node, nowAt);
    return {
      progress,
      requiredTotal: 0,
      requiredDone: 0,
      optionalTotal: 0,
      optionalDone: 0,
      optionalRemaining: 0,
      allRequiredDone: progress >= 100,
      hasPendingOptionals: false,
      bonusRatio: 0,
      pendingOptionalTitles: [],
    };
  }

  if (node.children.length === 0) {
    const progress = node.done ? 100 : 0;
    return {
      progress,
      requiredTotal: 0,
      requiredDone: 0,
      optionalTotal: 0,
      optionalDone: 0,
      optionalRemaining: 0,
      allRequiredDone: progress >= 100,
      hasPendingOptionals: false,
      bonusRatio: 0,
      pendingOptionalTitles: [],
    };
  }

  const required = node.children.filter((c) => !c.optional);
  const optional = node.children.filter((c) => c.optional);
  const reqDone = required.filter((c) => getTaskProgress(c, nowAt) === 100).length;
  const optPending = optional.filter((c) => getTaskProgress(c, nowAt) < 100);
  const optDone = optional.length - optPending.length;
  const effectiveList = required.length > 0 ? required : node.children;
  const total = effectiveList.reduce((sum, child) => sum + getTaskProgress(child, nowAt), 0);
  const progress = Math.round(total / effectiveList.length);

  return {
    progress,
    requiredTotal: required.length,
    requiredDone: reqDone,
    optionalTotal: optional.length,
    optionalDone: optDone,
    optionalRemaining: optPending.length,
    allRequiredDone: progress >= 100,
    hasPendingOptionals: optPending.length > 0,
    bonusRatio: optional.length > 0 ? optDone / optional.length : 0,
    pendingOptionalTitles: optPending.map((c) => c.title),
  };
}

export function getTaskProgress(node: TaskNode, nowAt: string = nowLocalDateTime()): number {
  return getTaskProgressDetail(node, nowAt).progress;
}

export function getTaskNowRatio(
  node: TaskNode,
  nowAt: string,
  endAtOverride?: string
): number {
  const effectiveEnd = endAtOverride ?? node.endAt;
  const total = Math.max(0.25, diffHours(node.startAt, effectiveEnd));
  const elapsed = diffHours(node.startAt, nowAt);
  return Math.max(0, Math.min(1, elapsed / total));
}

export function isTaskOverdue(node: TaskNode, nowAt: string): boolean {
  if (node.kind === 'continuous' || node.inbox || node.archived) return false;
  return node.endAt < nowAt && getTaskProgress(node, nowAt) < 100;
}

export const PRIORITY_SPECS: Array<{
  id: TaskPriority;
  label: string;
  short: string;
  color: string;
}> = [
  { id: 1, label: 'Crítica', short: 'P1', color: '#FF453A' },
  { id: 2, label: 'Alta', short: 'P2', color: '#FF9F0A' },
  { id: 3, label: 'Média', short: 'P3', color: '#0A84FF' },
  { id: 4, label: 'Baixa', short: 'P4', color: '#71717A' },
];

export const STATUS_SPECS: Array<{
  id: TaskStatus;
  label: string;
  color: string;
}> = [
  { id: 'todo', label: 'A fazer', color: '#71717A' },
  { id: 'in_progress', label: 'Em andamento', color: '#0A84FF' },
  { id: 'blocked', label: 'Bloqueado', color: '#FF453A' },
  { id: 'review', label: 'Em revisão', color: '#BF5AF2' },
  { id: 'done', label: 'Concluído', color: '#30D158' },
];

export interface ContinuousCycleUrgency {
  state: 'pending_today' | 'done_today' | 'rest_today' | 'paused' | 'not_due_today';
  urgency: number; // 0..1
  cycleRatio: number; // 0..1
  label: string;
  nextCycleLabel: string | null;
  doneAdvancedLabel?: string | null;
  targetCycleDate?: string;
  pausedUntilDate?: string;
  pauseReason?: string;
}

export function getContinuousCycleUrgency(
  node: TaskNode,
  nowAt: string
): ContinuousCycleUrgency {
  const cycle = getContinuousCycleRange(node, nowAt);
  const nextIso = getNextScheduledDate(node, nowAt);
  const nextCycleLabel = nextIso ? formatShortWeekdayWithDate(nextIso) : null;

  if (cycle.isDoneToday) {
    if (cycle.isAdvancedCycle && cycle.isDoneForCycle) {
      const doneCycleLabel = formatShortWeekdayWithDate(cycle.targetCycleDate);
      return {
        state: 'done_today',
        urgency: 0.08,
        cycleRatio: 1,
        label: nextCycleLabel
          ? `Ciclo de ${doneCycleLabel} concluído adiantado · próximo: ${nextCycleLabel}`
          : `Ciclo de ${doneCycleLabel} concluído adiantado`,
        nextCycleLabel,
        doneAdvancedLabel: `Feito (${doneCycleLabel})`,
        targetCycleDate: cycle.targetCycleDate,
      };
    }
    return {
      state: 'done_today',
      urgency: 0.08,
      cycleRatio: 1,
      label: nextCycleLabel
        ? `Feito hoje · próximo ciclo: ${nextCycleLabel}`
        : 'Feito hoje · prioridade zerada até o próximo ciclo',
      nextCycleLabel,
      doneAdvancedLabel: null,
      targetCycleDate: cycle.targetCycleDate,
    };
  }

  if (cycle.isPausedToday && cycle.activePause) {
    const resumeDay = cycle.activePause.resumeDate.slice(0, 10);
    const resumeLabel = formatShortWeekdayWithDate(resumeDay);
    const reasonPart = cycle.activePause.reason ? ` · ${cycle.activePause.reason}` : '';
    const label =
      nextCycleLabel && nextIso !== resumeDay
        ? `Pausada até ${resumeLabel}${reasonPart} · próx. ciclo: ${nextCycleLabel}`
        : `Pausada até ${resumeLabel}${reasonPart} · streak preservado`;
    return {
      state: 'paused',
      urgency: 0.04,
      cycleRatio: 0,
      label,
      nextCycleLabel,
      targetCycleDate: cycle.targetCycleDate,
      pausedUntilDate: resumeDay,
      pauseReason: cycle.activePause.reason,
    };
  }

  if (cycle.isRestToday) {
    return {
      state: 'rest_today',
      urgency: 0.06,
      cycleRatio: 1,
      label:
        cycle.isAdvancedCycle && cycle.isRestForCycle
          ? `Ciclo de ${formatShortWeekdayWithDate(cycle.targetCycleDate)} em folga · streak salvo`
          : 'Dia de folga · prioridade pausada (streak salvo)',
      nextCycleLabel,
      targetCycleDate: cycle.targetCycleDate,
    };
  }

  if (!cycle.isDueToday) {
    return {
      state: 'not_due_today',
      urgency: 0.12,
      cycleRatio: 0,
      label: nextCycleLabel
        ? `Não repete hoje · próximo ciclo: ${nextCycleLabel}`
        : 'Fora do ciclo de hoje',
      nextCycleLabel,
      targetCycleDate: cycle.targetCycleDate,
    };
  }

  const nowD = parseLocalDateTime(nowAt);
  const startD = parseLocalDateTime(node.startAt);
  const nowMins = nowD.getHours() * 60 + nowD.getMinutes();
  const schedMins = startD.getHours() * 60 + startD.getMinutes();
  const cycleStartMins = Math.min(360, schedMins); // 06:00 or earlier scheduled hour
  const cycleEndMins = 23 * 60 + 30;

  let cycleRatio =
    nowMins <= cycleStartMins
      ? 0.05
      : Math.max(0, Math.min(1, (nowMins - cycleStartMins) / Math.max(60, cycleEndMins - cycleStartMins)));

  if (nowMins >= schedMins && schedMins > cycleStartMins) {
    // Once the scheduled time passes today, lift floor smoothly so the cycle visibly presses
    cycleRatio = Math.max(cycleRatio, Math.min(1, 0.35 + ((nowMins - schedMins) / Math.max(60, cycleEndMins - schedMins)) * 0.65));
  }

  const rawU = evaluateUrgency(node.urgencyModel, cycleRatio, 0, cycleRatio);
  const normU = (rawU - 0.14) / 0.86;
  const streak = computeStreakStats(node, nowAt).currentStreak;
  const streakBoost = streak >= 3 ? 0.1 : 0;
  const urgency = Math.min(1, Math.max(0.22, Number((normU + streakBoost).toFixed(3))));
  const pct = Math.round(urgency * 100);

  return {
    state: 'pending_today',
    urgency,
    cycleRatio,
    label:
      streak >= 3
        ? `Urgência de hoje: ${pct}% · ${streak}d de streak em jogo`
        : `Urgência de hoje: ${pct}% (sobe ao longo do ciclo)`,
    nextCycleLabel,
    targetCycleDate: cycle.targetCycleDate,
  };
}

export function buildContinuousUrgencyGradient(
  node: TaskNode,
  nowAt: string,
  nowRatio: number
): { background: string; cycleUrgency: ContinuousCycleUrgency } {
  const cycleUrgency = getContinuousCycleUrgency(node, nowAt);
  const theme = COLOR_THEMES[node.color] || COLOR_THEMES.indigo;
  const [r0, g0, b0] = theme.rgb;
  const [r1, g1, b1] = theme.highlightRgb;

  if (cycleUrgency.state !== 'pending_today') {
    const background = `linear-gradient(90deg, rgba(${r0}, ${g0}, ${b0}, 0.20) 0%, rgba(${r0}, ${g0}, ${b0}, 0.25) 55%, rgba(${r0}, ${g0}, ${b0}, 0.09) 100%)`;
    return { background, cycleUrgency };
  }

  const peakAlpha = 0.24 + cycleUrgency.urgency * 0.64;
  const peakMix = Math.max(0, (cycleUrgency.urgency - 0.4) / 0.6);
  const anchor = Math.max(0.08, Math.min(0.92, nowRatio));

  const stops: string[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let intensity: number;
    if (t <= anchor) {
      const k = t / anchor;
      intensity = 0.28 + k * 0.72;
    } else {
      const k = (t - anchor) / Math.max(0.05, 1 - anchor);
      intensity = Math.max(0.14, 1 - Math.pow(k, 0.8) * 0.86);
    }
    const r = Math.round(r0 + (r1 - r0) * peakMix * intensity * 0.38);
    const g = Math.round(g0 + (g1 - g0) * peakMix * intensity * 0.38);
    const b = Math.round(b0 + (b1 - b0) * peakMix * intensity * 0.38);
    const alpha = Math.max(0.1, peakAlpha * intensity).toFixed(3);
    stops.push(`rgba(${r}, ${g}, ${b}, ${alpha}) ${Math.round(t * 100)}%`);
  }

  return {
    background: `linear-gradient(90deg, ${stops.join(', ')})`,
    cycleUrgency,
  };
}

export type TaskPriorityTier = 'pinned' | 'critical' | 'active' | 'distant' | 'bonus_only' | 'done';

export function getTaskPriorityTier(node: TaskNode, nowAt: string): TaskPriorityTier {
  if (node.kind === 'continuous') {
    if (node.pinned) return 'pinned';
    const cycle = getContinuousCycleUrgency(node, nowAt);
    if (cycle.state === 'pending_today') return 'critical';
    if (cycle.state === 'not_due_today' || cycle.state === 'paused') return 'distant';
    return 'done';
  }

  const detail = getTaskProgressDetail(node, nowAt);
  const isPastEnd = node.endAt < nowAt;
  if (detail.progress >= 100) {
    if (detail.hasPendingOptionals && !isPastEnd) return 'bonus_only';
    return 'done';
  }

  if (node.pinned) return 'pinned';
  const hoursUntilStart = diffHours(nowAt, node.startAt);
  const hoursUntilEnd = diffHours(nowAt, node.endAt);
  if (isTaskOverdue(node, nowAt) || hoursUntilEnd <= 48) return 'critical';
  if (hoursUntilStart <= 24 * 7) return 'active';
  return 'distant';
}

export function computeTaskSortScore(node: TaskNode, nowAt: string): number {
  const prioBonus = (5 - (node.priority ?? 3)) * 1.5;
  const pinBoost = node.pinned ? 200 : 0;

  if (node.kind === 'continuous') {
    const cycle = getContinuousCycleUrgency(node, nowAt);
    if (cycle.state === 'pending_today') {
      return pinBoost + 70 + cycle.urgency * 20 + prioBonus;
    }
    if (cycle.state === 'not_due_today') {
      const nextIso = getNextScheduledDate(node, nowAt);
      const daysUntilNext = nextIso
        ? Math.max(1, diffHours(nowAt, `${nextIso}T00:00`) / 24)
        : 30;
      return pinBoost + 30 + 15 / (1 + daysUntilNext) + prioBonus * 0.5;
    }
    if (cycle.state === 'done_today') {
      return -20 + prioBonus * 0.2;
    }
    if (cycle.state === 'paused') {
      return -35 + prioBonus * 0.2;
    }
    return -30 + prioBonus * 0.2;
  }

  const detail = getTaskProgressDetail(node, nowAt);
  const tier = getTaskPriorityTier(node, nowAt);

  if (tier === 'done') {
    return -100 + parseLocalDateTime(node.endAt).getTime() / 1e12;
  }

  if (tier === 'bonus_only') {
    const daysLeft = Math.max(0, diffHours(nowAt, node.endAt) / 24);
    return 5 + prioBonus * 0.3 + 1 / (1 + daysLeft);
  }

  if (isTaskOverdue(node, nowAt)) {
    const overdueDays = Math.abs(diffHours(nowAt, node.endAt)) / 24;
    return pinBoost + 90 + prioBonus + Math.min(10, overdueDays);
  }

  if (tier === 'critical' || tier === 'active') {
    const hoursLeft = Math.max(0.5, diffHours(nowAt, node.endAt));
    const urgencyProximity = 25 / (1 + hoursLeft / 48);
    const ratio = getTaskNowRatio(node, nowAt);
    const lag = Math.max(0, ratio - detail.progress / 100);
    return pinBoost + 45 + urgencyProximity + lag * 18 + prioBonus;
  }

  const daysUntilStart = Math.max(7, diffHours(nowAt, node.startAt) / 24);
  return pinBoost + 20 + 18 / (1 + daysUntilStart / 14) + prioBonus * 0.4;
}

export function sortTasksList(
  list: TaskNode[],
  sortBy: SortByMode,
  nowAt: string
): TaskNode[] {
  const copy = [...list];
  copy.sort((a, b) => {
    if (sortBy === 'manual') {
      return (a.order ?? 0) - (b.order ?? 0) || a.startAt.localeCompare(b.startAt);
    }
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    switch (sortBy) {
      case 'urgency':
        return computeTaskSortScore(b, nowAt) - computeTaskSortScore(a, nowAt);
      case 'deadline':
        return a.endAt.localeCompare(b.endAt);
      case 'start':
        return a.startAt.localeCompare(b.startAt);
      case 'progress':
        return getTaskProgress(a, nowAt) - getTaskProgress(b, nowAt);
    }
  });
  return copy;
}

export function getAdaptiveNumericPace(node: TaskNode, nowAt: string): {
  remaining: number;
  daysLeft: number;
  perDay: number;
} {
  const target = node.targetValue ?? 0;
  const current = node.currentValue ?? 0;
  const remaining = Math.max(0, target - current);
  const hoursLeft = Math.max(1, diffHours(nowAt, node.endAt));
  const daysLeft = Math.max(1, Math.ceil(hoursLeft / 24));
  return {
    remaining,
    daysLeft,
    perDay: remaining / daysLeft,
  };
}

export const NUMERIC_UNIT_PRESETS = ['R$', 'sessões', 'páginas', 'aulas', 'km', 'h'] as const;

export function getSmartNumericSteps(
  targetValue: number,
  dailyPace: number
): { dailyStep: number; quickSteps: number[] } {
  const safeTarget = Math.max(1, targetValue || 1);
  let dailyStep = 1;
  if (dailyPace > 0) {
    if (dailyPace < 10) {
      dailyStep = Math.max(1, Math.round(dailyPace));
    } else if (dailyPace < 100) {
      dailyStep = Math.max(5, Math.round(dailyPace / 5) * 5);
    } else {
      dailyStep = Math.max(10, Math.round(dailyPace / 10) * 10);
    }
  }

  let quickSteps: number[];
  if (safeTarget <= 25) {
    quickSteps = [1, 2, 5];
  } else if (safeTarget <= 150) {
    quickSteps = [1, 5, 10];
  } else if (safeTarget <= 600) {
    quickSteps = [10, 25, 50];
  } else {
    quickSteps = [10, 50, 100];
  }

  return { dailyStep, quickSteps };
}

export function formatNumericValue(value: number, unit?: string): string {
  const u = (unit || '').trim();
  const formatted = Number.isInteger(value)
    ? value.toLocaleString('pt-BR')
    : value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (u === 'R$' || u === '$') return `${u} ${formatted}`;
  return u ? `${formatted} ${u}` : formatted;
}

export interface EnergySpec {
  id: EnergyLevel;
  label: string;
  shortLabel: string;
  description: string;
  weight: number;
}

export const ENERGY_SPECS: EnergySpec[] = [
  {
    id: 'high',
    label: 'Profundo',
    shortLabel: 'Profundo',
    description: 'Foco analítico e alta concentração',
    weight: 1.5,
  },
  {
    id: 'medium',
    label: 'Fluxo',
    shortLabel: 'Fluxo',
    description: 'Ritmo constante de execução',
    weight: 1.0,
  },
  {
    id: 'low',
    label: 'Leve',
    shortLabel: 'Leve',
    description: 'Baixo atrito, ideal para energia baixa',
    weight: 0.5,
  },
];

export function getEnergyWeight(energy?: EnergyLevel): number {
  switch (energy) {
    case 'high':
      return 1.5;
    case 'low':
      return 0.5;
    default:
      return 1.0;
  }
}

export function computeDayCognitiveLoad(
  nodes: TaskNode[],
  dayStart: Date,
  nodesPreFiltered: boolean = false
): { count: number; loadScore: number; level: 'calm' | 'busy' | 'overload' } {
  const dayStartIso = toLocalDateTime(
    new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate(), 0, 0, 0, 0)
  );
  const dayEndIso = toLocalDateTime(
    new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate(), 23, 59, 0, 0)
  );

  let count = 0;
  let loadScore = 0;
  for (const n of nodes) {
    if (n.startAt <= dayEndIso && n.endAt >= dayStartIso && (nodesPreFiltered || getTaskProgress(n) < 100)) {
      count += 1;
      loadScore += getEnergyWeight(n.energy);
    }
  }

  const level: 'calm' | 'busy' | 'overload' =
    loadScore > 4.2 ? 'overload' : loadScore >= 2.5 ? 'busy' : 'calm';

  return { count, loadScore, level };
}

export function formatFocusedDuration(minutes?: number): string {
  const mins = Math.max(0, Math.round(minutes ?? 0));
  if (mins === 0) return '0 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}
