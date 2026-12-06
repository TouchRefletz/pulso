import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Diamond,
  Feather,
  GripVertical,
  Pin,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  type AnchorRect,
  type EnergyLevel,
  type GroupByMode,
  type RoutineZone,
  type SortByMode,
  type TaskKind,
  type TaskNode,
  getTaskListName,
} from '../types';
import {
  addHours,
  addMinutes,
  diffMinutes,
  formatDayHeader,
  formatDayNumber,
  formatDurationHuman,
  formatHour,
  formatMonthShort,
  formatShortDateTime,
  formatVisibleMonthRange,
  formatWeekdayTiny,
  isSameLocalDay,
  parseLocalDateTime,
  snapMinutes,
  startOfLocalDay,
  toLocalDateTime,
  toLocalISODate,
} from '../utils/time';
import {
  COLOR_THEMES,
  PRIORITY_SPECS,
  buildContinuousUrgencyGradient,
  buildUrgencyGradient,
  computeDayCognitiveLoad,
  formatNumericValue,
  getAdaptiveNumericPace,
  getPatternBackgroundCss,
  getSmartNumericSteps,
  getTaskNowRatio,
  getTaskProgress,
  isTaskOverdue,
  sortTasksList,
} from '../utils/models';
import {
  getContinuousTimelineProgressSegments,
  getScheduledDatesInRange,
  isContinuousChildDoneOnDate,
  toggleCycleCheckin,
} from '../utils/recurrence';
import { detectHourConflicts } from '../utils/tree';
import { ZOOM_MAX, ZOOM_MIN } from './TopBar';

interface TimelineCanvasProps {
  nodes: TaskNode[];
  focusedTask: TaskNode | null;
  pxPerHour: number;
  pastDays: number;
  futureDays: number;
  nowAt: string;
  energyFilter: EnergyLevel | 'all';
  kindFilter: TaskKind | 'all';
  spaceFilter: string | 'all';
  tagFilter: string | 'all';
  groupBy: GroupByMode;
  sortBy: SortByMode;
  compactMode: boolean;
  routineZones: RoutineZone[];
  pulsingNodeId: string | null;
  highlightedNodeId: string | null;
  selectedIds: string[];
  scrollContainerRef: React.RefObject<HTMLDivElement>;
  onExtendHorizon: (direction: 'past' | 'future') => void;
  onChangeZoomAnchored: (nextPxPerHour: number, anchorRatio?: number) => void;
  onVisiblePeriodChange: (label: string) => void;
  onFocusTask: (nodeId: string) => void;
  onExitFocus: () => void;
  onOpenNode: (nodeId: string, rect: AnchorRect) => void;
  onOpenContextMenu: (nodeId: string, x: number, y: number) => void;
  onToggleSelect: (nodeId: string, additive: boolean) => void;
  onClearSelection: () => void;
  onBatchAction: (action: 'shift1d' | 'shift7d' | 'archive' | 'delete') => void;
  onToggleExpand: (nodeId: string) => void;
  onToggleDone: (nodeId: string) => void;
  onUpdateNode: (updated: TaskNode) => void;
  onUpdateNodeRange: (nodeId: string, startAt: string, endAt: string) => void;
  onReorderNodes: (draggedId: string, targetId: string) => void;
  onDropInboxAt: (inboxNodeId: string, startAt: string) => void;
  onRescheduleOverdue: (extraDays: number) => void;
  onCreateNodeRange: (
    parentId: string | null,
    startAt: string,
    endAt: string,
    rect: AnchorRect
  ) => void;
  onCreateQuickTask: () => void;
  onLoadSeedTasks: () => void;
}

const HOLD_VISUAL_DELAY_MS = 110;
const HOLD_TRIGGER_MS = 450;

type InteractionState =
  | {
      kind: 'move-node' | 'resize-start' | 'resize-end';
      nodeId: string;
      parentId: string | null;
      startClientX: number;
      startClientY: number;
      origStartAt: string;
      origEndAt: string;
      currentStartAt: string;
      currentEndAt: string;
      moved: boolean;
      targetEl: HTMLElement;
    }
  | {
      kind: 'create-node';
      parentId: string | null;
      anchorMinutes: number;
      currentMinutes: number;
      startClientX: number;
      startClientY: number;
      moved: boolean;
      laneEl?: HTMLElement;
    };

type HoverGhost =
  | { kind: 'canvas'; startMinutes: number; durationMinutes: number; yPx: number }
  | { kind: 'details'; parentId: string; startMinutes: number; durationMinutes: number };

interface PackedNodeRowItem {
  node: TaskNode;
  left: number;
  width: number;
  startAt: string;
  endAt: string;
  isManipulating: boolean;
}

function packChildrenIntoRowArrays(
  children: TaskNode[],
  originIso: string,
  pxPerHour: number,
  parentLeftPx: number,
  interaction: InteractionState | null,
  parentDeltaMins: number
): PackedNodeRowItem[][] {
  const mapped: PackedNodeRowItem[] = children.map((child) => {
    const activeEdit =
      interaction &&
      interaction.kind !== 'create-node' &&
      interaction.nodeId === child.id
        ? interaction
        : null;

    const startAt = activeEdit
      ? activeEdit.currentStartAt
      : parentDeltaMins !== 0
      ? addMinutes(child.startAt, parentDeltaMins)
      : child.startAt;
    const endAt = activeEdit
      ? activeEdit.currentEndAt
      : parentDeltaMins !== 0
      ? addMinutes(child.endAt, parentDeltaMins)
      : child.endAt;

    const left = (diffMinutes(originIso, startAt) / 60) * pxPerHour - parentLeftPx;
    const rawChildWidth = (diffMinutes(startAt, endAt) / 60) * pxPerHour;
    const width = rawChildWidth < 22 ? Math.max(8, Math.round(rawChildWidth)) : rawChildWidth;

    return {
      node: child,
      left,
      width,
      startAt,
      endAt,
      isManipulating: Boolean(activeEdit),
    };
  });

  mapped.sort((a, b) => a.left - b.left || a.node.id.localeCompare(b.node.id));

  const rowRightEdges: number[] = [];
  const rows: PackedNodeRowItem[][] = [];

  for (const item of mapped) {
    const collisionRight =
      item.width < 22
        ? item.left + item.width + Math.min(180, item.node.title.length * 6.6 + 18)
        : item.left + Math.max(item.width, 74);
    let assignedRow = -1;
    for (let r = 0; r < rowRightEdges.length; r++) {
      if (item.left >= rowRightEdges[r] + 6) {
        assignedRow = r;
        rowRightEdges[r] = collisionRight;
        break;
      }
    }
    if (assignedRow === -1) {
      assignedRow = rowRightEdges.length;
      rowRightEdges.push(collisionRight);
      rows.push([]);
    }
    rows[assignedRow].push(item);
  }

  return rows;
}

interface TopLevelRowEntry {
  node: TaskNode;
  leftPx: number;
  widthPx: number;
}

function getEffectiveEndAt(node: TaskNode, horizonEndIso: string): string {
  if (node.kind === 'continuous' && node.indefinite) {
    return horizonEndIso > node.startAt ? horizonEndIso : addHours(node.startAt, 24);
  }
  return node.endAt;
}

function packTopLevelRows(
  items: TaskNode[],
  originIso: string,
  pxPerHour: number,
  horizonEndIso: string
): TopLevelRowEntry[][] {
  const entries: TopLevelRowEntry[] = items.map((node) => {
    const effectiveEnd = getEffectiveEndAt(node, horizonEndIso);
    const leftPx = (diffMinutes(originIso, node.startAt) / 60) * pxPerHour;
    const rawWidthPx = (diffMinutes(node.startAt, effectiveEnd) / 60) * pxPerHour;
    const widthPx = rawWidthPx < 22 ? Math.max(8, Math.round(rawWidthPx)) : Math.max(22, rawWidthPx);
    return { node, leftPx, widthPx };
  });

  const rows: TopLevelRowEntry[][] = [];
  const rowIntervals: Array<Array<{ left: number; right: number }> | null> = [];
  const rowLaneGroups: Array<string | null> = [];

  for (const entry of entries) {
    const isExpandedParent = Boolean(
      entry.node.expanded && entry.node.mode === 'checklist' && entry.node.children.length > 0
    );
    const visualRight = entry.node.isMilestone
      ? entry.leftPx + Math.min(210, Math.max(115, entry.node.title.length * 7.2 + 38))
      : entry.widthPx < 130
      ? entry.leftPx +
        entry.widthPx +
        Math.min(190, Math.max(85, entry.node.title.length * 7.2 + 28))
      : entry.leftPx + entry.widthPx;

    if (isExpandedParent || entry.node.soloRow) {
      rows.push([entry]);
      rowIntervals.push(null);
      rowLaneGroups.push(null);
      continue;
    }

    const canFitInRow = (r: number) => {
      const ivs = rowIntervals[r];
      if (!ivs) return false;
      return !ivs.some(
        (iv) => !(entry.leftPx >= iv.right + 18 || visualRight + 18 <= iv.left)
      );
    };

    let placed = false;

    // If explicitly paired with a laneGroupId, try that matching row first
    if (entry.node.laneGroupId) {
      for (let r = 0; r < rows.length; r++) {
        if (rowLaneGroups[r] === entry.node.laneGroupId && canFitInRow(r)) {
          rows[r].push(entry);
          rowIntervals[r]!.push({ left: entry.leftPx, right: visualRight });
          placed = true;
          break;
        }
      }
    }

    if (!placed) {
      for (let r = 0; r < rows.length; r++) {
        // Don't drop unrelated tasks into an explicitly paired row if another row is free, unless needed
        if (canFitInRow(r)) {
          rows[r].push(entry);
          rowIntervals[r]!.push({ left: entry.leftPx, right: visualRight });
          if (entry.node.laneGroupId && !rowLaneGroups[r]) {
            rowLaneGroups[r] = entry.node.laneGroupId;
          }
          placed = true;
          break;
        }
      }
    }

    if (!placed) {
      rows.push([entry]);
      rowIntervals.push([{ left: entry.leftPx, right: visualRight }]);
      rowLaneGroups.push(entry.node.laneGroupId ?? null);
    }
  }

  for (const r of rows) {
    r.sort((a, b) => a.leftPx - b.leftPx);
  }
  return rows;
}

export function TimelineCanvas({
  nodes,
  focusedTask,
  pxPerHour,
  pastDays,
  futureDays,
  nowAt,
  energyFilter,
  kindFilter,
  spaceFilter,
  tagFilter,
  groupBy,
  sortBy,
  compactMode,
  routineZones,
  pulsingNodeId,
  highlightedNodeId,
  selectedIds,
  scrollContainerRef,
  onExtendHorizon,
  onChangeZoomAnchored,
  onVisiblePeriodChange,
  onFocusTask,
  onExitFocus,
  onOpenNode,
  onOpenContextMenu,
  onToggleSelect,
  onClearSelection,
  onBatchAction,
  onToggleExpand,
  onToggleDone,
  onUpdateNode,
  onUpdateNodeRange,
  onReorderNodes,
  onDropInboxAt,
  onRescheduleOverdue,
  onCreateNodeRange,
  onCreateQuickTask,
  onLoadSeedTasks,
}: TimelineCanvasProps) {
  const [interaction, setInteraction] = useState<InteractionState | null>(null);
  const [hoverGhost, setHoverGhost] = useState<HoverGhost | null>(null);
  const [holdingNodeId, setHoldingNodeId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [verticalDragId, setVerticalDragId] = useState<string | null>(null);
  const [verticalDropTargetId, setVerticalDropTargetId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<{ scrollLeft: number; width: number }>({
    scrollLeft: 0,
    width: 1280,
  });

  const lanesBodyRef = useRef<HTMLDivElement | null>(null);
  const pxPerHourRef = useRef(pxPerHour);
  pxPerHourRef.current = pxPerHour;
  const pastDaysRef = useRef(pastDays);
  pastDaysRef.current = pastDays;
  const futureDaysRef = useRef(futureDays);
  futureDaysRef.current = futureDays;
  const onExtendHorizonRef = useRef(onExtendHorizon);
  onExtendHorizonRef.current = onExtendHorizon;
  const lastRequestedPastRef = useRef<number>(-1);
  const lastRequestedFutureRef = useRef<number>(-1);
  const onChangeZoomAnchoredRef = useRef(onChangeZoomAnchored);
  onChangeZoomAnchoredRef.current = onChangeZoomAnchored;
  const pinchStateRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const pinchPendingRef = useRef<{ zoom: number; anchorRatio: number } | null>(null);
  const pinchRafRef = useRef<number | null>(null);
  const pinchLastEndAtRef = useRef<number>(0);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let wheelPendingZoom: { zoom: number; anchorRatio: number } | null = null;
    let wheelRafId: number | null = null;
    const flushWheelZoom = () => {
      wheelRafId = null;
      if (!wheelPendingZoom) return;
      const p = wheelPendingZoom;
      wheelPendingZoom = null;
      onChangeZoomAnchoredRef.current(p.zoom, p.anchorRatio);
    };
    const onNativeWheel = (e: WheelEvent) => {
      if (e.altKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const anchorRatio = (e.clientX - rect.left) / Math.max(1, rect.width);
        const factor = e.deltaY < 0 ? 1.15 : 0.87;
        const baseZoom = wheelPendingZoom ? wheelPendingZoom.zoom : pxPerHourRef.current;
        const next = Math.max(
          ZOOM_MIN,
          Math.min(ZOOM_MAX, Number((baseZoom * factor).toFixed(2)))
        );
        wheelPendingZoom = { zoom: next, anchorRatio };
        if (wheelRafId === null) {
          wheelRafId = requestAnimationFrame(flushWheelZoom);
        }
        return;
      }
      // Translate vertical wheel into smooth horizontal scroll when canvas fits vertically or Shift is held
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) === 0 && e.deltaY !== 0) {
        const hasVerticalScroll = el.scrollHeight > el.clientHeight + 4;
        if (e.shiftKey || !hasVerticalScroll) {
          e.preventDefault();
          el.scrollLeft += e.deltaY;
        }
      }
    };

    const getTouchMetrics = (touches: TouchList) => {
      const t0 = touches[0];
      const t1 = touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      return { dist: Math.max(12, dist), midX };
    };

    const flushPinchZoom = () => {
      pinchRafRef.current = null;
      const pending = pinchPendingRef.current;
      if (!pending) return;
      pinchPendingRef.current = null;
      onChangeZoomAnchoredRef.current(pending.zoom, pending.anchorRatio);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        touchTapRef.current = null;
        clearHoldTimers();
        setInteraction(null);
        const { dist } = getTouchMetrics(e.touches);
        pinchStateRef.current = {
          startDist: dist,
          startZoom: pxPerHourRef.current,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const pinch = pinchStateRef.current;
      if (!pinch || e.touches.length < 2) return;
      e.preventDefault();
      const { dist, midX } = getTouchMetrics(e.touches);
      const scale = dist / pinch.startDist;
      const nextZoom = Math.max(
        ZOOM_MIN,
        Math.min(ZOOM_MAX, Number((pinch.startZoom * scale).toFixed(2)))
      );
      const rect = el.getBoundingClientRect();
      const anchorRatio = Math.max(0.05, Math.min(0.95, (midX - rect.left) / Math.max(1, rect.width)));
      pinchPendingRef.current = { zoom: nextZoom, anchorRatio };
      if (pinchRafRef.current === null) {
        pinchRafRef.current = requestAnimationFrame(flushPinchZoom);
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (pinchStateRef.current && e.touches.length < 2) {
        if (pinchRafRef.current !== null) {
          cancelAnimationFrame(pinchRafRef.current);
          flushPinchZoom();
        }
        pinchStateRef.current = null;
        pinchLastEndAtRef.current = Date.now();
      }
    };

    const onGesturePrevent = (e: Event) => {
      e.preventDefault();
    };

    el.addEventListener('wheel', onNativeWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    el.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
    el.addEventListener('gesturestart', onGesturePrevent, { passive: false });
    el.addEventListener('gesturechange', onGesturePrevent, { passive: false });
    return () => {
      el.removeEventListener('wheel', onNativeWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEndOrCancel);
      el.removeEventListener('touchcancel', onTouchEndOrCancel);
      el.removeEventListener('gesturestart', onGesturePrevent);
      el.removeEventListener('gesturechange', onGesturePrevent);
      if (pinchRafRef.current !== null) cancelAnimationFrame(pinchRafRef.current);
      if (wheelRafId !== null) cancelAnimationFrame(wheelRafId);
    };
  }, [scrollContainerRef]);
  const holdVisualTimerRef = useRef<number | null>(null);
  const holdTriggerTimerRef = useRef<number | null>(null);
  const holdFiredRef = useRef<boolean>(false);
  const touchTapRef = useRef<{ x: number; y: number; nodeId: string } | null>(null);

  const clearHoldTimers = useCallback(() => {
    if (holdVisualTimerRef.current !== null) {
      window.clearTimeout(holdVisualTimerRef.current);
      holdVisualTimerRef.current = null;
    }
    if (holdTriggerTimerRef.current !== null) {
      window.clearTimeout(holdTriggerTimerRef.current);
      holdTriggerTimerRef.current = null;
    }
    setHoldingNodeId(null);
  }, []);

  useEffect(() => () => clearHoldTimers(), [clearHoldTimers]);

  const nowDate = useMemo(() => parseLocalDateTime(nowAt), [nowAt]);

  const { originDate, originIso, totalHours } = useMemo(() => {
    if (focusedTask) {
      const s = parseLocalDateTime(focusedTask.startAt);
      const hrs = Math.max(1, diffMinutes(focusedTask.startAt, focusedTask.endAt) / 60);
      return {
        originDate: s,
        originIso: focusedTask.startAt,
        totalHours: hrs,
      };
    }
    const d = startOfLocalDay(nowDate);
    d.setDate(d.getDate() - pastDays);
    return {
      originDate: d,
      originIso: toLocalDateTime(d),
      totalHours: (pastDays + futureDays) * 24,
    };
  }, [focusedTask, nowDate, pastDays, futureDays]);

  const horizonEndIso = useMemo(
    () => toLocalDateTime(new Date(originDate.getTime() + totalHours * 3600000)),
    [originDate, totalHours]
  );

  const totalWidth = Math.max(240, totalHours * pxPerHour);
  const nowMinutesFromOrigin = diffMinutes(originIso, nowAt);
  const nowLeftPx = (nowMinutesFromOrigin / 60) * pxPerHour;
  const showNowLine = nowMinutesFromOrigin >= 0 && nowMinutesFromOrigin <= totalHours * 60;

  const mountTimeRef = useRef<number>(Date.now());
  const initialScrollSettledRef = useRef<boolean>(false);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    let rafId = 0;
    const syncViewport = (fromScrollEvent: boolean = false) => {
      rafId = 0;
      setViewport((prev) => {
        // Quantize scroll position (~12h steps) so the whole timeline does not re-render every scroll frame
        const step = Math.max(48, pxPerHourRef.current * 12);
        const widthNow = el.clientWidth || 1280;
        if (prev.width === widthNow && Math.abs(prev.scrollLeft - el.scrollLeft) < step) return prev;
        return { scrollLeft: el.scrollLeft, width: widthNow };
      });

      if (fromScrollEvent && el.scrollLeft > 40) {
        initialScrollSettledRef.current = true;
      }

      // Only expand infinite horizon on actual scroll after initial centering settled
      const readyToExpand =
        initialScrollSettledRef.current || (fromScrollEvent && Date.now() - mountTimeRef.current > 350);

      if (readyToExpand && !focusedTask && el.scrollWidth > el.clientWidth + 40) {
        const edgeMargin = Math.max(480, el.clientWidth * 0.65);
        const distRight = el.scrollWidth - (el.scrollLeft + el.clientWidth);
        if (distRight < edgeMargin && lastRequestedFutureRef.current !== futureDaysRef.current) {
          lastRequestedFutureRef.current = futureDaysRef.current;
          onExtendHorizonRef.current('future');
        } else if (el.scrollLeft < edgeMargin && lastRequestedPastRef.current !== pastDaysRef.current) {
          lastRequestedPastRef.current = pastDaysRef.current;
          onExtendHorizonRef.current('past');
        }
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(() => syncViewport(true));
    };

    syncViewport(false);
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => syncViewport(false));
    ro.observe(el);

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [scrollContainerRef, pxPerHour, focusedTask?.id]);

  const visibleStartHour = Math.max(0, Math.floor(viewport.scrollLeft / pxPerHour / 24) * 24 - 24);
  const visibleEndHour = Math.min(
    totalHours,
    Math.ceil((viewport.scrollLeft + viewport.width) / pxPerHour / 24) * 24 + 24
  );

  useEffect(() => {
    const startHr = Math.max(0, viewport.scrollLeft / pxPerHour);
    const endHr = Math.min(totalHours, (viewport.scrollLeft + viewport.width) / pxPerHour);
    const startDt = new Date(originDate.getTime() + startHr * 3600000);
    const endDt = new Date(originDate.getTime() + Math.max(startHr, endHr - 1) * 3600000);
    onVisiblePeriodChange(formatVisibleMonthRange(startDt, endDt));
  }, [viewport.scrollLeft, viewport.width, pxPerHour, originDate, totalHours, onVisiblePeriodChange]);

  const loadNodes = useMemo(() => nodes.filter((n) => getTaskProgress(n) < 100), [nodes]);

  const visibleDays = useMemo(() => {
    const firstDayMidnight = startOfLocalDay(originDate);
    const originEndDate = new Date(originDate.getTime() + totalHours * 3600000);
    const list: Array<{
      key: string;
      date: Date;
      leftPx: number;
      widthPx: number;
      isToday: boolean;
      isWeekend: boolean;
      loadLevel: 'calm' | 'busy' | 'overload';
      loadCount: number;
    }> = [];

    const totalCalDays = Math.ceil(
      (originEndDate.getTime() - firstDayMidnight.getTime()) / 86400000
    );

    const minDayIdx = Math.max(
      0,
      Math.floor(
        (visibleStartHour * 3600000 + originDate.getTime() - firstDayMidnight.getTime()) / 86400000
      )
    );
    const maxDayIdx = Math.min(
      totalCalDays - 1,
      Math.ceil(
        (visibleEndHour * 3600000 + originDate.getTime() - firstDayMidnight.getTime()) / 86400000
      )
    );

    for (let i = minDayIdx; i <= maxDayIdx; i++) {
      const dayStart = new Date(firstDayMidnight);
      dayStart.setDate(dayStart.getDate() + i);
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);

      const clampedStartMs = Math.max(originDate.getTime(), dayStart.getTime());
      const clampedEndMs = Math.min(originEndDate.getTime(), dayEnd.getTime());
      if (clampedEndMs <= clampedStartMs) continue;

      const leftPx = ((clampedStartMs - originDate.getTime()) / 3600000) * pxPerHour;
      const widthPx = ((clampedEndMs - clampedStartMs) / 3600000) * pxPerHour;
      const dayNum = dayStart.getDay();
      const cog = computeDayCognitiveLoad(loadNodes, dayStart, true);

      list.push({
        key: `${dayStart.getFullYear()}-${dayStart.getMonth()}-${dayStart.getDate()}`,
        date: dayStart,
        leftPx,
        widthPx,
        isToday: isSameLocalDay(dayStart, nowDate),
        isWeekend: dayNum === 0 || dayNum === 6,
        loadLevel: cog.level,
        loadCount: cog.count,
      });
    }
    return list;
  }, [originDate, totalHours, visibleStartHour, visibleEndHour, pxPerHour, nowDate, loadNodes]);

  const tickStepMins = useMemo(() => {
    if (pxPerHour >= 110) return 30;
    if (pxPerHour >= 34) return 60;
    if (pxPerHour >= 16) return 180;
    if (pxPerHour >= 7) return 360;
    return 0;
  }, [pxPerHour]);

  const visibleHourTicks = useMemo(() => {
    if (tickStepMins === 0) return [];
    const firstVisibleMs = originDate.getTime() + visibleStartHour * 3600000;
    const lastVisibleMs = Math.min(
      originDate.getTime() + totalHours * 3600000,
      originDate.getTime() + visibleEndHour * 3600000
    );
    const dayFloor = startOfLocalDay(new Date(firstVisibleMs));
    const stepMs = tickStepMins * 60000;
    const startStepIdx = Math.max(
      0,
      Math.floor((firstVisibleMs - dayFloor.getTime()) / stepMs)
    );

    const out: Array<{ key: number; leftPx: number; label: string; isMidnight: boolean }> = [];
    for (let idx = startStepIdx; ; idx++) {
      const ms = dayFloor.getTime() + idx * stepMs;
      if (ms > lastVisibleMs) break;
      if (ms < originDate.getTime()) continue;
      const d = new Date(ms);
      const minsOfDay = d.getHours() * 60 + d.getMinutes();
      out.push({
        key: ms,
        leftPx: ((ms - originDate.getTime()) / 3600000) * pxPerHour,
        label: formatHour(d),
        isMidnight: minsOfDay === 0,
      });
    }
    return out;
  }, [tickStepMins, originDate, totalHours, visibleStartHour, visibleEndHour, pxPerHour]);

  const gridBackdropStyle = useMemo(() => {
    const dayW = 24 * pxPerHour;
    const firstMidnight = startOfLocalDay(originDate);
    const offsetPx = ((firstMidnight.getTime() - originDate.getTime()) / 3600000) * pxPerHour;
    const layers: string[] = [
      `repeating-linear-gradient(90deg, var(--grid-day-line) 0 1px, transparent 1px ${dayW}px)`,
    ];
    if (tickStepMins > 0) {
      const subW = (tickStepMins / 60) * pxPerHour;
      layers.push(
        `repeating-linear-gradient(90deg, var(--grid-hour-line) 0 1px, transparent 1px ${subW}px)`
      );
    }
    return {
      backgroundImage: layers.join(', '),
      backgroundPosition: `${offsetPx}px 0`,
    };
  }, [pxPerHour, tickStepMins, originDate]);

  const todayColLeft = useMemo(() => {
    const todayStart = startOfLocalDay(nowDate);
    return ((todayStart.getTime() - originDate.getTime()) / 3600000) * pxPerHour;
  }, [nowDate, originDate, pxPerHour]);
  const dayColWidth = 24 * pxPerHour;

  // Routine zones shaded on visible days when zoomed to Hours
  const visibleRoutineBands = useMemo(() => {
    if (pxPerHour < 18 || routineZones.length === 0) return [];
    const bands: Array<{ key: string; leftPx: number; widthPx: number; color: string; label: string }> = [];
    for (const day of visibleDays) {
      const dayMidnightMs = startOfLocalDay(day.date).getTime();
      for (const rz of routineZones) {
        const leftMs = dayMidnightMs + rz.startHour * 3600000;
        const rightMs = dayMidnightMs + rz.endHour * 3600000;
        const leftPx = ((leftMs - originDate.getTime()) / 3600000) * pxPerHour;
        const widthPx = ((rightMs - leftMs) / 3600000) * pxPerHour;
        bands.push({
          key: `${day.key}-${rz.id}`,
          leftPx,
          widthPx,
          color: rz.color,
          label: rz.label,
        });
      }
    }
    return bands;
  }, [pxPerHour, routineZones, visibleDays, originDate]);

  const clientXToMinutesFromOrigin = useCallback(
    (clientX: number): number => {
      const el = scrollContainerRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const xInCanvas = clientX - rect.left + el.scrollLeft;
      const rawMins = (xInCanvas / pxPerHour) * 60;
      return focusedTask ? Math.max(0, Math.min(totalHours * 60, rawMins)) : rawMins;
    },
    [pxPerHour, scrollContainerRef, focusedTask, totalHours]
  );

  const defaultCreateDurationMins = useMemo(() => {
    const base =
      pxPerHour >= 110
        ? 60
        : pxPerHour >= 30
        ? 180
        : pxPerHour >= 10
        ? 720
        : 4320;
    return focusedTask ? Math.min(base, Math.max(60, Math.round((totalHours * 60) / 3))) : base;
  }, [pxPerHour, focusedTask, totalHours]);

  const defaultSubDurationMins = useMemo(() => {
    if (pxPerHour >= 110) return 60;
    if (pxPerHour >= 24) return 120;
    if (pxPerHour >= 8) return 360;
    return 1440;
  }, [pxPerHour]);

  const startHoldTimers = useCallback(
    (nodeId: string) => {
      clearHoldTimers();
      holdFiredRef.current = false;
      holdVisualTimerRef.current = window.setTimeout(() => {
        setHoldingNodeId(nodeId);
      }, HOLD_VISUAL_DELAY_MS);
      holdTriggerTimerRef.current = window.setTimeout(() => {
        holdFiredRef.current = true;
        clearHoldTimers();
        setInteraction(null);
        onFocusTask(nodeId);
      }, HOLD_TRIGGER_MS);
    },
    [clearHoldTimers, onFocusTask]
  );

  useEffect(() => {
    if (!interaction) return;

    const handlePointerMove = (e: PointerEvent) => {
      const dx = e.clientX - interaction.startClientX;
      const hasMoved = interaction.moved || Math.abs(dx) > 5;
      if (hasMoved) clearHoldTimers();

      const freePrecision = e.altKey;
      const applySnap = (m: number) => (freePrecision ? Math.round(m) : snapMinutes(m, pxPerHour));

      if (interaction.kind === 'create-node') {
        const mins = applySnap(clientXToMinutesFromOrigin(e.clientX));
        setInteraction((prev) =>
          prev && prev.kind === 'create-node'
            ? { ...prev, currentMinutes: mins, moved: hasMoved }
            : prev
        );
        return;
      }

      const rawDeltaMins = (dx / pxPerHour) * 60;
      const snappedDelta = applySnap(rawDeltaMins);

      if (interaction.kind === 'move-node') {
        let nextStart = addMinutes(interaction.origStartAt, snappedDelta);
        let nextEnd = addMinutes(interaction.origEndAt, snappedDelta);
        if (focusedTask) {
          const spanMins = diffMinutes(interaction.origStartAt, interaction.origEndAt);
          if (nextStart < focusedTask.startAt) {
            nextStart = focusedTask.startAt;
            nextEnd = addMinutes(nextStart, spanMins);
          }
          if (nextEnd > focusedTask.endAt) {
            nextEnd = focusedTask.endAt;
            nextStart = addMinutes(nextEnd, -spanMins);
            if (nextStart < focusedTask.startAt) nextStart = focusedTask.startAt;
          }
        }
        setInteraction((prev) =>
          prev && prev.kind === 'move-node'
            ? { ...prev, currentStartAt: nextStart, currentEndAt: nextEnd, moved: hasMoved }
            : prev
        );
      } else if (interaction.kind === 'resize-start') {
        const maxStart = addMinutes(interaction.origEndAt, -30);
        let candidate = addMinutes(interaction.origStartAt, snappedDelta);
        if (focusedTask && candidate < focusedTask.startAt) candidate = focusedTask.startAt;
        const clamped = candidate > maxStart ? maxStart : candidate;
        setInteraction((prev) =>
          prev && prev.kind === 'resize-start'
            ? { ...prev, currentStartAt: clamped, moved: hasMoved }
            : prev
        );
      } else if (interaction.kind === 'resize-end') {
        const minEnd = addMinutes(interaction.origStartAt, 30);
        let candidate = addMinutes(interaction.origEndAt, snappedDelta);
        if (focusedTask && candidate > focusedTask.endAt) candidate = focusedTask.endAt;
        const clamped = candidate < minEnd ? minEnd : candidate;
        setInteraction((prev) =>
          prev && prev.kind === 'resize-end'
            ? { ...prev, currentEndAt: clamped, moved: hasMoved }
            : prev
        );
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      clearHoldTimers();
      if (holdFiredRef.current) {
        holdFiredRef.current = false;
        setInteraction(null);
        return;
      }

      if (interaction.kind === 'create-node') {
        const fallbackDur = interaction.parentId ? defaultSubDurationMins : defaultCreateDurationMins;
        let minM = interaction.moved
          ? Math.min(interaction.anchorMinutes, interaction.currentMinutes)
          : interaction.anchorMinutes;
        let maxM = interaction.moved
          ? Math.max(interaction.anchorMinutes, interaction.currentMinutes)
          : interaction.anchorMinutes + fallbackDur;

        if (maxM - minM < 30) maxM = minM + 60;
        if (focusedTask) {
          const maxBound = totalHours * 60;
          minM = Math.max(0, Math.min(maxBound - 30, minM));
          maxM = Math.max(minM + 30, Math.min(maxBound, maxM));
        }

        const domRect = interaction.laneEl?.getBoundingClientRect();
        const rect: AnchorRect = domRect
          ? {
              left: domRect.left,
              right: domRect.right,
              top: domRect.top,
              bottom: domRect.bottom,
              clickX: e.clientX,
            }
          : {
              left: Math.min(interaction.startClientX, e.clientX),
              right: Math.max(interaction.startClientX, e.clientX) + 120,
              top: interaction.startClientY - 26,
              bottom: interaction.startClientY + 28,
              clickX: e.clientX,
            };

        onCreateNodeRange(
          interaction.parentId,
          addMinutes(originIso, minM),
          addMinutes(originIso, maxM),
          rect
        );
      } else {
        if (!interaction.moved) {
          if (e.shiftKey) {
            onToggleSelect(interaction.nodeId, true);
          } else {
            const domRect = interaction.targetEl.getBoundingClientRect();
            onOpenNode(interaction.nodeId, {
              left: domRect.left,
              right: domRect.right,
              top: domRect.top,
              bottom: domRect.bottom,
              clickX: e.clientX,
            });
          }
        } else if (
          interaction.currentStartAt !== interaction.origStartAt ||
          interaction.currentEndAt !== interaction.origEndAt
        ) {
          onUpdateNodeRange(
            interaction.nodeId,
            interaction.currentStartAt,
            interaction.currentEndAt
          );
        }
      }
      setInteraction(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [
    interaction,
    pxPerHour,
    originIso,
    focusedTask,
    totalHours,
    defaultCreateDurationMins,
    defaultSubDurationMins,
    clearHoldTimers,
    clientXToMinutesFromOrigin,
    onCreateNodeRange,
    onOpenNode,
    onToggleSelect,
    onUpdateNodeRange,
  ]);

  const dragGhostSpan = useMemo(() => {
    if (!interaction || interaction.kind !== 'create-node') return null;
    const fallbackDur = interaction.parentId ? defaultSubDurationMins : defaultCreateDurationMins;
    const minM = interaction.moved
      ? Math.min(interaction.anchorMinutes, interaction.currentMinutes)
      : interaction.anchorMinutes;
    const maxM = interaction.moved
      ? Math.max(interaction.anchorMinutes, interaction.currentMinutes)
      : interaction.anchorMinutes + fallbackDur;
    const spanM = Math.max(30, maxM - minM);
    return {
      parentId: interaction.parentId,
      leftPx: (minM / 60) * pxPerHour,
      widthPx: (spanM / 60) * pxPerHour,
      label: formatShortDateTime(addMinutes(originIso, minM)),
    };
  }, [interaction, pxPerHour, originIso, defaultCreateDurationMins, defaultSubDurationMins]);

  // Filter + Sort nodes
  const filteredNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (energyFilter !== 'all' && (n.energy ?? 'medium') !== energyFilter) return false;
      if (kindFilter !== 'all' && n.kind !== kindFilter) return false;
      if (spaceFilter !== 'all' && (n.space ?? '') !== spaceFilter) return false;
      if (tagFilter !== 'all' && !(n.tags ?? []).includes(tagFilter)) return false;
      return true;
    });
  }, [nodes, energyFilter, kindFilter, spaceFilter, tagFilter]);

  const sortList = useCallback(
    (list: TaskNode[]) => sortTasksList(list, sortBy, nowAt),
    [sortBy, nowAt]
  );

  // Build grouped sections
  const sections = useMemo(() => {
    const sorted = sortList(filteredNodes);
    if (focusedTask || groupBy === 'none') {
      return [{ id: 'all', title: '', badge: '', items: sorted }];
    }
    if (groupBy === 'kind') {
      const cont = sorted.filter((n) => n.kind === 'continuous');
      const dead = sorted.filter((n) => n.kind !== 'continuous');
      const out: Array<{ id: string; title: string; badge: string; items: TaskNode[] }> = [];
      if (cont.length > 0) {
        out.push({
          id: 'continuous',
          title: 'Contínuas · Ritmo & Hábitos',
          badge: `${cont.length}`,
          items: cont,
        });
      }
      if (dead.length > 0) {
        out.push({
          id: 'deadline',
          title: 'Prazo Único · Objetivos & Entregas',
          badge: `${dead.length}`,
          items: dead,
        });
      }
      return out;
    }
    if (groupBy === 'space') {
      const map = new Map<string, TaskNode[]>();
      for (const n of sorted) {
        const key = getTaskListName(n);
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(n);
      }
      return Array.from(map.entries()).map(([k, items]) => ({
        id: `sp-${k}`,
        title: k,
        badge: `${items.length}`,
        items,
      }));
    }
    if (groupBy === 'priority') {
      return PRIORITY_SPECS.map((p) => ({
        id: `prio-${p.id}`,
        title: `${p.short} · ${p.label}`,
        badge: `${sorted.filter((n) => (n.priority ?? 3) === p.id).length}`,
        items: sorted.filter((n) => (n.priority ?? 3) === p.id),
      })).filter((g) => g.items.length > 0);
    }
    // energy
    return [
      { id: 'en-high', title: 'Energia Profunda', badge: '', items: sorted.filter((n) => n.energy === 'high') },
      { id: 'en-med', title: 'Fluxo Constante', badge: '', items: sorted.filter((n) => !n.energy || n.energy === 'medium') },
      { id: 'en-low', title: 'Energia Leve', badge: '', items: sorted.filter((n) => n.energy === 'low') },
    ].filter((g) => g.items.length > 0);
  }, [filteredNodes, focusedTask, groupBy, sortList]);

  const overdueDeadlineCount = useMemo(
    () => nodes.filter((n) => isTaskOverdue(n, nowAt)).length,
    [nodes, nowAt]
  );

  const conflictedIds = useMemo(
    () => (pxPerHour >= 18 ? detectHourConflicts(filteredNodes) : new Set<string>()),
    [pxPerHour, filteredNodes]
  );

  const packedSections = useMemo(
    () =>
      sections.map((sec) => ({
        ...sec,
        rows: packTopLevelRows(sec.items, originIso, pxPerHour, horizonEndIso),
      })),
    [sections, originIso, pxPerHour, horizonEndIso]
  );

  // Compute SVG dependency paths across packed horizontal rows
  const barLayoutMap = useMemo(() => {
    const map = new Map<string, { left: number; width: number; rowIdx: number }>();
    let rowIdx = 0;
    for (const sec of packedSections) {
      if (collapsedGroups[sec.id]) continue;
      for (const row of sec.rows) {
        for (const entry of row) {
          map.set(entry.node.id, { left: entry.leftPx, width: entry.widthPx, rowIdx });
        }
        rowIdx++;
      }
    }
    return map;
  }, [packedSections, collapsedGroups]);

  const barHeight = compactMode ? 40 : 54;
  const rowStep = compactMode ? 50 : 66;

  // Recursive infinite details sub-lane renderer
  const renderDetailsLane = (
    parentNode: TaskNode,
    parentLeftRelative: number,
    parentWidthPx: number,
    parentAbsLeftPx: number,
    parentDeltaMins: number,
    depth: number
  ): React.ReactNode => {
    const theme = COLOR_THEMES[parentNode.color];
    const isContinuousParent = parentNode.kind === 'continuous';

    let continuousCycleLeftPx = 0;
    let continuousCycleSlotStart = '';
    let rows: PackedNodeRowItem[][];

    if (isContinuousParent) {
      const todayDate = nowAt.slice(0, 10);
      const parentStartDate = parentNode.startAt.slice(0, 10);
      const cycleAnchorDay = todayDate >= parentStartDate ? todayDate : parentStartDate;
      const startTime = parentNode.dailyTime || '00:00';
      const slotStartIso = `${cycleAnchorDay}T${startTime}`;
      const slotEndTime =
        parentNode.dailyEndTime ||
        (parentNode.dailyTime ? addHours(slotStartIso, 1).slice(11, 16) : '23:59');
      const rawEndIso = `${cycleAnchorDay}T${slotEndTime}`;
      const slotEndIso = rawEndIso > slotStartIso ? rawEndIso : `${cycleAnchorDay}T23:59`;

      const rawSlotLeft = (diffMinutes(originIso, slotStartIso) / 60) * pxPerHour - parentAbsLeftPx;
      continuousCycleLeftPx = Math.max(0, rawSlotLeft);
      continuousCycleSlotStart = slotStartIso;
      const slotWidthPx = Math.max(
        160,
        (Math.max(45, diffMinutes(slotStartIso, slotEndIso)) / 60) * pxPerHour
      );

      rows = parentNode.children.map((child) => [
        {
          node: child,
          left: continuousCycleLeftPx,
          width: child.isMilestone
            ? Math.max(120, Math.min(220, child.title.length * 7.5 + 56))
            : slotWidthPx,
          startAt: slotStartIso,
          endAt: slotEndIso,
          isManipulating: false,
        },
      ]);
    } else {
      rows = packChildrenIntoRowArrays(
        parentNode.children,
        originIso,
        pxPerHour,
        parentAbsLeftPx,
        interaction,
        parentDeltaMins
      );
    }

    return (
      <div
        className={`details-sub-lane ${depth > 1 ? 'nested' : ''}`}
        style={{
          marginLeft: `${parentLeftRelative}px`,
          width: `${parentWidthPx}px`,
          borderLeftColor: `rgba(${theme.highlightRgb.join(',')}, ${Math.max(
            0.22,
            0.5 - depth * 0.08
          )})`,
        }}
        onPointerMove={(e) => {
          if (interaction) return;
          const target = e.target as HTMLElement;
          if (target.closest('.detail-sub-bar')) {
            if (hoverGhost?.kind === 'details') setHoverGhost(null);
            return;
          }
          const closestLane = target.closest('.details-sub-lane');
          if (closestLane !== e.currentTarget) return;
          e.stopPropagation();
          const mins = snapMinutes(clientXToMinutesFromOrigin(e.clientX), pxPerHour);
          setHoverGhost((prev) => {
            if (
              prev?.kind === 'details' &&
              prev.parentId === parentNode.id &&
              prev.startMinutes === mins
            ) {
              return prev;
            }
            return {
              kind: 'details',
              parentId: parentNode.id,
              startMinutes: mins,
              durationMinutes: defaultSubDurationMins,
            };
          });
        }}
        onPointerLeave={() => {
          setHoverGhost((prev) =>
            prev?.kind === 'details' && prev.parentId === parentNode.id ? null : prev
          );
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const target = e.target as HTMLElement;
          if (target.closest('.detail-sub-bar')) return;
          const closestLane = target.closest('.details-sub-lane');
          if (closestLane !== e.currentTarget) return;
          e.stopPropagation();
          const mins = snapMinutes(clientXToMinutesFromOrigin(e.clientX), pxPerHour);
          setHoverGhost(null);
          setInteraction({
            kind: 'create-node',
            parentId: parentNode.id,
            anchorMinutes: mins,
            currentMinutes: mins + defaultSubDurationMins,
            startClientX: e.clientX,
            startClientY: e.clientY,
            moved: false,
            laneEl: e.currentTarget,
          });
        }}
      >
        {rows.length === 0 && (
          <div className="details-empty-row">
            {hoverGhost?.kind === 'details' &&
            hoverGhost.parentId === parentNode.id &&
            !interaction ? (
              <div
                className="detail-hover-ghost"
                style={{
                  left: `${Math.max(
                    4,
                    (hoverGhost.startMinutes / 60) * pxPerHour - parentAbsLeftPx
                  )}px`,
                  width: `${Math.max(92, (hoverGhost.durationMinutes / 60) * pxPerHour)}px`,
                }}
              >
                <span>+ Mini-tarefa</span>
              </div>
            ) : (
              <span className="details-empty-hint">Clique aqui para adicionar mini-tarefa</span>
            )}
          </div>
        )}

        {isContinuousParent && rows.length > 0 && (
          <div
            className="details-cycle-caption tabular-nums"
            style={{ marginLeft: `${continuousCycleLeftPx}px` }}
          >
            Ciclo de {continuousCycleSlotStart.slice(8, 10)}/{continuousCycleSlotStart.slice(5, 7)}
            {parentNode.dailyTime ? ` · ${parentNode.dailyTime}` : ''} · repete a cada dia/ciclo
          </div>
        )}

        {rows.map((rowItems, rowIdx) => (
          <div key={rowIdx} className="details-row-group">
            <div className="details-row-track">
              {rowIdx === rows.length - 1 &&
                hoverGhost?.kind === 'details' &&
                hoverGhost.parentId === parentNode.id &&
                !interaction && (
                  <div
                    className="detail-hover-ghost"
                    style={{
                      left: `${Math.max(
                        4,
                        (hoverGhost.startMinutes / 60) * pxPerHour - parentAbsLeftPx
                      )}px`,
                      width: `${Math.max(92, (hoverGhost.durationMinutes / 60) * pxPerHour)}px`,
                    }}
                  >
                    <span>+ Mini-tarefa</span>
                  </div>
                )}

              {rowIdx === rows.length - 1 &&
                dragGhostSpan &&
                dragGhostSpan.parentId === parentNode.id && (
                  <div
                    className="detail-hover-ghost active"
                    style={{
                      left: `${Math.max(0, dragGhostSpan.leftPx - parentAbsLeftPx)}px`,
                      width: `${dragGhostSpan.widthPx}px`,
                    }}
                  >
                    <span>+ {dragGhostSpan.label}</span>
                  </div>
                )}

              {rowItems.map((item) => {
                const { node: child, left: childLeft, width: childWidth, isManipulating } = item;
                const childTheme = COLOR_THEMES[child.color];
                const childProgress = getTaskProgress(child, nowAt);
                const childHasChildren = child.children.length > 0;
                const childDoneVisual = isContinuousParent
                  ? isContinuousChildDoneOnDate(child, nowAt)
                  : childHasChildren
                  ? childProgress === 100
                  : child.done;
                const childIsHolding = holdingNodeId === child.id;
                const isMicroChild = !isContinuousParent && !child.isMilestone && childWidth < 22;
                const renderChildWidth = child.isMilestone
                  ? Math.max(115, Math.min(220, child.title.length * 7.4 + 54))
                  : childWidth;

                return (
                  <div
                    key={child.id}
                    role="button"
                    tabIndex={0}
                    className={`detail-sub-bar ${childDoneVisual ? 'done' : ''} ${
                      child.isMilestone ? 'is-milestone' : ''
                    } ${isMicroChild ? 'is-micro-tick' : ''} ${isManipulating ? 'is-manipulating' : ''} ${
                      childIsHolding ? 'is-holding' : ''
                    }`}
                    style={{
                      left: `${childLeft}px`,
                      width: `${renderChildWidth}px`,
                      borderColor: childDoneVisual
                        ? `rgba(${childTheme.highlightRgb.join(',')}, 0.48)`
                        : child.isMilestone
                        ? `rgba(${childTheme.highlightRgb.join(',')}, 0.52)`
                        : 'rgba(255, 255, 255, 0.13)',
                      backgroundColor: childDoneVisual
                        ? `rgba(${childTheme.rgb.join(',')}, 0.24)`
                        : child.isMilestone
                        ? `rgba(${childTheme.rgb.join(',')}, 0.16)`
                        : 'rgba(255, 255, 255, 0.055)',
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenContextMenu(child.id, e.clientX, e.clientY);
                    }}
                    onClick={
                      isContinuousParent
                        ? (e) => {
                            const target = e.target as HTMLElement;
                            if (
                              target.closest('.detail-check-btn') ||
                              target.closest('.detail-expand-btn')
                            ) {
                              return;
                            }
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            onOpenNode(child.id, {
                              left: r.left,
                              right: r.right,
                              top: r.top,
                              bottom: r.bottom,
                              clickX: e.clientX || r.left + 60,
                            });
                          }
                        : undefined
                    }
                    onPointerDown={(e) => {
                      if (isContinuousParent) return;
                      if (e.button !== 0) return;
                      const target = e.target as HTMLElement;
                      if (
                        target.closest('.detail-check-btn') ||
                        target.closest('.detail-expand-btn')
                      ) {
                        return;
                      }
                      e.stopPropagation();
                      const edge = target.dataset.edge;
                      const kind =
                        edge === 'start'
                          ? 'resize-start'
                          : edge === 'end'
                          ? 'resize-end'
                          : 'move-node';
                      if (kind === 'move-node') startHoldTimers(child.id);
                      setInteraction({
                        kind,
                        nodeId: child.id,
                        parentId: parentNode.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origStartAt: child.startAt,
                        origEndAt: child.endAt,
                        currentStartAt: child.startAt,
                        currentEndAt: child.endAt,
                        moved: false,
                        targetEl: e.currentTarget,
                      });
                    }}
                  >
                    {childHasChildren && childProgress > 0 && (
                      <div
                        className="detail-sub-progress-bg"
                        style={{
                          width: `${childProgress}%`,
                          backgroundColor: `rgba(${childTheme.rgb.join(',')}, 0.26)`,
                        }}
                      />
                    )}

                    {childIsHolding && <div className="hold-progress-bar" />}

                    {!isMicroChild && child.mode === 'checklist' && (
                      <button
                        type="button"
                        className={`detail-expand-btn ${child.expanded ? 'expanded' : ''}`}
                        aria-label={child.expanded ? `Recolher ${child.title}` : `Expandir ${child.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleExpand(child.id);
                        }}
                      >
                        <ChevronRight size={11} />
                      </button>
                    )}

                    {!isMicroChild && !childHasChildren && child.mode === 'checklist' && (
                      <button
                        type="button"
                        className={`detail-check-btn ${childDoneVisual ? 'checked' : ''}`}
                        style={
                          childDoneVisual
                            ? { backgroundColor: childTheme.swatch, borderColor: childTheme.swatch }
                            : undefined
                        }
                        aria-label={childDoneVisual ? `Desmarcar ${child.title}` : `Concluir ${child.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDone(child.id);
                        }}
                      >
                        {childDoneVisual && <Check size={10} />}
                      </button>
                    )}

                    {child.isMilestone && (
                      <Diamond
                        size={11}
                        className="detail-milestone-icon"
                        style={{ color: childTheme.swatch, flexShrink: 0 }}
                      />
                    )}

                    <span className={isMicroChild ? 'detail-micro-label' : 'detail-sub-title'}>
                      {child.title}
                    </span>

                    {!isContinuousParent && !child.isMilestone && !isMicroChild && (
                      <>
                        <div className="bar-edge-handle left" data-edge="start" />
                        <div className="bar-edge-handle right" data-edge="end" />
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {rowItems
              .filter((item) => item.node.expanded && item.node.mode === 'checklist')
              .map((item) => {
                const childAbsLeft = parentAbsLeftPx + item.left;
                const childDelta = item.isManipulating
                  ? diffMinutes(item.node.startAt, item.startAt)
                  : parentDeltaMins;
                return (
                  <div key={`${item.node.id}-details`} className="nested-details-wrap">
                    {renderDetailsLane(
                      item.node,
                      Math.max(0, item.left),
                      item.width,
                      childAbsLeft,
                      childDelta,
                      depth + 1
                    )}
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    );
  };

  // Dragged bar live tooltip
  const activeDragTooltip = useMemo(() => {
    if (!interaction || interaction.kind === 'create-node' || !interaction.moved) return null;
    return {
      startAt: interaction.currentStartAt,
      endAt: interaction.currentEndAt,
      duration: formatDurationHuman(interaction.currentStartAt, interaction.currentEndAt),
    };
  }, [interaction]);

  return (
    <div className="timeline-shell">
      <div
        ref={scrollContainerRef}
        className={`timeline-scroll-area ${interaction ? 'is-dragging' : ''} ${compactMode ? 'is-compact' : ''}`}
        onMouseLeave={() => setHoverGhost(null)}
        onPointerCancel={() => {
          clearHoldTimers();
          setInteraction(null);
          touchTapRef.current = null;
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-pulso-inbox-id')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={(e) => {
          const inboxId = e.dataTransfer.getData('application/x-pulso-inbox-id');
          if (!inboxId) return;
          e.preventDefault();
          const mins = snapMinutes(clientXToMinutesFromOrigin(e.clientX), pxPerHour);
          onDropInboxAt(inboxId, addMinutes(originIso, mins));
        }}
      >
        <div
          key={focusedTask?.id ?? 'root'}
          className={`timeline-surface ${focusedTask ? 'focus-enter' : ''}`}
          style={{ width: `${totalWidth}px` }}
        >
          {/* Virtualized Precision Chronometer Ruler */}
          <div className="ruler-sticky">
            {focusedTask && (
              <div className="focused-context-strip">
                <button type="button" className="focus-back-btn" onClick={onExitFocus}>
                  <ChevronRight size={13} style={{ transform: 'rotate(180deg)' }} />
                  <span>Voltar</span>
                </button>
                <span
                  className="focus-strip-dot"
                  style={{ backgroundColor: COLOR_THEMES[focusedTask.color].swatch }}
                />
                <span className="focus-strip-title">{focusedTask.title}</span>
                <span className="focus-strip-window tabular-nums">
                  {formatShortDateTime(focusedTask.startAt)} → {formatShortDateTime(focusedTask.endAt)} (
                  {formatDurationHuman(focusedTask.startAt, focusedTask.endAt)})
                </span>
                <span className="focus-strip-pct tabular-nums">
                  {getTaskProgress(focusedTask, nowAt)}%
                </span>
              </div>
            )}

            <div className="ruler-days-tier">
              {visibleDays.map((day) => {
                const compact = day.widthPx < 92;
                const ultraCompact = day.widthPx < 54;
                const showMonthOnFirst = day.date.getDate() === 1;
                return (
                  <div
                    key={day.key}
                    className={`ruler-day-cell ${day.isToday ? 'is-today' : ''} ${
                      day.isWeekend ? 'is-weekend' : ''
                    } ${showMonthOnFirst ? 'is-month-start' : ''}`}
                    style={{ left: `${day.leftPx}px`, width: `${day.widthPx}px` }}
                  >
                    {ultraCompact ? (
                      <span className="ruler-day-compact tabular-nums">
                        {showMonthOnFirst ? (
                          <span className="ruler-month-tag">{formatMonthShort(day.date)}</span>
                        ) : (
                          <span>{formatDayNumber(day.date)}</span>
                        )}
                      </span>
                    ) : compact ? (
                      <span className="ruler-day-compact tabular-nums">
                        <span style={{ opacity: 0.55 }}>{formatWeekdayTiny(day.date)}</span>{' '}
                        <span>{formatDayNumber(day.date)}</span>
                      </span>
                    ) : (
                      <span className="ruler-day-full tabular-nums">{formatDayHeader(day.date)}</span>
                    )}

                    {/* Cognitive Load 3px Heatmap Ribbon */}
                    {day.loadCount > 0 && (
                      <span
                        className={`ruler-heat-ribbon level-${day.loadLevel}`}
                        title={`${day.loadCount} linhas ativas neste dia`}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {tickStepMins > 0 && (
              <div className="ruler-hours-tier">
                {visibleHourTicks.map((tick) => (
                  <div
                    key={tick.key}
                    className={`ruler-hour-tick tabular-nums ${tick.isMidnight ? 'midnight' : ''}`}
                    style={{ left: `${tick.leftPx}px` }}
                  >
                    <span>{tick.label}</span>
                  </div>
                ))}
              </div>
            )}

            {showNowLine && (
              <div className="now-ruler-capsule tabular-nums" style={{ left: `${nowLeftPx}px` }}>
                {formatHour(nowDate)}
              </div>
            )}
          </div>

          {/* Interactive Timeline Canvas */}
          <div
            ref={lanesBodyRef}
            className="timeline-lanes-body"
            onPointerMove={(e) => {
              if (e.pointerType === 'touch') {
                if (touchTapRef.current) {
                  const dx = Math.abs(e.clientX - touchTapRef.current.x);
                  const dy = Math.abs(e.clientY - touchTapRef.current.y);
                  if (dx > 8 || dy > 8) {
                    touchTapRef.current = null;
                    clearHoldTimers();
                  }
                }
                return;
              }
              if (interaction) return;
              const target = e.target as HTMLElement;
              if (
                target.closest('.pure-task-bar') ||
                target.closest('.milestone-diamond-wrap') ||
                target.closest('.details-sub-lane') ||
                target.closest('.section-zone-header')
              ) {
                if (hoverGhost?.kind === 'canvas') setHoverGhost(null);
                return;
              }
              const bodyRect = lanesBodyRef.current?.getBoundingClientRect();
              if (!bodyRect) return;
              const mins = snapMinutes(clientXToMinutesFromOrigin(e.clientX), pxPerHour);
              const rawY = e.clientY - bodyRect.top;
              const yPx = Math.max(22, rawY - barHeight / 2);
              setHoverGhost((prev) => {
                if (
                  prev?.kind === 'canvas' &&
                  prev.startMinutes === mins &&
                  Math.abs(prev.yPx - yPx) < 10
                ) {
                  return prev;
                }
                return {
                  kind: 'canvas',
                  startMinutes: mins,
                  durationMinutes: defaultCreateDurationMins,
                  yPx,
                };
              });
            }}
            onPointerDown={(e) => {
              if (e.pointerType === 'touch') return;
              if (e.button !== 0) return;
              const target = e.target as HTMLElement;
              if (
                target.closest('.pure-task-bar') ||
                target.closest('.milestone-diamond-wrap') ||
                target.closest('.details-sub-lane') ||
                target.closest('.section-zone-header') ||
                target.closest('.now-overdue-pill')
              ) {
                return;
              }
              onClearSelection();
              const mins = snapMinutes(clientXToMinutesFromOrigin(e.clientX), pxPerHour);
              setHoverGhost(null);
              setInteraction({
                kind: 'create-node',
                parentId: focusedTask ? focusedTask.id : null,
                anchorMinutes: mins,
                currentMinutes: mins + defaultCreateDurationMins,
                startClientX: e.clientX,
                startClientY: e.clientY,
                moved: false,
              });
            }}
          >
            {/* Pure CSS Grid + Today Highlight + Routine Zones */}
            <div className="grid-backdrop" style={gridBackdropStyle} aria-hidden="true">
              {visibleRoutineBands.map((b) => (
                <div
                  key={b.key}
                  className="grid-routine-band"
                  style={{ left: `${b.leftPx}px`, width: `${b.widthPx}px`, background: b.color }}
                />
              ))}
              <div
                className="grid-today-wash"
                style={{ left: `${todayColLeft}px`, width: `${dayColWidth}px` }}
              />
            </div>

            {/* Live "Agora" Vertical Hairline + Overdue Rescue Pill */}
            {showNowLine && (
              <>
                <div className="now-hairline" style={{ left: `${nowLeftPx}px` }} aria-hidden="true" />
                {!focusedTask && overdueDeadlineCount > 0 && (
                  <div className="now-overdue-pill" style={{ left: `${nowLeftPx}px` }}>
                    <AlertTriangle size={11} />
                    <span>{overdueDeadlineCount} vencida{overdueDeadlineCount > 1 ? 's' : ''}</span>
                    <button type="button" onClick={() => onRescheduleOverdue(1)}>+1d</button>
                    <button type="button" onClick={() => onRescheduleOverdue(7)}>+7d</button>
                  </div>
                )}
              </>
            )}

            {/* SVG Dependency Curves Layer */}
            {!focusedTask && groupBy === 'none' && (
              <svg className="dependencies-svg-layer" width={totalWidth} height={Math.max(400, nodes.length * rowStep + 80)}>
                {nodes.map((n) =>
                  (n.dependsOn ?? []).map((depId) => {
                    const from = barLayoutMap.get(depId);
                    const to = barLayoutMap.get(n.id);
                    if (!from || !to) return null;
                    const x1 = from.left + from.width;
                    const y1 = 22 + from.rowIdx * rowStep + barHeight / 2;
                    const x2 = to.left;
                    const y2 = 22 + to.rowIdx * rowStep + barHeight / 2;
                    const cx = (x1 + x2) / 2;
                    return (
                      <path
                        key={`${depId}-${n.id}`}
                        d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke="rgba(161, 161, 170, 0.35)"
                        strokeWidth="1.5"
                        strokeDasharray="4 3"
                      />
                    );
                  })
                )}
              </svg>
            )}

            {/* Hover Ghost */}
            {hoverGhost?.kind === 'canvas' && !interaction && (
              <div
                className="hover-create-ghost"
                style={{
                  left: `${(hoverGhost.startMinutes / 60) * pxPerHour}px`,
                  width: `${Math.max(84, (hoverGhost.durationMinutes / 60) * pxPerHour)}px`,
                  top: `${hoverGhost.yPx}px`,
                }}
              >
                <span>
                  {focusedTask ? '+ Nova mini-tarefa' : '+ Nova linha'} ·{' '}
                  {formatShortDateTime(addMinutes(originIso, hoverGhost.startMinutes))}
                </span>
              </div>
            )}

            {/* Drag Create Ghost */}
            {dragGhostSpan && dragGhostSpan.parentId === (focusedTask?.id ?? null) && (
              <div
                className="ghost-create-bar"
                style={{ left: `${dragGhostSpan.leftPx}px`, width: `${dragGhostSpan.widthPx}px` }}
              >
                <span>+ {dragGhostSpan.label}</span>
              </div>
            )}

            {filteredNodes.length === 0 && (
              <div className="timeline-empty-state">
                <div className="empty-state-icon">
                  <Sparkles size={20} />
                </div>
                <h2 className="empty-state-title">
                  {focusedTask ? 'Janela focada sem etapas' : 'Nenhuma linha visível'}
                </h2>
                <p className="empty-state-desc">
                  Clique no espaço vazio ou use Captura Rápida (Q) para criar uma tarefa contínua ou de prazo único.
                </p>
                <div className="empty-state-actions">
                  <button type="button" className="topbar-primary-btn" onClick={onCreateQuickTask}>
                    <Plus size={14} />
                    <span>Nova linha</span>
                  </button>
                  {!focusedTask && nodes.length === 0 && (
                    <button type="button" className="topbar-ghost-btn" onClick={onLoadSeedTasks}>
                      Carregar exemplos
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Grouped Sections */}
            <div className="lanes-stack">
              {packedSections.map((sec) => {
                const isCollapsed = Boolean(collapsedGroups[sec.id]);
                return (
                  <div key={sec.id} className="timeline-section-block">
                    {sec.title && (
                      <button
                        type="button"
                        className="section-zone-header"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [sec.id]: !prev[sec.id] }))
                        }
                      >
                        <ChevronDown
                          size={13}
                          style={{
                            transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                            transition: 'transform 0.16s ease',
                          }}
                        />
                        {sec.id === 'continuous' && <Repeat size={12} style={{ color: '#30D158' }} />}
                        <span>{sec.title}</span>
                        {sec.badge && <span className="section-zone-count tabular-nums">{sec.badge}</span>}
                      </button>
                    )}

                    {!isCollapsed &&
                      sec.rows.map((row) => {
                        const rowKey = row.map((e) => e.node.id).join('__');
                        const expandedEntry = row.find(
                          (e) =>
                            e.node.expanded &&
                            e.node.mode === 'checklist' &&
                            !e.node.isMilestone
                        );
                        const expandedEdit =
                          expandedEntry &&
                          interaction &&
                          interaction.kind !== 'create-node' &&
                          interaction.nodeId === expandedEntry.node.id
                            ? interaction
                            : null;
                        const expandedStartAt = expandedEdit
                          ? expandedEdit.currentStartAt
                          : expandedEntry?.node.startAt;
                        const expandedEndAt = expandedEdit
                          ? expandedEdit.currentEndAt
                          : expandedEntry
                          ? getEffectiveEndAt(expandedEntry.node, horizonEndIso)
                          : undefined;
                        const expandedLeftPx = expandedStartAt
                          ? (diffMinutes(originIso, expandedStartAt) / 60) * pxPerHour
                          : 0;
                        const expandedWidthPx =
                          expandedStartAt && expandedEndAt
                            ? Math.max(32, (diffMinutes(expandedStartAt, expandedEndAt) / 60) * pxPerHour)
                            : 0;
                        const expandedDeltaMins =
                          expandedEdit && expandedEdit.kind === 'move-node'
                            ? diffMinutes(expandedEdit.origStartAt, expandedEdit.currentStartAt)
                            : 0;

                        return (
                          <div
                            key={rowKey}
                            className={`task-group ${
                              row.some((e) => verticalDropTargetId === e.node.id) ? 'drop-target' : ''
                            }`}
                            onDragOver={(e) => {
                              const anchorId = row[0]?.node.id;
                              if (verticalDragId && anchorId && verticalDragId !== anchorId) {
                                e.preventDefault();
                                setVerticalDropTargetId(anchorId);
                              }
                            }}
                            onDrop={(e) => {
                              const anchorId = row[0]?.node.id;
                              if (verticalDragId && anchorId && verticalDragId !== anchorId) {
                                e.preventDefault();
                                onReorderNodes(verticalDragId, anchorId);
                                setVerticalDragId(null);
                                setVerticalDropTargetId(null);
                              }
                            }}
                          >
                            <div className="timeline-lane">
                              {row.map(({ node }) => {
                                const activeEdit =
                                  interaction &&
                                  interaction.kind !== 'create-node' &&
                                  interaction.nodeId === node.id
                                    ? interaction
                                    : null;

                                const startAt = activeEdit ? activeEdit.currentStartAt : node.startAt;
                                const endAt = activeEdit
                                  ? activeEdit.currentEndAt
                                  : getEffectiveEndAt(node, horizonEndIso);

                                const leftPx = (diffMinutes(originIso, startAt) / 60) * pxPerHour;
                                const rawWidthPx = (diffMinutes(startAt, endAt) / 60) * pxPerHour;
                                const isMicroTick = !node.isMilestone && rawWidthPx < 22;
                                const widthPx = isMicroTick
                                  ? Math.max(8, Math.round(rawWidthPx))
                                  : Math.max(22, rawWidthPx);

                                const visLeftBound = visibleStartHour * pxPerHour - 240;
                                const visRightBound = visibleEndHour * pxPerHour + 240;
                                const renderLeftPx =
                                  !isMicroTick && widthPx > 3200
                                    ? Math.max(leftPx, visLeftBound)
                                    : leftPx;
                                const renderRightPx =
                                  !isMicroTick && widthPx > 3200
                                    ? Math.min(leftPx + widthPx, visRightBound)
                                    : leftPx + widthPx;
                                const renderWidthPx = Math.max(8, renderRightPx - renderLeftPx);
                                const progress = getTaskProgress(node, nowAt);
                                const nowRatio = getTaskNowRatio(node, nowAt, endAt);
                                const overdue = isTaskOverdue(node, nowAt);
                                const continuousEval =
                                  node.kind === 'continuous'
                                    ? buildContinuousUrgencyGradient(node, nowAt, nowRatio)
                                    : null;
                                const gradientBg = continuousEval
                                  ? continuousEval.background
                                  : buildUrgencyGradient(
                                      node.color,
                                      node.urgencyModel,
                                      progress / 100,
                                      nowRatio
                                    );
                                const cycleUrgency = continuousEval?.cycleUrgency ?? null;
                                const numericPaceInfo =
                                  node.mode === 'numeric' ? getAdaptiveNumericPace(node, nowAt) : null;
                                const progressFillBars: Array<{
                                  key: string;
                                  leftPx: number;
                                  widthPx: number;
                                  showSeam: boolean;
                                }> = [];
                                if (node.kind === 'continuous') {
                                  const segments = getContinuousTimelineProgressSegments(
                                    node,
                                    nowAt,
                                    startAt,
                                    endAt,
                                    numericPaceInfo?.perDay
                                  );
                                  for (let i = 0; i < segments.length; i++) {
                                    const seg = segments[i];
                                    const segAbsLeft =
                                      (diffMinutes(originIso, seg.startIso) / 60) * pxPerHour;
                                    const segAbsRight =
                                      (diffMinutes(originIso, seg.endIso) / 60) * pxPerHour;
                                    const clampedLeft = Math.max(renderLeftPx, segAbsLeft);
                                    const clampedRight = Math.min(renderRightPx, segAbsRight);
                                    if (clampedRight > clampedLeft) {
                                      progressFillBars.push({
                                        key: `${seg.kind}-${i}`,
                                        leftPx: clampedLeft - renderLeftPx,
                                        widthPx: clampedRight - clampedLeft,
                                        showSeam:
                                          segAbsRight <= renderRightPx &&
                                          segAbsRight < leftPx + widthPx - 1,
                                      });
                                    }
                                  }
                                } else if (progress > 0) {
                                  const absRight = leftPx + (Math.min(100, progress) / 100) * widthPx;
                                  const clampedLeft = renderLeftPx;
                                  const clampedRight = Math.min(renderRightPx, absRight);
                                  if (clampedRight > clampedLeft) {
                                    progressFillBars.push({
                                      key: 'deadline',
                                      leftPx: clampedLeft - renderLeftPx,
                                      widthPx: clampedRight - clampedLeft,
                                      showSeam: progress < 100 && absRight <= renderRightPx,
                                    });
                                  }
                                }
                                const patternCss = getPatternBackgroundCss(node.pattern);
                                const theme = COLOR_THEMES[node.color];
                                const isExpanded = Boolean(node.expanded && node.mode === 'checklist');
                                const isHolding = holdingNodeId === node.id;
                                const isPulsing = pulsingNodeId === node.id;
                                const isHighlighted = highlightedNodeId === node.id;
                                const isSelected = selectedIds.includes(node.id);
                                const hasConflict = conflictedIds.has(node.id);

                                if (node.isMilestone) {
                                  return (
                                    <div
                                      key={node.id}
                                      role="button"
                                      tabIndex={0}
                                      className={`milestone-diamond-wrap ${isSelected ? 'is-selected' : ''}`}
                                      style={{ left: `${leftPx}px` }}
                                      onClick={(e) => {
                                        const r = e.currentTarget.getBoundingClientRect();
                                        onOpenNode(node.id, {
                                          left: r.left,
                                          right: r.right,
                                          top: r.top,
                                          bottom: r.bottom,
                                          clickX: e.clientX,
                                        });
                                      }}
                                      onContextMenu={(e) => {
                                        e.preventDefault();
                                        onOpenContextMenu(node.id, e.clientX, e.clientY);
                                      }}
                                    >
                                      <span
                                        className={`milestone-diamond ${node.done ? 'done' : ''}`}
                                        style={{
                                          borderColor: theme.swatch,
                                          backgroundColor: node.done
                                            ? theme.swatch
                                            : `rgba(${theme.rgb.join(',')}, 0.28)`,
                                          boxShadow: `0 0 16px rgba(${theme.rgb.join(',')}, 0.55)`,
                                        }}
                                      />
                                      <span className="milestone-label">{node.title}</span>
                                    </div>
                                  );
                                }

                                // Scheduled cycle pips along continuous bars
                                const cycleDates =
                                  node.kind === 'continuous' && pxPerHour >= 3.5
                                    ? getScheduledDatesInRange(
                                        startAt.slice(0, 10),
                                        endAt.slice(0, 10),
                                        startAt,
                                        node.recurrence
                                      ).slice(0, 35)
                                    : [];
                                const completedSet = new Set(node.completedDates ?? []);
                                const restSet = new Set(node.restDates ?? []);

                                const showInternalTitle = widthPx >= 130;
                                const showExtraMeta = widthPx >= 185;
                                const numericSmart =
                                  node.mode === 'numeric'
                                    ? getSmartNumericSteps(
                                        node.targetValue ?? 100,
                                        numericPaceInfo?.perDay ?? 1
                                      )
                                    : null;
                                const numericPaceText =
                                  node.mode === 'numeric' && showExtraMeta
                                    ? `${formatNumericValue(node.currentValue ?? 0, node.unit)} / ${formatNumericValue(
                                        node.targetValue ?? 0,
                                        node.unit
                                      )}`
                                    : null;

                                return (
                                  <div key={node.id} style={{ display: 'contents' }}>
                                    <div
                                      role="button"
                                      tabIndex={0}
                                      aria-label={node.title}
                                      className={`pure-task-bar kind-${node.kind} ${
                                        isMicroTick ? 'is-micro-tick' : ''
                                      } ${
                                        activeEdit ? 'is-manipulating' : ''
                                      } ${isHolding ? 'is-holding' : ''} ${
                                        overdue ? 'is-overdue' : ''
                                      } ${isPulsing ? 'is-pulsing' : ''} ${
                                        isHighlighted ? 'is-highlighted' : ''
                                      } ${isSelected ? 'is-selected' : ''} ${
                                        hasConflict ? 'has-conflict' : ''
                                      }`}
                                      style={{
                                        left: `${renderLeftPx}px`,
                                        width: `${renderWidthPx}px`,
                                        background: gradientBg,
                                        borderColor: overdue
                                          ? 'rgba(255, 69, 58, 0.72)'
                                          : isPulsing
                                          ? 'rgba(255, 255, 255, 0.78)'
                                          : `rgba(${theme.highlightRgb.join(',')}, 0.28)`,
                                        ...(overdue
                                          ? {
                                              boxShadow:
                                                '0 0 0 1px rgba(255, 69, 58, 0.35), 0 6px 20px rgba(255, 69, 58, 0.18)',
                                            }
                                          : {}),
                                      }}
                                      onContextMenu={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        onOpenContextMenu(node.id, e.clientX, e.clientY);
                                      }}
                                      onDragOver={(e) => {
                                        if (verticalDragId && verticalDragId !== node.id) {
                                          e.preventDefault();
                                          setVerticalDropTargetId(node.id);
                                        }
                                      }}
                                      onDrop={(e) => {
                                        if (verticalDragId && verticalDragId !== node.id) {
                                          e.preventDefault();
                                          onReorderNodes(verticalDragId, node.id);
                                          setVerticalDragId(null);
                                          setVerticalDropTargetId(null);
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          const domRect = e.currentTarget.getBoundingClientRect();
                                          onOpenNode(node.id, {
                                            left: domRect.left,
                                            right: domRect.right,
                                            top: domRect.top,
                                            bottom: domRect.bottom,
                                            clickX: domRect.left + 80,
                                          });
                                        }
                                      }}
                                      onPointerDown={(e) => {
                                        if (e.button !== 0) return;
                                        const target = e.target as HTMLElement;
                                        if (
                                          target.closest('.bar-expand-btn') ||
                                          target.closest('.bar-leaf-check') ||
                                          target.closest('.bar-reorder-grip') ||
                                          target.closest('.cycle-pip-btn') ||
                                          target.closest('.bar-cycle-today-btn') ||
                                          target.closest('.bar-numeric-quick-add')
                                        ) {
                                          return;
                                        }
                                        if (e.pointerType === 'touch') {
                                          touchTapRef.current = {
                                            x: e.clientX,
                                            y: e.clientY,
                                            nodeId: node.id,
                                          };
                                          holdFiredRef.current = false;
                                          startHoldTimers(node.id);
                                          return;
                                        }
                                        e.stopPropagation();
                                        const edge = target.dataset.edge;
                                        const kind =
                                          edge === 'start'
                                            ? 'resize-start'
                                            : edge === 'end'
                                            ? 'resize-end'
                                            : 'move-node';
                                        if (kind === 'move-node') startHoldTimers(node.id);
                                        setInteraction({
                                          kind,
                                          nodeId: node.id,
                                          parentId: focusedTask?.id ?? null,
                                          startClientX: e.clientX,
                                          startClientY: e.clientY,
                                          origStartAt: node.startAt,
                                          origEndAt: node.endAt,
                                          currentStartAt: node.startAt,
                                          currentEndAt: node.endAt,
                                          moved: false,
                                          targetEl: e.currentTarget,
                                        });
                                      }}
                                      onClick={(e) => {
                                        if (Date.now() - pinchLastEndAtRef.current < 200) {
                                          touchTapRef.current = null;
                                          return;
                                        }
                                        if (!touchTapRef.current || touchTapRef.current.nodeId !== node.id) {
                                          return;
                                        }
                                        const start = touchTapRef.current;
                                        touchTapRef.current = null;
                                        clearHoldTimers();
                                        if (holdFiredRef.current) {
                                          holdFiredRef.current = false;
                                          return;
                                        }
                                        if (
                                          Math.abs(e.clientX - start.x) > 10 ||
                                          Math.abs(e.clientY - start.y) > 10
                                        ) {
                                          return;
                                        }
                                        const domRect = e.currentTarget.getBoundingClientRect();
                                        onOpenNode(node.id, {
                                          left: domRect.left,
                                          right: domRect.right,
                                          top: domRect.top,
                                          bottom: domRect.bottom,
                                          clickX: e.clientX || domRect.left + 80,
                                        });
                                      }}
                                    >
                                      {/* Progress Fill */}
                                      {progressFillBars.map((fill) => (
                                        <div
                                          key={fill.key}
                                          className={`bar-pattern-fill ${
                                            node.pattern === 'solid' ? 'is-solid' : ''
                                          } has-progress`}
                                          style={{
                                            left: `${fill.leftPx}px`,
                                            width: `${fill.widthPx}px`,
                                          }}
                                        >
                                          {node.pattern !== 'solid' && (
                                            <div
                                              className="bar-pattern-texture"
                                              style={{
                                                backgroundImage: patternCss.backgroundImage,
                                                backgroundSize: patternCss.backgroundSize,
                                              }}
                                            />
                                          )}
                                          {fill.showSeam && <div className="bar-progress-seam" />}
                                        </div>
                                      ))}

                                      {/* Distinct Kind End-Marker: Deadline Cap vs Continuous Open Fade */}
                                      {node.kind === 'deadline' ? (
                                        <div
                                          className="bar-deadline-cap"
                                          style={{ backgroundColor: theme.swatch }}
                                          title="Prazo Único"
                                        />
                                      ) : (
                                        <div className="bar-continuous-tail" title="Contínua / Recorrente" />
                                      )}

                                      {/* Continuous Daily Cycle Pips along bottom edge */}
                                      {cycleDates.length > 0 && (
                                        <div className="bar-cycle-pips">
                                          {cycleDates.map((dIso) => {
                                            const pipLeft =
                                              ((parseLocalDateTime(`${dIso}T12:00`).getTime() -
                                                parseLocalDateTime(startAt).getTime()) /
                                                3600000) *
                                                pxPerHour -
                                              (renderLeftPx - leftPx);
                                            if (pipLeft < 8 || pipLeft > renderWidthPx - 12) return null;
                                            const isPipDone = completedSet.has(dIso);
                                            const isPipRest = restSet.has(dIso);
                                            const isTodayPip = dIso === toLocalISODate(nowDate);
                                            return (
                                              <button
                                                key={dIso}
                                                type="button"
                                                className={`cycle-pip-btn ${isPipDone ? 'done' : ''} ${
                                                  isPipRest ? 'rest' : ''
                                                } ${isTodayPip ? 'today' : ''}`}
                                                style={{ left: `${pipLeft}px` }}
                                                title={`${dIso} · ${
                                                  isPipDone ? 'Concluído (clique p/ desmarcar)' : 'Check-in neste dia'
                                                }`}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  onUpdateNode(toggleCycleCheckin(node, dIso));
                                                }}
                                              />
                                            );
                                          })}
                                        </div>
                                      )}

                                      {isHolding && <div className="hold-progress-bar" />}

                                      <div className="bar-sticky-inner">
                                        {!isMicroTick && (
                                          <span
                                            className="bar-reorder-grip"
                                          draggable
                                          onDragStart={(e) => {
                                            e.stopPropagation();
                                            setVerticalDragId(node.id);
                                            e.dataTransfer.effectAllowed = 'move';
                                            e.dataTransfer.setData('text/plain', node.id);
                                          }}
                                          onDragEnd={() => {
                                            setVerticalDragId(null);
                                            setVerticalDropTargetId(null);
                                          }}
                                          title="Arrastar verticalmente para reordenar raia"
                                        >
                                          <GripVertical size={11} />
                                        </span>
                                        )}

                                        {node.mode === 'checklist' && showInternalTitle && (
                                          <button
                                            type="button"
                                            className={`bar-expand-btn ${isExpanded ? 'expanded' : ''}`}
                                            aria-label={isExpanded ? `Recolher ${node.title}` : `Expandir ${node.title}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onToggleExpand(node.id);
                                            }}
                                          >
                                            <ChevronRight size={13} />
                                          </button>
                                        )}

                                        {node.kind === 'deadline' &&
                                          node.children.length === 0 &&
                                          node.mode === 'checklist' && (
                                            <button
                                              type="button"
                                              className={`bar-leaf-check ${node.done ? 'checked' : ''}`}
                                              style={
                                                node.done
                                                  ? { backgroundColor: theme.swatch, borderColor: theme.swatch }
                                                  : undefined
                                              }
                                              aria-label={
                                                node.done ? `Desmarcar ${node.title}` : `Concluir ${node.title}`
                                              }
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                onToggleDone(node.id);
                                              }}
                                            >
                                              {node.done && <Check size={11} />}
                                            </button>
                                          )}

                                        {node.pinned && showInternalTitle && (
                                          <Pin size={11} style={{ color: 'rgba(255,255,255,0.75)', flexShrink: 0 }} />
                                        )}

                                        {showInternalTitle && (
                                          <span className="bar-pure-title">{node.title}</span>
                                        )}

                                        {node.kind === 'continuous' && node.dailyTime && showExtraMeta && (
                                          <span className="bar-daily-time-chip tabular-nums">
                                            {node.dailyEndTime
                                              ? `${node.dailyTime}–${node.dailyEndTime}`
                                              : node.dailyTime}
                                          </span>
                                        )}

                                        {node.kind === 'continuous' && node.indefinite && showExtraMeta && (
                                          <span
                                            className="bar-infinite-chip"
                                            title="Repete continuamente sem data final"
                                          >
                                            ∞
                                          </span>
                                        )}

                                        {node.kind === 'continuous' && showExtraMeta && cycleUrgency && (
                                          cycleUrgency.state === 'pending_today' || cycleUrgency.state === 'done_today' ? (
                                            <button
                                              type="button"
                                              className={`bar-cycle-today-btn ${cycleUrgency.state === 'done_today' ? 'done' : ''}`}
                                              title={cycleUrgency.label}
                                              onPointerDown={(e) => e.stopPropagation()}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                onUpdateNode(toggleCycleCheckin(node, nowAt));
                                              }}
                                            >
                                              <Check size={10} />
                                              <span>{cycleUrgency.state === 'done_today' ? 'Feito hoje' : 'Hoje'}</span>
                                            </button>
                                          ) : (
                                            <span className="bar-cycle-muted-chip" title={cycleUrgency.label}>
                                              {cycleUrgency.state === 'rest_today'
                                                ? 'Folga hoje'
                                                : cycleUrgency.nextCycleLabel
                                                ? `Próx: ${cycleUrgency.nextCycleLabel}`
                                                : 'Pausa'}
                                            </span>
                                          )
                                        )}

                                        {numericPaceText && (
                                          <span className="bar-numeric-chip tabular-nums">{numericPaceText}</span>
                                        )}

                                        {node.mode === 'numeric' && showExtraMeta && numericSmart && (
                                          (numericPaceInfo?.remaining ?? 0) > 0 ? (
                                            <button
                                              type="button"
                                              className="bar-numeric-quick-add tabular-nums"
                                              title={`Registrar +${formatNumericValue(numericSmart.dailyStep, node.unit)}`}
                                              onPointerDown={(e) => e.stopPropagation()}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                const delta = numericSmart.dailyStep;
                                                const nextVal = Math.max(0, (node.currentValue ?? 0) + delta);
                                                const nextLogs = [
                                                  {
                                                    id: `nl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                                    date: nowAt,
                                                    delta,
                                                  },
                                                  ...(node.numericLogs ?? []),
                                                ].slice(0, 20);
                                                onUpdateNode({
                                                  ...node,
                                                  currentValue: nextVal,
                                                  numericLogs: nextLogs,
                                                });
                                              }}
                                            >
                                              +{numericSmart.dailyStep}
                                            </button>
                                          ) : (
                                            <span className="bar-numeric-done-badge" title="Meta concluída">
                                              ✓
                                            </span>
                                          )
                                        )}

                                        {showExtraMeta && node.energy === 'high' && (
                                          <span className="bar-energy-badge high" title="Energia profunda">
                                            <Zap size={10} />
                                          </span>
                                        )}
                                        {showExtraMeta && node.energy === 'low' && (
                                          <span className="bar-energy-badge low" title="Energia leve">
                                            <Feather size={10} />
                                          </span>
                                        )}

                                        {hasConflict && (
                                          <span className="bar-conflict-badge" title="Conflito de horário">
                                            !
                                          </span>
                                        )}

                                        {isPulsing && <span className="bar-pulsing-dot" title="Em foco no Modo Pulso" />}
                                      </div>

                                      <div className="bar-edge-handle left" data-edge="start" />
                                      {!(node.kind === 'continuous' && node.indefinite) && (
                                        <div className="bar-edge-handle right" data-edge="end" />
                                      )}
                                    </div>

                                    {!showInternalTitle && (
                                      <button
                                        type="button"
                                        draggable
                                        className="bar-external-label"
                                        style={{ left: `${leftPx + widthPx + 8}px` }}
                                        title={`${node.title} · Arraste p/ reordenar linha · Botão direito: ações`}
                                        onDragStart={(e) => {
                                          e.stopPropagation();
                                          setVerticalDragId(node.id);
                                          e.dataTransfer.effectAllowed = 'move';
                                          e.dataTransfer.setData('text/plain', node.id);
                                        }}
                                        onDragEnd={() => {
                                          setVerticalDragId(null);
                                          setVerticalDropTargetId(null);
                                        }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const r = e.currentTarget.getBoundingClientRect();
                                          onOpenNode(node.id, {
                                            left: r.left,
                                            right: r.right,
                                            top: r.top,
                                            bottom: r.bottom,
                                            clickX: e.clientX,
                                          });
                                        }}
                                        onContextMenu={(e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          onOpenContextMenu(node.id, e.clientX, e.clientY);
                                        }}
                                      >
                                        {node.pinned && <Pin size={10} style={{ opacity: 0.75, flexShrink: 0 }} />}
                                        <span>{node.title}</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {expandedEntry &&
                              renderDetailsLane(
                                expandedEntry.node,
                                expandedLeftPx,
                                expandedWidthPx,
                                expandedLeftPx,
                                expandedDeltaMins,
                                1
                              )}
                          </div>
                        );
                      })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Live Drag / Resize Floating Telemetry Pill */}
      {activeDragTooltip && (
        <div className="drag-telemetry-pill tabular-nums">
          <span>{formatShortDateTime(activeDragTooltip.startAt)}</span>
          <span>→</span>
          <span>{formatShortDateTime(activeDragTooltip.endAt)}</span>
          <strong>{activeDragTooltip.duration}</strong>
          <span className="drag-alt-hint">Alt = livre</span>
        </div>
      )}

      {/* Multi-Select Batch Action Floating Bar */}
      {selectedIds.length > 0 && (
        <div className="batch-action-bar">
          <span className="tabular-nums">
            <strong>{selectedIds.length}</strong> selecionada{selectedIds.length > 1 ? 's' : ''}
          </span>
          <button type="button" onClick={() => onBatchAction('shift1d')}>
            <CalendarPlus size={12} /> +1d
          </button>
          <button type="button" onClick={() => onBatchAction('shift7d')}>
            <CalendarPlus size={12} /> +7d
          </button>
          <button type="button" onClick={() => onBatchAction('archive')}>
            <Archive size={12} /> Arquivar
          </button>
          <button type="button" className="danger" onClick={() => onBatchAction('delete')}>
            <Trash2 size={12} /> Excluir
          </button>
          <button type="button" onClick={onClearSelection}>
            Limpar
          </button>
        </div>
      )}
    </div>
  );
}
