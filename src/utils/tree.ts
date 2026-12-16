import type {
  ColorTheme,
  EnergyLevel,
  PatternStyle,
  RecurrencePause,
  TaskKind,
  TaskMode,
  TaskNode,
  TaskPriority,
  TaskStatus,
  UrgencyModel,
} from '../types';
import { getTaskProgress } from './models';
import { addMinutes, diffMinutes } from './time';

export function findNodeById(nodes: TaskNode[], id: string): TaskNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    if (node.children.length > 0) {
      const found = findNodeById(node.children, id);
      if (found) return found;
    }
  }
  return null;
}

export function findNodePath(nodes: TaskNode[], id: string): TaskNode[] {
  for (const node of nodes) {
    if (node.id === id) return [node];
    if (node.children.length > 0) {
      const childPath = findNodePath(node.children, id);
      if (childPath.length > 0) return [node, ...childPath];
    }
  }
  return [];
}

export function findParentId(
  nodes: TaskNode[],
  id: string,
  currentParentId: string | null = null
): string | null {
  for (const node of nodes) {
    if (node.id === id) return currentParentId;
    if (node.children.length > 0) {
      const found = findParentId(node.children, id, node.id);
      if (found !== null) return found;
      // Handle case where target is direct child of root node whose parentId is node.id
      if (node.children.some((c) => c.id === id)) return node.id;
    }
  }
  return null;
}

export function updateNodeById(
  nodes: TaskNode[],
  id: string,
  updater: (node: TaskNode) => TaskNode
): TaskNode[] {
  return nodes.map((node) => {
    if (node.id === id) {
      return updater(node);
    }
    if (node.children.length > 0) {
      const nextChildren = updateNodeById(node.children, id, updater);
      if (nextChildren !== node.children) {
        return { ...node, children: nextChildren };
      }
    }
    return node;
  });
}

export function deleteNodeById(nodes: TaskNode[], id: string): TaskNode[] {
  return nodes
    .filter((node) => node.id !== id)
    .map((node) => {
      if (node.children.length === 0) return node;
      const nextChildren = deleteNodeById(node.children, id);
      return nextChildren !== node.children ? { ...node, children: nextChildren } : node;
    });
}

export function addChildToNode(
  nodes: TaskNode[],
  parentId: string,
  child: TaskNode
): TaskNode[] {
  return updateNodeById(nodes, parentId, (parent) => ({
    ...parent,
    expanded: true,
    startAt: child.startAt < parent.startAt ? child.startAt : parent.startAt,
    endAt: child.endAt > parent.endAt ? child.endAt : parent.endAt,
    children: [...parent.children, child],
  }));
}

export function shiftNodeSubtree(node: TaskNode, deltaMins: number): TaskNode {
  if (deltaMins === 0) return node;
  return {
    ...node,
    startAt: addMinutes(node.startAt, deltaMins),
    endAt: addMinutes(node.endAt, deltaMins),
    children: node.children.map((c) => shiftNodeSubtree(c, deltaMins)),
  };
}

export function clampRange(
  startAt: string,
  endAt: string,
  minAt: string,
  maxAt: string
): { startAt: string; endAt: string } {
  let s = startAt < minAt ? minAt : startAt;
  let e = endAt > maxAt ? maxAt : endAt;
  if (e <= s) {
    const minEnd = addMinutes(s, 60);
    if (minEnd <= maxAt) {
      e = minEnd;
    } else {
      e = maxAt;
      s = addMinutes(e, -60) >= minAt ? addMinutes(e, -60) : minAt;
    }
  }
  return { startAt: s, endAt: e };
}

export function setSubtreeDone(
  node: TaskNode,
  done: boolean,
  includeOptionals: boolean = true
): TaskNode {
  if (node.mode === 'numeric') {
    return node;
  }
  if (node.children.length === 0) {
    return { ...node, done };
  }
  const hasRequiredChild = node.children.some((c) => !c.optional);
  return {
    ...node,
    done,
    children: node.children.map((c) => {
      if (!includeOptionals && hasRequiredChild && c.optional) {
        return c;
      }
      return setSubtreeDone(c, done, includeOptionals);
    }),
  };
}

export function toggleNodeDoneSmart(nodes: TaskNode[], id: string): TaskNode[] {
  return updateNodeById(nodes, id, (node) => {
    if (node.children.length > 0) {
      const shouldMarkDone = getTaskProgress(node) < 100;
      return setSubtreeDone(node, shouldMarkDone, false);
    }
    return { ...node, done: !node.done };
  });
}

function containsNodeId(node: TaskNode, targetId: string): boolean {
  for (const child of node.children) {
    if (child.id === targetId || containsNodeId(child, targetId)) return true;
  }
  return false;
}

/** Ensures parent ancestors expand smoothly if a descendant range extends beyond parent bounds. */
export function syncAncestorBounds(nodes: TaskNode[], childId: string): TaskNode[] {
  return nodes.map((node) => {
    if (node.children.length === 0 || !containsNodeId(node, childId)) {
      return node;
    }
    const nextChildren = syncAncestorBounds(node.children, childId);
    if (node.kind === 'continuous') {
      return nextChildren !== node.children ? { ...node, children: nextChildren } : node;
    }
    let minStart = node.startAt;
    let maxEnd = node.endAt;
    for (const c of nextChildren) {
      if (c.startAt < minStart) minStart = c.startAt;
      if (c.endAt > maxEnd) maxEnd = c.endAt;
    }
    if (nextChildren !== node.children || minStart !== node.startAt || maxEnd !== node.endAt) {
      return {
        ...node,
        startAt: minStart,
        endAt: maxEnd,
        children: nextChildren,
      };
    }
    return node;
  });
}

export function flattenTreeWithPath(
  nodes: TaskNode[],
  ancestors: TaskNode[] = []
): Array<{ node: TaskNode; path: TaskNode[] }> {
  const out: Array<{ node: TaskNode; path: TaskNode[] }> = [];
  for (const node of nodes) {
    const path = [...ancestors, node];
    out.push({ node, path });
    if (node.children.length > 0) {
      out.push(...flattenTreeWithPath(node.children, path));
    }
  }
  return out;
}

export function expandAncestorsOf(nodes: TaskNode[], targetId: string): TaskNode[] {
  return nodes.map((node) => {
    if (node.id === targetId || node.children.length === 0) return node;
    if (!containsNodeId(node, targetId)) return node;
    return {
      ...node,
      expanded: true,
      children: expandAncestorsOf(node.children, targetId),
    };
  });
}

const VALID_COLORS = new Set<ColorTheme>(['indigo', 'blue', 'violet', 'rose', 'amber', 'emerald', 'cyan']);
const VALID_PATTERNS = new Set<PatternStyle>(['stars', 'stripes', 'dots', 'solid']);
const VALID_MODELS = new Set<UrgencyModel>(['hyperbolic', 'exponential', 'linear', 'goal-gradient', 'adaptive']);
const VALID_MODES = new Set<TaskMode>(['checklist', 'numeric']);
const VALID_ENERGIES = new Set<EnergyLevel>(['high', 'medium', 'low']);

function sanitizeImportedNode(raw: unknown): TaskNode | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    !obj.id.trim() ||
    typeof obj.title !== 'string' ||
    typeof obj.startAt !== 'string' ||
    typeof obj.endAt !== 'string'
  ) {
    return null;
  }

  const rawChildren = Array.isArray(obj.children) ? obj.children : [];
  const children: TaskNode[] = [];
  for (const c of rawChildren) {
    const parsedChild = sanitizeImportedNode(c);
    if (!parsedChild) return null;
    children.push(parsedChild);
  }

  return {
    id: obj.id,
    title: obj.title,
    notes: typeof obj.notes === 'string' ? obj.notes : '',
    color: VALID_COLORS.has(obj.color as ColorTheme) ? (obj.color as ColorTheme) : 'indigo',
    pattern: VALID_PATTERNS.has(obj.pattern as PatternStyle) ? (obj.pattern as PatternStyle) : 'stars',
    urgencyModel: VALID_MODELS.has(obj.urgencyModel as UrgencyModel)
      ? (obj.urgencyModel as UrgencyModel)
      : 'hyperbolic',
    mode: VALID_MODES.has(obj.mode as TaskMode) ? (obj.mode as TaskMode) : 'checklist',
    kind: obj.kind === 'continuous' ? ('continuous' as TaskKind) : 'deadline',
    done: Boolean(obj.done),
    startAt: obj.startAt,
    endAt: obj.endAt,
    expanded: typeof obj.expanded === 'boolean' ? obj.expanded : undefined,
    isMilestone: typeof obj.isMilestone === 'boolean' ? obj.isMilestone : undefined,
    optional: typeof obj.optional === 'boolean' ? obj.optional : undefined,
    indefinite: typeof obj.indefinite === 'boolean' ? obj.indefinite : undefined,
    dailyTime: typeof obj.dailyTime === 'string' ? obj.dailyTime : undefined,
    dailyEndTime: typeof obj.dailyEndTime === 'string' ? obj.dailyEndTime : undefined,
    recurrence: obj.recurrence && typeof obj.recurrence === 'object' ? (obj.recurrence as TaskNode['recurrence']) : undefined,
    completedDates: Array.isArray(obj.completedDates) ? (obj.completedDates as string[]) : undefined,
    restDates: Array.isArray(obj.restDates) ? (obj.restDates as string[]) : undefined,
    pauseRanges: Array.isArray(obj.pauseRanges)
      ? obj.pauseRanges.reduce<RecurrencePause[]>((acc, item) => {
          if (!item || typeof item !== 'object') return acc;
          const p = item as Record<string, unknown>;
          if (
            typeof p.id !== 'string' ||
            !p.id.trim() ||
            typeof p.startDate !== 'string' ||
            typeof p.resumeDate !== 'string'
          ) {
            return acc;
          }
          const startDate = p.startDate.slice(0, 10);
          const resumeDate = p.resumeDate.slice(0, 10);
          if (startDate >= resumeDate) return acc;
          const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : undefined;
          acc.push({ id: p.id, startDate, resumeDate, reason });
          return acc;
        }, [])
      : undefined,
    targetValue: typeof obj.targetValue === 'number' ? obj.targetValue : undefined,
    currentValue: typeof obj.currentValue === 'number' ? obj.currentValue : undefined,
    unit: typeof obj.unit === 'string' ? obj.unit : undefined,
    numericLogs: Array.isArray(obj.numericLogs) ? (obj.numericLogs as TaskNode['numericLogs']) : undefined,
    energy: VALID_ENERGIES.has(obj.energy as EnergyLevel) ? (obj.energy as EnergyLevel) : undefined,
    trigger: typeof obj.trigger === 'string' ? obj.trigger : undefined,
    focusedMinutes:
      typeof obj.focusedMinutes === 'number' && obj.focusedMinutes >= 0
        ? obj.focusedMinutes
        : undefined,
    estimatedMinutes:
      typeof obj.estimatedMinutes === 'number' && obj.estimatedMinutes >= 0
        ? obj.estimatedMinutes
        : undefined,
    tags: Array.isArray(obj.tags) ? (obj.tags as string[]) : undefined,
    space: typeof obj.space === 'string' ? obj.space : undefined,
    priority:
      typeof obj.priority === 'number' && obj.priority >= 1 && obj.priority <= 4
        ? (obj.priority as TaskPriority)
        : undefined,
    status:
      typeof obj.status === 'string' ? (obj.status as TaskStatus) : undefined,
    pinned: typeof obj.pinned === 'boolean' ? obj.pinned : undefined,
    archived: typeof obj.archived === 'boolean' ? obj.archived : undefined,
    inbox: typeof obj.inbox === 'boolean' ? obj.inbox : undefined,
    order: typeof obj.order === 'number' ? obj.order : undefined,
    dependsOn: Array.isArray(obj.dependsOn) ? (obj.dependsOn as string[]) : undefined,
    links: Array.isArray(obj.links) ? (obj.links as TaskNode['links']) : undefined,
    reminder: obj.reminder && typeof obj.reminder === 'object' ? (obj.reminder as TaskNode['reminder']) : undefined,
    externalId: typeof obj.externalId === 'string' ? obj.externalId : undefined,
    children,
  };
}

export function migrateTasksToV5(rawList: TaskNode[]): TaskNode[] {
  const migrateNode = (n: TaskNode): TaskNode => ({
    ...n,
    kind: n.kind ?? 'deadline',
    priority: n.priority ?? 3,
    status: n.status ?? (n.done ? 'done' : 'todo'),
    tags: n.tags ?? [],
    children: (n.children ?? []).map(migrateNode),
  });
  return rawList.map(migrateNode);
}

export function duplicateNodeSubtree(
  node: TaskNode,
  shiftMinutes: number = 0,
  suffix: string = ' (cópia)'
): TaskNode {
  const clone = (n: TaskNode, isRoot: boolean): TaskNode => ({
    ...n,
    id: `node-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: isRoot ? `${n.title}${suffix}` : n.title,
    done: false,
    startAt: addMinutes(n.startAt, shiftMinutes),
    endAt: addMinutes(n.endAt, shiftMinutes),
    externalId: undefined,
    children: n.children.map((c) => clone(c, false)),
  });
  return clone(node, true);
}

export function splitNodeIntoBlocks(node: TaskNode, count: number): TaskNode {
  const blocks = Math.max(2, Math.min(12, count));
  const totalMins = Math.max(blocks * 60, diffMinutes(node.startAt, node.endAt));
  const step = Math.floor(totalMins / blocks);
  const newChildren: TaskNode[] = [];

  for (let i = 0; i < blocks; i++) {
    const s = addMinutes(node.startAt, i * step);
    const e = i === blocks - 1 ? node.endAt : addMinutes(node.startAt, (i + 1) * step);
    newChildren.push({
      id: `blk-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
      title: `Bloco ${i + 1} de ${blocks}`,
      notes: '',
      color: node.color,
      pattern: node.pattern,
      urgencyModel: 'linear',
      mode: 'checklist',
      kind: 'deadline',
      done: false,
      startAt: s,
      endAt: e <= s ? addMinutes(s, 60) : e,
      children: [],
    });
  }

  return {
    ...node,
    expanded: true,
    children: [...node.children, ...newChildren],
  };
}

export function findNextFreeSlot(
  existingTasks: TaskNode[],
  anchorStartAt: string,
  durationMinutes: number
): { startAt: string; endAt: string } {
  const scheduled = existingTasks
    .filter((t) => !t.inbox && !t.archived && t.kind === 'deadline')
    .sort((a, b) => a.startAt.localeCompare(b.startAt));

  let candidateStart = anchorStartAt;
  let candidateEnd = addMinutes(candidateStart, durationMinutes);

  for (let pass = 0; pass < 40; pass++) {
    const conflict = scheduled.find(
      (t) => t.startAt < candidateEnd && t.endAt > candidateStart
    );
    if (!conflict) break;
    candidateStart = conflict.endAt;
    candidateEnd = addMinutes(candidateStart, durationMinutes);
  }
  return { startAt: candidateStart, endAt: candidateEnd };
}

export function detectHourConflicts(nodes: TaskNode[]): Set<string> {
  const deadlineBars = nodes.filter(
    (n) => !n.inbox && !n.archived && n.kind === 'deadline' && !n.isMilestone && getTaskProgress(n) < 100
  );
  const conflicted = new Set<string>();
  for (let i = 0; i < deadlineBars.length; i++) {
    for (let j = i + 1; j < deadlineBars.length; j++) {
      const a = deadlineBars[i];
      const b = deadlineBars[j];
      // Only flag tight/hour-scale overlaps (< 24h tasks) to avoid false alarms on 14-day goals
      if (
        diffMinutes(a.startAt, a.endAt) <= 720 &&
        diffMinutes(b.startAt, b.endAt) <= 720 &&
        a.startAt < b.endAt &&
        a.endAt > b.startAt
      ) {
        conflicted.add(a.id);
        conflicted.add(b.id);
      }
    }
  }
  return conflicted;
}

export function cascadeDependentNodes(
  nodes: TaskNode[],
  movedNodeId: string
): TaskNode[] {
  const moved = findNodeById(nodes, movedNodeId);
  if (!moved) return nodes;
  let next = nodes;
  for (const n of nodes) {
    if (n.dependsOn?.includes(movedNodeId) && n.startAt < moved.endAt) {
      const delta = diffMinutes(n.startAt, moved.endAt);
      if (delta > 0) {
        next = updateNodeById(next, n.id, (target) => shiftNodeSubtree(target, delta));
      }
    }
  }
  return next;
}

export function instantiateTemplate(templateRoot: TaskNode, targetStartAt: string): TaskNode {
  const shift = diffMinutes(templateRoot.startAt, targetStartAt);
  return duplicateNodeSubtree(templateRoot, shift, '');
}

export function validateImportedTasks(raw: unknown): TaskNode[] | null {
  const candidate =
    Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { tasks?: unknown }).tasks)
      ? (raw as { tasks: unknown[] }).tasks
      : null;

  if (!candidate) return null;
  const result: TaskNode[] = [];
  for (const item of candidate) {
    const sanitized = sanitizeImportedNode(item);
    if (!sanitized) return null;
    result.push(sanitized);
  }
  return result;
}
