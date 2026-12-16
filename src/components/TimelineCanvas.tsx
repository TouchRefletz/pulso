import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  Pause,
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
  formatCountdownHuman,
  formatDayHeader,
  formatDayNumber,
  formatDurationHuman,
  formatEventShortSchedule,
  formatFullDatePt,
  formatHour,
  formatMonthShort,
  formatShortDateTime,
  formatSignedDeltaHuman,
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
  type TaskPriorityTier,
  type TaskProgressDetail,
  buildContinuousUrgencyGradient,
  buildUrgencyGradient,
  computeDayCognitiveLoad,
  formatNumericValue,
  getAdaptiveNumericPace,
  getPatternBackgroundCss,
  getSmartNumericSteps,
  getTaskNowRatio,
  getTaskPriorityTier,
  getTaskProgress,
  getTaskProgressDetail,
  isTaskOverdue,
  sortTasksList,
} from '../utils/models';
import {
  formatShortWeekdayWithDate,
  getContinuousTimelineProgressSegments,
  getScheduledDatesInRange,
  isContinuousChildDoneOnDate,
  resolveEffectiveCycleDate,
  toggleCurrentCycleCheckin,
  toggleCycleCheckin,
} from '../utils/recurrence';
import { detectHourConflicts } from '../utils/tree';
import { ZOOM_MAX, ZOOM_MIN } from './TopBar';

export interface TimelineCameraHandle {
  jumpToTime: (targetMs: number, leadRatio?: number, smooth?: boolean) => void;
  zoomTo: (nextPxPerHour: number, anchorRatio?: number) => void;
  setCamera: (viewStartMs: number, pxPerHour: number) => void;
  getCamera: () => { viewStartMs: number; pxPerHour: number; viewportWidth: number };
}

interface TimelineCanvasProps {
  nodes: TaskNode[];
  focusedTask: TaskNode | null;
  initialPxPerHour: number;
  nowAt: string;
  energyFilter: EnergyLevel | 'all';
  kindFilter: TaskKind | 'all';
  spaceFilter: string | 'all';
  tagFilter: string | 'all';
  groupBy: GroupByMode;
  sortBy: SortByMode;
  compactMode: boolean;
  routineZones: RoutineZone[];
  showRoutineZones: boolean;
  pulsingNodeId: string | null;
  highlightedNodeId: string | null;
  selectedIds: string[];
  cameraRef: React.MutableRefObject<TimelineCameraHandle | null>;
  onZoomSettled: (pxPerHour: number) => void;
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
const HATCH_PATTERN_PERIOD_PX = 12 * Math.SQRT2; // 16.9705627px for 12px -45deg stripes
const PACK_REF_PX_PER_HOUR = 8;
const LEAD_IN_MAX_MINUTES = 7 * 24 * 60;
const PAN_OVERSCAN_PX = 760;
const PAN_REBASE_PX = 680;
const GRID_LINES_OVERFLOW_PX = 820;

const tx3d = (x: number): string => `translate3d(${x.toFixed(2)}px, 0, 0)`;

interface PrecomputedNodeRenderData {
  startMs: number;
  endMs: number;
  isIndefinite: boolean;
  progress: number;
  progressDetail: TaskProgressDetail;
  priorityTier: TaskPriorityTier;
  overdue: boolean;
  nowRatio: number;
  gradientBg: string;
  cycleUrgency: ReturnType<typeof buildContinuousUrgencyGradient>['cycleUrgency'] | null;
  patternCss: { backgroundImage: string; backgroundSize: string };
  numericPaceInfo: ReturnType<typeof getAdaptiveNumericPace> | null;
  numericSmart: ReturnType<typeof getSmartNumericSteps> | null;
  numericPaceText: string | null;
  continuousSegmentsMs: Array<{ key: string; startMs: number; endMs: number }>;
  pauseBandsMs: Array<{
    id: string;
    startMs: number;
    endMs: number;
    startDate: string;
    resumeDate: string;
    reason?: string;
  }>;
  countdownLabel: string;
  shortScheduleLabel: string;
  completedSet: Set<string>;
  restSet: Set<string>;
  isFutureCandidate: boolean;
}

type InteractionState =
  | {
      kind: 'move-node' | 'resize-start' | 'resize-end';
      nodeId: string;
      parentId: string | null;
      startClientX: number;
      startClientY: number;
      startViewStartMs: number;
      lastClientX: number;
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
      startViewStartMs: number;
      lastClientX: number;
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
  viewStartMs: number,
  pxPerHour: number,
  parentAbsLeftPx: number,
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

    const startMs = parseLocalDateTime(startAt).getTime();
    const left = ((startMs - viewStartMs) / 3600000) * pxPerHour - parentAbsLeftPx;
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
  anchorIso: string,
  packPxPerHour: number,
  horizonEndIso: string,
  nowAt?: string,
  packNowLeftPx?: number
): TopLevelRowEntry[][] {
  const entries: TopLevelRowEntry[] = items.map((node) => {
    const effectiveEnd = getEffectiveEndAt(node, horizonEndIso);
    const leftPx = (diffMinutes(anchorIso, node.startAt) / 60) * packPxPerHour;
    const rawWidthPx = (diffMinutes(node.startAt, effectiveEnd) / 60) * packPxPerHour;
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
    const leadInMins = nowAt ? diffMinutes(nowAt, entry.node.startAt) : 0;
    const hasLeadIn = Boolean(
      nowAt &&
        packNowLeftPx !== undefined &&
        entry.node.kind === 'deadline' &&
        !entry.node.isMilestone &&
        getTaskProgress(entry.node, nowAt) < 100 &&
        !isTaskOverdue(entry.node, nowAt) &&
        leadInMins > 0 &&
        leadInMins <= LEAD_IN_MAX_MINUTES &&
        packNowLeftPx < entry.leftPx - 4
    );
    const leadInSpan = hasLeadIn && packNowLeftPx !== undefined ? entry.leftPx - packNowLeftPx : 0;
    const effectiveLeft =
      hasLeadIn && packNowLeftPx !== undefined ? Math.min(entry.leftPx, packNowLeftPx) : entry.leftPx;
    const visualRight = entry.node.isMilestone
      ? entry.leftPx + Math.min(210, Math.max(115, entry.node.title.length * 7.2 + 38))
      : entry.widthPx < 130 && !(hasLeadIn && leadInSpan >= 92)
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
        (iv) => !(effectiveLeft >= iv.right + 18 || visualRight + 18 <= iv.left)
      );
    };

    let placed = false;

    if (entry.node.laneGroupId) {
      for (let r = 0; r < rows.length; r++) {
        if (rowLaneGroups[r] === entry.node.laneGroupId && canFitInRow(r)) {
          rows[r].push(entry);
          rowIntervals[r]!.push({ left: effectiveLeft, right: visualRight });
          placed = true;
          break;
        }
      }
    }

    if (!placed) {
      for (let r = 0; r < rows.length; r++) {
        if (canFitInRow(r)) {
          rows[r].push(entry);
          rowIntervals[r]!.push({ left: effectiveLeft, right: visualRight });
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
      rowIntervals.push([{ left: effectiveLeft, right: visualRight }]);
      rowLaneGroups.push(entry.node.laneGroupId ?? null);
    }
  }

  for (const r of rows) {
    r.sort((a, b) => a.leftPx - b.leftPx);
  }
  return rows;
}

function getZoomScaleLabel(pxPerHour: number): string {
  if (pxPerHour >= 32) return 'Horas';
  if (pxPerHour >= 9.5) return 'Dias';
  if (pxPerHour >= 3.4) return 'Semana';
  return 'Mês';
}

function formatVisibleSpanLabel(viewportWidth: number, pxPerHour: number): string {
  const totalHours = viewportWidth / Math.max(0.1, pxPerHour);
  if (totalHours < 36) return `${Math.max(1, Math.round(totalHours))}h visíveis`;
  if (totalHours < 24 * 45) return `${Math.max(1, Math.round(totalHours / 24))}d visíveis`;
  return `~${Math.max(2, Math.round(totalHours / (24 * 30)))} meses`;
}

export const TimelineCanvas = memo(function TimelineCanvas({
  nodes,
  focusedTask,
  initialPxPerHour,
  nowAt,
  energyFilter,
  kindFilter,
  spaceFilter,
  tagFilter,
  groupBy,
  sortBy,
  compactMode,
  routineZones,
  showRoutineZones,
  pulsingNodeId,
  highlightedNodeId,
  selectedIds,
  cameraRef,
  onZoomSettled,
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lanesBodyRef = useRef<HTMLDivElement | null>(null);
  const scrubberTrackRef = useRef<HTMLDivElement | null>(null);

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  const [camera, setCamera] = useState<{ viewStartMs: number; pxPerHour: number }>(() => {
    const nowMs = parseLocalDateTime(nowAt).getTime();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const leadRatio = vw < 520 ? 0.28 : 0.34;
    return {
      viewStartMs: nowMs - ((vw * leadRatio) / initialPxPerHour) * 3600000,
      pxPerHour: initialPxPerHour,
    };
  });

  const cameraStateRef = useRef(camera);
  const committedCameraRef = useRef(camera);
  const viewportWidthRef = useRef(viewportWidth);
  viewportWidthRef.current = viewportWidth;
  const nowMsRef = useRef(parseLocalDateTime(nowAt).getTime());

  const rulerDaysRef = useRef<HTMLDivElement | null>(null);
  const rulerHoursRef = useRef<HTMLDivElement | null>(null);
  const gridLinesRef = useRef<HTMLDivElement | null>(null);
  const gridBandsRef = useRef<HTMLDivElement | null>(null);
  const sectionRowsStageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const depsSvgRef = useRef<SVGSVGElement | null>(null);
  const nowHairlineRef = useRef<HTMLDivElement | null>(null);
  const nowRulerCapsuleRef = useRef<HTMLDivElement | null>(null);
  const zoomHudRef = useRef<HTMLDivElement | null>(null);
  const zoomHudTitleRef = useRef<HTMLSpanElement | null>(null);
  const zoomHudMetaRef = useRef<HTMLSpanElement | null>(null);
  const lastHudTitleRef = useRef<string>('');
  const lastHudMetaRef = useRef<string>('');
  const lastNowVisibleRef = useRef<boolean | null>(null);

  const [interaction, setInteraction] = useState<InteractionState | null>(null);
  const [hoverGhost, setHoverGhost] = useState<HoverGhost | null>(null);
  const [holdingNodeId, setHoldingNodeId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({
    completed: true,
  });
  const [verticalDragId, setVerticalDragId] = useState<string | null>(null);
  const [verticalDropTargetId, setVerticalDropTargetId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const interactionRef = useRef<InteractionState | null>(null);
  interactionRef.current = interaction;
  const spaceDownRef = useRef<boolean>(false);
  const panRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startViewStartMs: number;
    startScrollTop: number;
  } | null>(null);
  const jumpAnimRafRef = useRef<number | null>(null);
  const cameraTargetRef = useRef<{
    viewStartMs: number;
    pxPerHour: number;
    zoomAnchor?: { anchorMs: number; anchorPx: number };
  } | null>(null);
  const cameraLerpRafRef = useRef<number | null>(null);
  const cameraLerpLastTsRef = useRef<number>(0);
  const isCameraMovingRef = useRef<boolean>(false);
  const cameraIdleTimerRef = useRef<number | null>(null);
  const zoomSettledTimerRef = useRef<number | null>(null);
  const zoomPreviewActiveRef = useRef<boolean>(false);
  const panPreviewActiveRef = useRef<boolean>(false);
  const pendingSettleClearRef = useRef<boolean>(false);
  const rebakeInFlightRef = useRef<boolean>(false);
  const settleWhenLerpEndsRef = useRef<boolean>(false);
  const zoomSettleTimerRef = useRef<number | null>(null);
  const panSettleTimerRef = useRef<number | null>(null);
  const zoomRenderRafRef = useRef<number | null>(null);
  const zoomSettlingTimerRef = useRef<number | null>(null);
  const lastPeriodLabelRef = useRef<string>('');

  const pinchStateRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const pinchPendingRef = useRef<{ zoom: number; anchorRatio: number } | null>(null);
  const pinchRafRef = useRef<number | null>(null);
  const pinchLastEndAtRef = useRef<number>(0);

  const holdVisualTimerRef = useRef<number | null>(null);
  const holdTriggerTimerRef = useRef<number | null>(null);
  const holdFiredRef = useRef<boolean>(false);
  const touchTapRef = useRef<{ x: number; y: number; nodeId: string } | null>(null);

  const onZoomSettledRef = useRef(onZoomSettled);
  onZoomSettledRef.current = onZoomSettled;
  const nowAtRef = useRef(nowAt);
  nowAtRef.current = nowAt;
  const focusedTaskRef = useRef(focusedTask);
  focusedTaskRef.current = focusedTask;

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

  const cancelJumpAnimation = useCallback(() => {
    if (jumpAnimRafRef.current !== null) {
      cancelAnimationFrame(jumpAnimRafRef.current);
      jumpAnimRafRef.current = null;
    }
  }, []);

  const cancelCameraLerp = useCallback(() => {
    if (cameraLerpRafRef.current !== null) {
      cancelAnimationFrame(cameraLerpRafRef.current);
      cameraLerpRafRef.current = null;
    }
    cameraTargetRef.current = null;
    cameraLerpLastTsRef.current = 0;
  }, []);

  const markCameraMoving = useCallback(() => {
    if (!isCameraMovingRef.current) {
      isCameraMovingRef.current = true;
      setHoverGhost(null);
    }
    if (cameraIdleTimerRef.current !== null) {
      window.clearTimeout(cameraIdleTimerRef.current);
    }
    cameraIdleTimerRef.current = window.setTimeout(() => {
      isCameraMovingRef.current = false;
      cameraIdleTimerRef.current = null;
    }, 90);
  }, []);

  const clearZoomTimers = useCallback(() => {
    if (zoomSettleTimerRef.current !== null) {
      window.clearTimeout(zoomSettleTimerRef.current);
      zoomSettleTimerRef.current = null;
    }
    if (panSettleTimerRef.current !== null) {
      window.clearTimeout(panSettleTimerRef.current);
      panSettleTimerRef.current = null;
    }
    if (zoomRenderRafRef.current !== null) {
      cancelAnimationFrame(zoomRenderRafRef.current);
      zoomRenderRafRef.current = null;
    }
    if (zoomSettlingTimerRef.current !== null) {
      window.clearTimeout(zoomSettlingTimerRef.current);
      zoomSettlingTimerRef.current = null;
    }
  }, []);

  const scheduleZoomSettled = useCallback((nextZoom: number, immediate: boolean = false) => {
    if (zoomSettledTimerRef.current !== null) {
      window.clearTimeout(zoomSettledTimerRef.current);
      zoomSettledTimerRef.current = null;
    }
    if (immediate) {
      onZoomSettledRef.current(nextZoom);
    } else {
      zoomSettledTimerRef.current = window.setTimeout(() => {
        zoomSettledTimerRef.current = null;
        onZoomSettledRef.current(nextZoom);
      }, 100);
    }
  }, []);

  const clearZoomTransforms = useCallback(() => {
    if (rulerDaysRef.current) rulerDaysRef.current.style.transform = '';
    if (rulerHoursRef.current) rulerHoursRef.current.style.transform = '';
    if (gridLinesRef.current) gridLinesRef.current.style.transform = '';
    if (gridBandsRef.current) gridBandsRef.current.style.transform = '';
    if (depsSvgRef.current) depsSvgRef.current.style.transform = '';
    for (const el of sectionRowsStageRefs.current.values()) {
      el.style.transform = '';
    }
    lastNowVisibleRef.current = null;
  }, []);

  const applyCameraPreviewVisuals = useCallback(
    (
      liveCam: { viewStartMs: number; pxPerHour: number },
      mode: 'zoom' | 'pan',
      isRenderingLabel: boolean = false
    ) => {
      const base = committedCameraRef.current;
      const vw = viewportWidthRef.current || 1280;
      const sx = mode === 'zoom' ? liveCam.pxPerHour / Math.max(0.01, base.pxPerHour) : 1;
      const tx = ((base.viewStartMs - liveCam.viewStartMs) / 3600000) * liveCam.pxPerHour;
      const tf =
        mode === 'zoom'
          ? `translate3d(${tx.toFixed(2)}px, 0, 0) scaleX(${sx.toFixed(5)})`
          : `translate3d(${tx.toFixed(2)}px, 0, 0)`;

      if (rulerDaysRef.current) rulerDaysRef.current.style.transform = tf;
      if (rulerHoursRef.current) rulerHoursRef.current.style.transform = tf;
      if (gridBandsRef.current) gridBandsRef.current.style.transform = tf;
      for (const el of sectionRowsStageRefs.current.values()) {
        el.style.transform = tf;
      }

      const liveNowLeftPx = ((nowMsRef.current - liveCam.viewStartMs) / 3600000) * liveCam.pxPerHour;
      const nowVisible = liveNowLeftPx >= -40 && liveNowLeftPx <= vw + 40;
      if (nowHairlineRef.current) {
        nowHairlineRef.current.style.transform = tx3d(liveNowLeftPx);
        if (lastNowVisibleRef.current !== nowVisible) {
          nowHairlineRef.current.style.opacity = nowVisible ? '1' : '0';
        }
      }
      if (nowRulerCapsuleRef.current) {
        nowRulerCapsuleRef.current.style.transform = `${tx3d(liveNowLeftPx)} translateX(-50%)`;
        if (lastNowVisibleRef.current !== nowVisible) {
          nowRulerCapsuleRef.current.style.opacity = nowVisible ? '1' : '0';
        }
      }
      lastNowVisibleRef.current = nowVisible;

      const scaleLabel = getZoomScaleLabel(liveCam.pxPerHour);
      const spanLabel = formatVisibleSpanLabel(vw, liveCam.pxPerHour);
      const nextTitle = isRenderingLabel
        ? 'Renderizando…'
        : mode === 'zoom'
          ? `Ajustando escala · ${scaleLabel}`
          : `Navegando · ${scaleLabel}`;
      const nextMeta = isRenderingLabel ? `${scaleLabel} · ${spanLabel}` : spanLabel;

      if (zoomHudTitleRef.current && lastHudTitleRef.current !== nextTitle) {
        lastHudTitleRef.current = nextTitle;
        zoomHudTitleRef.current.textContent = nextTitle;
      }
      if (zoomHudMetaRef.current && lastHudMetaRef.current !== nextMeta) {
        lastHudMetaRef.current = nextMeta;
        zoomHudMetaRef.current.textContent = nextMeta;
      }

      const needsRebase =
        mode === 'zoom'
          ? sx > 3.2 || sx < 0.32
          : Math.abs(tx) >= PAN_REBASE_PX;

      if (!isRenderingLabel && !pendingSettleClearRef.current && !rebakeInFlightRef.current && needsRebase) {
        rebakeInFlightRef.current = true;
        setCamera({ viewStartMs: liveCam.viewStartMs, pxPerHour: liveCam.pxPerHour });
      }
    },
    []
  );

  const enterZoomPreview = useCallback(() => {
    clearZoomTimers();
    panPreviewActiveRef.current = false;
    zoomPreviewActiveRef.current = true;
    pendingSettleClearRef.current = false;
    settleWhenLerpEndsRef.current = false;
    if (gridLinesRef.current) gridLinesRef.current.style.transform = '';
    if (depsSvgRef.current) depsSvgRef.current.style.transform = '';
    const container = containerRef.current;
    if (container) {
      container.classList.remove('is-zoom-settling', 'is-pan-moving');
      container.classList.add('is-zoom-preview');
    }
    const hud = zoomHudRef.current;
    if (hud) {
      hud.classList.remove('is-rendering', 'is-mode-pan');
      hud.classList.add('is-visible');
    }
  }, [clearZoomTimers]);

  const enterPanPreview = useCallback(() => {
    if (zoomPreviewActiveRef.current) return;
    if (panSettleTimerRef.current !== null) {
      window.clearTimeout(panSettleTimerRef.current);
      panSettleTimerRef.current = null;
    }
    if (zoomSettlingTimerRef.current !== null) {
      window.clearTimeout(zoomSettlingTimerRef.current);
      zoomSettlingTimerRef.current = null;
    }
    panPreviewActiveRef.current = true;
    pendingSettleClearRef.current = false;
    settleWhenLerpEndsRef.current = false;
    const container = containerRef.current;
    if (container) {
      container.classList.remove('is-zoom-settling');
      container.classList.add('is-pan-moving');
    }
    const hud = zoomHudRef.current;
    if (hud) {
      hud.classList.remove('is-rendering');
      hud.classList.add('is-visible', 'is-mode-pan');
    }
  }, []);

  const triggerZoomSettle = useCallback(() => {
    if (!zoomPreviewActiveRef.current) return;
    if (pinchStateRef.current !== null) return;
    if (cameraLerpRafRef.current !== null) {
      settleWhenLerpEndsRef.current = true;
      return;
    }
    settleWhenLerpEndsRef.current = false;
    if (zoomHudRef.current) {
      zoomHudRef.current.classList.add('is-rendering');
    }
    applyCameraPreviewVisuals(cameraStateRef.current, 'zoom', true);

    if (zoomRenderRafRef.current !== null) {
      cancelAnimationFrame(zoomRenderRafRef.current);
    }
    zoomRenderRafRef.current = requestAnimationFrame(() => {
      zoomRenderRafRef.current = null;
      pendingSettleClearRef.current = true;
      zoomPreviewActiveRef.current = false;
      panPreviewActiveRef.current = false;
      rebakeInFlightRef.current = false;
      const finalCam = cameraStateRef.current;
      setCamera({ viewStartMs: finalCam.viewStartMs, pxPerHour: finalCam.pxPerHour });
      scheduleZoomSettled(finalCam.pxPerHour, true);
    });
  }, [applyCameraPreviewVisuals, scheduleZoomSettled]);

  const triggerPanSettle = useCallback(() => {
    if (!panPreviewActiveRef.current) return;
    if (cameraLerpRafRef.current !== null || panRef.current?.active) {
      settleWhenLerpEndsRef.current = true;
      return;
    }
    settleWhenLerpEndsRef.current = false;
    panPreviewActiveRef.current = false;
    pendingSettleClearRef.current = true;
    rebakeInFlightRef.current = false;
    const finalCam = cameraStateRef.current;
    setCamera({ viewStartMs: finalCam.viewStartMs, pxPerHour: finalCam.pxPerHour });
  }, []);

  const scheduleZoomPreviewSettle = useCallback(
    (delayMs: number = 140) => {
      if (zoomSettleTimerRef.current !== null) {
        window.clearTimeout(zoomSettleTimerRef.current);
        zoomSettleTimerRef.current = null;
      }
      if (zoomRenderRafRef.current !== null) {
        cancelAnimationFrame(zoomRenderRafRef.current);
        zoomRenderRafRef.current = null;
      }
      zoomSettleTimerRef.current = window.setTimeout(() => {
        zoomSettleTimerRef.current = null;
        triggerZoomSettle();
      }, delayMs);
    },
    [triggerZoomSettle]
  );

  const schedulePanPreviewSettle = useCallback(
    (delayMs: number = 100) => {
      if (panSettleTimerRef.current !== null) {
        window.clearTimeout(panSettleTimerRef.current);
        panSettleTimerRef.current = null;
      }
      panSettleTimerRef.current = window.setTimeout(() => {
        panSettleTimerRef.current = null;
        triggerPanSettle();
      }, delayMs);
    },
    [triggerPanSettle]
  );

  const commitZoomPreviewImmediately = useCallback(() => {
    const wasZoom = zoomPreviewActiveRef.current;
    const wasPan = panPreviewActiveRef.current;
    clearZoomTimers();
    settleWhenLerpEndsRef.current = false;
    const hud = zoomHudRef.current;
    if (hud) {
      hud.classList.remove('is-visible', 'is-rendering');
    }
    if (!wasZoom && !wasPan && !pendingSettleClearRef.current) {
      const container = containerRef.current;
      if (container) {
        container.classList.remove('is-zoom-preview', 'is-zoom-settling', 'is-pan-moving');
      }
      clearZoomTransforms();
      return;
    }
    zoomPreviewActiveRef.current = false;
    panPreviewActiveRef.current = false;
    pendingSettleClearRef.current = true;
    rebakeInFlightRef.current = false;
    const finalCam = cameraStateRef.current;
    setCamera({ viewStartMs: finalCam.viewStartMs, pxPerHour: finalCam.pxPerHour });
    if (wasZoom) {
      scheduleZoomSettled(finalCam.pxPerHour, true);
    }
  }, [clearZoomTimers, clearZoomTransforms, scheduleZoomSettled]);

  const startCameraLerp = useCallback(() => {
    if (cameraLerpRafRef.current !== null) return;
    cameraLerpLastTsRef.current = performance.now();
    const step = (ts: number) => {
      const target = cameraTargetRef.current;
      if (!target) {
        cameraLerpRafRef.current = null;
        cameraLerpLastTsRef.current = 0;
        if (settleWhenLerpEndsRef.current) {
          settleWhenLerpEndsRef.current = false;
          if (zoomPreviewActiveRef.current) triggerZoomSettle();
          else if (panPreviewActiveRef.current) triggerPanSettle();
        }
        return;
      }
      const prevTs = cameraLerpLastTsRef.current || ts;
      cameraLerpLastTsRef.current = ts;
      const dt = Math.min(0.08, Math.max(0.004, (ts - prevTs) / 1000));
      const alpha = 1 - Math.exp(-dt * 26);

      const cur = cameraStateRef.current;
      const nextZoom =
        cur.pxPerHour === target.pxPerHour
          ? target.pxPerHour
          : cur.pxPerHour * Math.pow(target.pxPerHour / cur.pxPerHour, alpha);

      const nextViewStartMs = target.zoomAnchor
        ? target.zoomAnchor.anchorMs - (target.zoomAnchor.anchorPx / nextZoom) * 3600000
        : cur.viewStartMs + (target.viewStartMs - cur.viewStartMs) * alpha;

      const zoomDiffRatio = Math.abs(target.pxPerHour - nextZoom) / Math.max(0.1, target.pxPerHour);
      const panDiffPx = Math.abs(((target.viewStartMs - nextViewStartMs) / 3600000) * nextZoom);

      markCameraMoving();

      const previewMode: 'zoom' | 'pan' | null = zoomPreviewActiveRef.current
        ? 'zoom'
        : panPreviewActiveRef.current
        ? 'pan'
        : null;

      if (zoomDiffRatio < 0.008 && panDiffPx < 0.8) {
        const settledCam = { viewStartMs: target.viewStartMs, pxPerHour: target.pxPerHour };
        cameraStateRef.current = settledCam;
        cameraTargetRef.current = null;
        cameraLerpRafRef.current = null;
        cameraLerpLastTsRef.current = 0;
        if (previewMode) {
          applyCameraPreviewVisuals(settledCam, previewMode, false);
          if (settleWhenLerpEndsRef.current) {
            settleWhenLerpEndsRef.current = false;
            if (previewMode === 'zoom') triggerZoomSettle();
            else triggerPanSettle();
          }
        } else {
          setCamera(settledCam);
        }
        return;
      }

      const nextCam = { viewStartMs: nextViewStartMs, pxPerHour: nextZoom };
      cameraStateRef.current = nextCam;
      if (previewMode) {
        applyCameraPreviewVisuals(nextCam, previewMode, false);
      } else {
        setCamera(nextCam);
      }
      cameraLerpRafRef.current = requestAnimationFrame(step);
    };
    cameraLerpRafRef.current = requestAnimationFrame(step);
  }, [applyCameraPreviewVisuals, markCameraMoving, triggerPanSettle, triggerZoomSettle]);

  const applyZoomAnchored = useCallback(
    (nextPxPerHour: number, explicitAnchorRatio?: number, immediateNotify: boolean = false) => {
      cancelJumpAnimation();
      const clampedZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nextPxPerHour));
      const cur = cameraStateRef.current;
      const prevTargetZoom = cameraTargetRef.current?.pxPerHour ?? cur.pxPerHour;
      if (clampedZoom === prevTargetZoom && !cameraTargetRef.current) return;
      const vw = viewportWidthRef.current || 1280;

      let anchorRatio = explicitAnchorRatio ?? 0.5;
      if (explicitAnchorRatio === undefined && !focusedTaskRef.current) {
        const nowMs = parseLocalDateTime(nowAtRef.current).getTime();
        const nowX = ((nowMs - cur.viewStartMs) / 3600000) * cur.pxPerHour;
        if (nowX >= 0 && nowX <= vw) {
          anchorRatio = nowX / Math.max(1, vw);
        }
      }

      const anchorPx = vw * anchorRatio;
      const anchorMs = cur.viewStartMs + (anchorPx / cur.pxPerHour) * 3600000;
      const targetViewStartMs = anchorMs - (anchorPx / clampedZoom) * 3600000;

      cameraTargetRef.current = {
        viewStartMs: targetViewStartMs,
        pxPerHour: clampedZoom,
        zoomAnchor: { anchorMs, anchorPx },
      };
      enterZoomPreview();
      applyCameraPreviewVisuals(cur, 'zoom', false);
      markCameraMoving();
      startCameraLerp();
      if (immediateNotify) {
        settleWhenLerpEndsRef.current = true;
      } else {
        scheduleZoomPreviewSettle(140);
      }
    },
    [
      applyCameraPreviewVisuals,
      cancelJumpAnimation,
      enterZoomPreview,
      markCameraMoving,
      scheduleZoomPreviewSettle,
      startCameraLerp,
    ]
  );

  useImperativeHandle(
    cameraRef,
    () => ({
      jumpToTime: (targetMs: number, leadRatio: number = 0.34, smooth: boolean = true) => {
        cancelJumpAnimation();
        cancelCameraLerp();
        commitZoomPreviewImmediately();
        const cur = cameraStateRef.current;
        const vw = viewportWidthRef.current || 1280;
        const targetViewStartMs = targetMs - ((vw * leadRatio) / cur.pxPerHour) * 3600000;

        if (!smooth) {
          const nextCam = { viewStartMs: targetViewStartMs, pxPerHour: cur.pxPerHour };
          cameraStateRef.current = nextCam;
          setCamera(nextCam);
          return;
        }

        const startViewMs = cur.viewStartMs;
        const deltaMs = targetViewStartMs - startViewMs;
        if (Math.abs((deltaMs / 3600000) * cur.pxPerHour) < 2) {
          const nextCam = { viewStartMs: targetViewStartMs, pxPerHour: cur.pxPerHour };
          cameraStateRef.current = nextCam;
          setCamera(nextCam);
          return;
        }

        enterPanPreview();
        const startTs = performance.now();
        const duration = 260;
        const step = (nowTs: number) => {
          const t = Math.min(1, (nowTs - startTs) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          const curZoom = cameraStateRef.current.pxPerHour;
          const nextCam = { viewStartMs: startViewMs + deltaMs * eased, pxPerHour: curZoom };
          cameraStateRef.current = nextCam;
          if (t < 1) {
            applyCameraPreviewVisuals(nextCam, 'pan', false);
            jumpAnimRafRef.current = requestAnimationFrame(step);
          } else {
            jumpAnimRafRef.current = null;
            commitZoomPreviewImmediately();
          }
        };
        jumpAnimRafRef.current = requestAnimationFrame(step);
      },
      zoomTo: (nextPxPerHour: number, anchorRatio?: number) => {
        applyZoomAnchored(nextPxPerHour, anchorRatio, true);
      },
      setCamera: (viewStartMs: number, nextPxPerHour: number) => {
        cancelJumpAnimation();
        cancelCameraLerp();
        clearZoomTimers();
        zoomPreviewActiveRef.current = false;
        panPreviewActiveRef.current = false;
        pendingSettleClearRef.current = true;
        rebakeInFlightRef.current = false;
        settleWhenLerpEndsRef.current = false;
        if (zoomHudRef.current) {
          zoomHudRef.current.classList.remove('is-visible', 'is-rendering');
        }
        const clampedZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nextPxPerHour));
        const nextCam = { viewStartMs, pxPerHour: clampedZoom };
        cameraStateRef.current = nextCam;
        setCamera(nextCam);
        scheduleZoomSettled(clampedZoom, true);
      },
      getCamera: () => ({
        viewStartMs: cameraTargetRef.current?.viewStartMs ?? cameraStateRef.current.viewStartMs,
        pxPerHour: cameraTargetRef.current?.pxPerHour ?? cameraStateRef.current.pxPerHour,
        viewportWidth: viewportWidthRef.current,
      }),
    }),
    [
      applyCameraPreviewVisuals,
      applyZoomAnchored,
      cancelCameraLerp,
      cancelJumpAnimation,
      clearZoomTimers,
      commitZoomPreviewImmediately,
      enterPanPreview,
      scheduleZoomSettled,
    ]
  );

  // Track viewport width without any horizontal scroll listener
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncWidth = () => {
      const w = el.clientWidth || window.innerWidth || 1280;
      viewportWidthRef.current = w;
      setViewportWidth((prev) => (prev === w ? prev : w));
    };
    syncWidth();
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Wheel Zoom, Wheel Pan, 2-Finger Pinch Zoom, and 1-Finger Touch Pan — all batched in 1 rAF per frame
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let wheelPendingZoom: { zoom: number; anchorRatio: number } | null = null;
    let wheelPendingPanPx = 0;
    let wheelRafId: number | null = null;

    const flushWheel = () => {
      wheelRafId = null;
      if (wheelPendingZoom) {
        const z = wheelPendingZoom;
        wheelPendingZoom = null;
        wheelPendingPanPx = 0;
        applyZoomAnchored(z.zoom, z.anchorRatio, false);
        return;
      }
      if (wheelPendingPanPx !== 0) {
        const dx = wheelPendingPanPx;
        wheelPendingPanPx = 0;
        if (!zoomPreviewActiveRef.current) {
          enterPanPreview();
        }
        const base = cameraTargetRef.current ?? cameraStateRef.current;
        cameraTargetRef.current = {
          viewStartMs: base.viewStartMs + (dx / base.pxPerHour) * 3600000,
          pxPerHour: base.pxPerHour,
        };
        markCameraMoving();
        startCameraLerp();
        if (zoomPreviewActiveRef.current) {
          scheduleZoomPreviewSettle(140);
        } else {
          schedulePanPreviewSettle(100);
        }
      }
    };

    const onNativeWheel = (e: WheelEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const anchorRatio = Math.max(
          0.02,
          Math.min(0.98, (e.clientX - rect.left) / Math.max(1, rect.width))
        );
        const clampedDelta = Math.max(-120, Math.min(120, e.deltaY));
        const factor = Math.exp(-clampedDelta * 0.0024);
        const baseZoom =
          wheelPendingZoom?.zoom ??
          cameraTargetRef.current?.pxPerHour ??
          cameraStateRef.current.pxPerHour;
        const next = Math.max(
          ZOOM_MIN,
          Math.min(ZOOM_MAX, Number((baseZoom * factor).toFixed(2)))
        );
        wheelPendingZoom = { zoom: next, anchorRatio };
        if (wheelRafId === null) {
          wheelRafId = requestAnimationFrame(flushWheel);
        }
        return;
      }

      const hasHorizontal = Math.abs(e.deltaX) > 0.5;
      const hasVerticalScroll = el.scrollHeight > el.clientHeight + 4;
      if (hasHorizontal || e.shiftKey || (!hasVerticalScroll && e.deltaY !== 0)) {
        e.preventDefault();
        cancelJumpAnimation();
        const dx = hasHorizontal ? e.deltaX : e.deltaY;
        wheelPendingPanPx += dx;
        if (wheelRafId === null) {
          wheelRafId = requestAnimationFrame(flushWheel);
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
      cancelCameraLerp();
      cancelJumpAnimation();
      const clampedZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pending.zoom));
      const cur = cameraStateRef.current;
      const vw = viewportWidthRef.current || 1280;
      const anchorPx = vw * pending.anchorRatio;
      const anchorMs = cur.viewStartMs + (anchorPx / cur.pxPerHour) * 3600000;
      const nextCam = {
        viewStartMs: anchorMs - (anchorPx / clampedZoom) * 3600000,
        pxPerHour: clampedZoom,
      };
      enterZoomPreview();
      cameraStateRef.current = nextCam;
      markCameraMoving();
      applyCameraPreviewVisuals(nextCam, 'zoom', false);
    };

    let singleTouchPan: {
      startX: number;
      startY: number;
      lastX: number;
      mode: 'undecided' | 'pan-x' | 'scroll-y';
    } | null = null;
    let touchPanPendingPx = 0;
    let touchPanRafId: number | null = null;

    const flushTouchPan = () => {
      touchPanRafId = null;
      if (touchPanPendingPx === 0) return;
      const dx = touchPanPendingPx;
      touchPanPendingPx = 0;
      cancelCameraLerp();
      if (zoomPreviewActiveRef.current) {
        commitZoomPreviewImmediately();
      }
      enterPanPreview();
      const cur = cameraStateRef.current;
      const nextCam = {
        viewStartMs: cur.viewStartMs + (dx / cur.pxPerHour) * 3600000,
        pxPerHour: cur.pxPerHour,
      };
      cameraStateRef.current = nextCam;
      markCameraMoving();
      applyCameraPreviewVisuals(nextCam, 'pan', false);
      schedulePanPreviewSettle(100);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        singleTouchPan = null;
        touchTapRef.current = null;
        clearHoldTimers();
        setInteraction(null);
        const { dist } = getTouchMetrics(e.touches);
        pinchStateRef.current = {
          startDist: dist,
          startZoom: cameraStateRef.current.pxPerHour,
        };
      } else if (e.touches.length === 1) {
        singleTouchPan = {
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          lastX: e.touches[0].clientX,
          mode: 'undecided',
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const pinch = pinchStateRef.current;
      if (pinch && e.touches.length >= 2) {
        e.preventDefault();
        const { dist, midX } = getTouchMetrics(e.touches);
        const scale = dist / pinch.startDist;
        const nextZoom = Math.max(
          ZOOM_MIN,
          Math.min(ZOOM_MAX, Number((pinch.startZoom * scale).toFixed(2)))
        );
        const rect = el.getBoundingClientRect();
        const anchorRatio = Math.max(
          0.05,
          Math.min(0.95, (midX - rect.left) / Math.max(1, rect.width))
        );
        pinchPendingRef.current = { zoom: nextZoom, anchorRatio };
        if (pinchRafRef.current === null) {
          pinchRafRef.current = requestAnimationFrame(flushPinchZoom);
        }
        return;
      }

      if (singleTouchPan && e.touches.length === 1) {
        const cx = e.touches[0].clientX;
        const cy = e.touches[0].clientY;
        if (singleTouchPan.mode === 'undecided') {
          const adx = Math.abs(cx - singleTouchPan.startX);
          const ady = Math.abs(cy - singleTouchPan.startY);
          if (adx > 8 && adx > ady * 1.15) {
            singleTouchPan.mode = 'pan-x';
            touchTapRef.current = null;
            clearHoldTimers();
          } else if (ady > 8) {
            singleTouchPan.mode = 'scroll-y';
          }
        }
        if (singleTouchPan.mode === 'pan-x') {
          e.preventDefault();
          cancelJumpAnimation();
          const deltaX = singleTouchPan.lastX - cx;
          singleTouchPan.lastX = cx;
          touchPanPendingPx += deltaX;
          if (touchPanRafId === null) {
            touchPanRafId = requestAnimationFrame(flushTouchPan);
          }
        }
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        singleTouchPan = null;
      }
      if (pinchStateRef.current && e.touches.length < 2) {
        if (pinchRafRef.current !== null) {
          cancelAnimationFrame(pinchRafRef.current);
          flushPinchZoom();
        }
        pinchStateRef.current = null;
        pinchLastEndAtRef.current = Date.now();
        scheduleZoomPreviewSettle(60);
      } else if (panPreviewActiveRef.current && e.touches.length === 0) {
        schedulePanPreviewSettle(40);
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
      if (touchPanRafId !== null) cancelAnimationFrame(touchPanRafId);
    };
  }, [
    applyCameraPreviewVisuals,
    applyZoomAnchored,
    cancelCameraLerp,
    cancelJumpAnimation,
    clearHoldTimers,
    commitZoomPreviewImmediately,
    enterPanPreview,
    enterZoomPreview,
    markCameraMoving,
    schedulePanPreviewSettle,
    scheduleZoomPreviewSettle,
    startCameraLerp,
  ]);

  // Space+Drag or Middle-Click Canvas Panning
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isEditableTarget = (target: EventTarget | null) => {
      const node = target as HTMLElement | null;
      if (!node) return false;
      return (
        node.tagName === 'INPUT' ||
        node.tagName === 'TEXTAREA' ||
        node.tagName === 'SELECT' ||
        node.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isEditableTarget(e.target)) return;
      if (document.querySelector('.anchored-popover, .modal-backdrop, .command-palette')) return;
      e.preventDefault();
      spaceDownRef.current = true;
      el.classList.add('is-pan-ready');
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDownRef.current = false;
        el.classList.remove('is-pan-ready');
      }
    };

    const onBlur = () => {
      spaceDownRef.current = false;
      el.classList.remove('is-pan-ready');
    };

    const onPanPointerDown = (e: PointerEvent) => {
      const shouldPan = e.button === 1 || (e.button === 0 && spaceDownRef.current);
      if (!shouldPan) return;
      e.preventDefault();
      e.stopPropagation();
      cancelJumpAnimation();
      cancelCameraLerp();
      if (zoomPreviewActiveRef.current) {
        commitZoomPreviewImmediately();
      }
      clearHoldTimers();
      setInteraction(null);
      enterPanPreview();
      panRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        startViewStartMs: cameraStateRef.current.viewStartMs,
        startScrollTop: el.scrollTop,
      };
      el.classList.add('is-panning');
    };

    const onPanPointerMove = (e: PointerEvent) => {
      const pan = panRef.current;
      if (!pan || !pan.active) return;
      const cur = cameraStateRef.current;
      const dx = e.clientX - pan.startX;
      const nextCam = {
        viewStartMs: pan.startViewStartMs - (dx / cur.pxPerHour) * 3600000,
        pxPerHour: cur.pxPerHour,
      };
      cameraStateRef.current = nextCam;
      markCameraMoving();
      applyCameraPreviewVisuals(nextCam, 'pan', false);
      el.scrollTop = pan.startScrollTop - (e.clientY - pan.startY);
    };

    const onPanPointerEnd = () => {
      if (!panRef.current) return;
      panRef.current = null;
      el.classList.remove('is-panning');
      commitZoomPreviewImmediately();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    el.addEventListener('pointerdown', onPanPointerDown, { capture: true });
    window.addEventListener('pointermove', onPanPointerMove);
    window.addEventListener('pointerup', onPanPointerEnd);
    window.addEventListener('pointercancel', onPanPointerEnd);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      el.removeEventListener('pointerdown', onPanPointerDown, { capture: true });
      window.removeEventListener('pointermove', onPanPointerMove);
      window.removeEventListener('pointerup', onPanPointerEnd);
      window.removeEventListener('pointercancel', onPanPointerEnd);
      el.classList.remove('is-pan-ready', 'is-panning');
    };
  }, [
    applyCameraPreviewVisuals,
    cancelCameraLerp,
    cancelJumpAnimation,
    clearHoldTimers,
    commitZoomPreviewImmediately,
    enterPanPreview,
    markCameraMoving,
  ]);

  useEffect(() => {
    return () => {
      if (zoomSettledTimerRef.current !== null) window.clearTimeout(zoomSettledTimerRef.current);
      if (cameraIdleTimerRef.current !== null) window.clearTimeout(cameraIdleTimerRef.current);
      clearZoomTimers();
      cancelJumpAnimation();
      cancelCameraLerp();
    };
  }, [cancelCameraLerp, cancelJumpAnimation, clearZoomTimers]);

  useEffect(() => {
    clearZoomTimers();
    zoomPreviewActiveRef.current = false;
    panPreviewActiveRef.current = false;
    pendingSettleClearRef.current = false;
    rebakeInFlightRef.current = false;
    settleWhenLerpEndsRef.current = false;
    const container = containerRef.current;
    if (container) {
      container.classList.remove('is-zoom-preview', 'is-zoom-settling', 'is-pan-moving');
    }
    clearZoomTransforms();
    if (zoomHudRef.current) {
      zoomHudRef.current.classList.remove('is-visible', 'is-rendering');
    }
  }, [focusedTask?.id, clearZoomTimers, clearZoomTransforms]);

  const { viewStartMs, pxPerHour } = camera;
  const nowDate = useMemo(() => parseLocalDateTime(nowAt), [nowAt]);
  const nowMs = nowDate.getTime();
  nowMsRef.current = nowMs;
  const isZoomDraftRender = zoomPreviewActiveRef.current && !pendingSettleClearRef.current;
  const todayDayKey = nowAt.slice(0, 10);
  const snapAnchorIso = useMemo(
    () => `${todayDayKey}T00:00`,
    [todayDayKey]
  );
  const snapAnchorMs = useMemo(
    () => parseLocalDateTime(snapAnchorIso).getTime(),
    [snapAnchorIso]
  );

  const msToX = useCallback(
    (ms: number) => ((ms - viewStartMs) / 3600000) * pxPerHour,
    [viewStartMs, pxPerHour]
  );

  const activeOverscan = isZoomDraftRender ? 80 : PAN_OVERSCAN_PX;
  const visibleStartMs = viewStartMs - ((activeOverscan + 120) / pxPerHour) * 3600000;
  const visibleEndMs = viewStartMs + ((viewportWidth + activeOverscan + 120) / pxPerHour) * 3600000;
  const horizonEndIso = useMemo(
    () => toLocalDateTime(new Date(Math.max(visibleEndMs, nowMs) + 30 * 86400000)),
    [visibleEndMs, nowMs]
  );

  const nowLeftPx = msToX(nowMs);
  const showNowLine = nowLeftPx >= -40 && nowLeftPx <= viewportWidth + 40;

  useEffect(() => {
    if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) return;
    const startDt = new Date(viewStartMs);
    const endDt = new Date(viewStartMs + Math.max(1, viewportWidth / pxPerHour - 1) * 3600000);
    const label = formatVisibleMonthRange(startDt, endDt);
    if (label !== lastPeriodLabelRef.current) {
      lastPeriodLabelRef.current = label;
      onVisiblePeriodChange(label);
    }
  }, [viewStartMs, viewportWidth, pxPerHour, onVisiblePeriodChange]);

  const loadNodes = useMemo(() => nodes.filter((n) => getTaskProgress(n) < 100), [nodes]);
  const dayLoadCache = useMemo(
    () => new Map<string, ReturnType<typeof computeDayCognitiveLoad>>(),
    [loadNodes]
  );

  const visibleDays = useMemo(() => {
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

    const firstDayStart = startOfLocalDay(new Date(visibleStartMs));

    for (let i = 0; i < 420; i++) {
      const dayStart = new Date(firstDayStart);
      dayStart.setDate(dayStart.getDate() + i);
      const startMs = dayStart.getTime();
      if (startMs > visibleEndMs) break;

      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);
      const endMs = dayEnd.getTime();
      if (endMs < visibleStartMs) continue;

      const leftPx = ((startMs - viewStartMs) / 3600000) * pxPerHour;
      const widthPx = ((endMs - startMs) / 3600000) * pxPerHour;
      const dayNum = dayStart.getDay();
      const dateKey = `${dayStart.getFullYear()}-${dayStart.getMonth()}-${dayStart.getDate()}`;
      let cog = dayLoadCache.get(dateKey);
      if (!cog) {
        cog = computeDayCognitiveLoad(loadNodes, dayStart, true);
        dayLoadCache.set(dateKey, cog);
      }

      list.push({
        key: dateKey,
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
  }, [visibleStartMs, visibleEndMs, viewStartMs, pxPerHour, nowDate, loadNodes, dayLoadCache]);

  const tickStepMins = useMemo(() => {
    if (pxPerHour >= 110) return 30;
    if (pxPerHour >= 34) return 60;
    if (pxPerHour >= 16) return 180;
    if (pxPerHour >= 7) return 360;
    return 0;
  }, [pxPerHour]);

  const visibleHourTicks = useMemo(() => {
    if (tickStepMins === 0) return [];
    const dayFloor = startOfLocalDay(new Date(visibleStartMs));
    const stepMs = tickStepMins * 60000;
    const startStepIdx = Math.max(0, Math.floor((visibleStartMs - dayFloor.getTime()) / stepMs));
    const out: Array<{ key: number; leftPx: number; label: string; isMidnight: boolean }> = [];
    for (let idx = startStepIdx; idx < startStepIdx + 400; idx++) {
      const ms = dayFloor.getTime() + idx * stepMs;
      if (ms > visibleEndMs) break;
      const d = new Date(ms);
      const minsOfDay = d.getHours() * 60 + d.getMinutes();
      out.push({
        key: ms,
        leftPx: ((ms - viewStartMs) / 3600000) * pxPerHour,
        label: formatHour(d),
        isMidnight: minsOfDay === 0,
      });
    }
    return out;
  }, [tickStepMins, visibleStartMs, visibleEndMs, viewStartMs, pxPerHour]);

  const gridBackdropStyle = useMemo(() => {
    const dayW = 24 * pxPerHour;
    const firstMidnight = startOfLocalDay(new Date(viewStartMs));
    const offsetPx = ((firstMidnight.getTime() - viewStartMs) / 3600000) * pxPerHour;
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
      backgroundPosition: `${offsetPx + GRID_LINES_OVERFLOW_PX}px 0`,
    };
  }, [pxPerHour, tickStepMins, viewStartMs]);

  const todayColLeft = useMemo(() => {
    const todayStart = startOfLocalDay(nowDate);
    return ((todayStart.getTime() - viewStartMs) / 3600000) * pxPerHour;
  }, [nowDate, viewStartMs, pxPerHour]);
  const dayColWidth = 24 * pxPerHour;

  const visibleRoutineBands = useMemo(() => {
    if (!showRoutineZones || pxPerHour < 18 || routineZones.length === 0) return [];
    const bands: Array<{ key: string; leftPx: number; widthPx: number; color: string; label: string }> = [];
    for (const day of visibleDays) {
      const dayMidnightMs = startOfLocalDay(day.date).getTime();
      for (const rz of routineZones) {
        const leftMs = dayMidnightMs + rz.startHour * 3600000;
        const rightMs = dayMidnightMs + rz.endHour * 3600000;
        const leftPx = ((leftMs - viewStartMs) / 3600000) * pxPerHour;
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
  }, [pxPerHour, routineZones, showRoutineZones, visibleDays, viewStartMs]);

  const clientXToMinutesFromAnchor = useCallback((clientX: number): number => {
    const el = containerRef.current;
    const rect = el?.getBoundingClientRect();
    const relX = rect ? clientX - rect.left : clientX;
    const cam = cameraStateRef.current;
    const msAtPointer = cam.viewStartMs + (relX / cam.pxPerHour) * 3600000;
    const rawMins = (msAtPointer - snapAnchorMs) / 60000;
    const ft = focusedTaskRef.current;
    if (ft) {
      const minM = diffMinutes(snapAnchorIso, ft.startAt);
      const maxM = diffMinutes(snapAnchorIso, ft.endAt);
      return Math.max(minM, Math.min(maxM, rawMins));
    }
    return rawMins;
  }, [snapAnchorMs, snapAnchorIso]);

  const defaultCreateDurationMins = useMemo(() => {
    const base =
      pxPerHour >= 110
        ? 60
        : pxPerHour >= 30
        ? 180
        : pxPerHour >= 10
        ? 720
        : 4320;
    if (focusedTask) {
      const span = Math.max(60, diffMinutes(focusedTask.startAt, focusedTask.endAt));
      return Math.min(base, Math.max(60, Math.round(span / 3)));
    }
    return base;
  }, [pxPerHour, focusedTask]);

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

  const isInteracting = Boolean(interaction);
  const latestInteractionCtxRef = useRef({
    snapAnchorIso,
    focusedTask,
    defaultCreateDurationMins,
    defaultSubDurationMins,
    clearHoldTimers,
    clientXToMinutesFromAnchor,
    onCreateNodeRange,
    onOpenNode,
    onToggleSelect,
    onUpdateNodeRange,
  });
  latestInteractionCtxRef.current = {
    snapAnchorIso,
    focusedTask,
    defaultCreateDurationMins,
    defaultSubDurationMins,
    clearHoldTimers,
    clientXToMinutesFromAnchor,
    onCreateNodeRange,
    onOpenNode,
    onToggleSelect,
    onUpdateNodeRange,
  };

  useEffect(() => {
    if (!isInteracting) return;

    let autoScrollRaf: number | null = null;
    let lastFreePrecision = false;

    const applyAtClientX = (clientX: number, freePrecision: boolean) => {
      const cur = interactionRef.current;
      if (!cur) return;
      const ctx = latestInteractionCtxRef.current;
      const cam = cameraStateRef.current;
      const panDeltaPx = ((cam.viewStartMs - cur.startViewStartMs) / 3600000) * cam.pxPerHour;
      const dx = clientX - cur.startClientX + panDeltaPx;
      const hasMoved = cur.moved || Math.abs(clientX - cur.startClientX) > 5 || Math.abs(panDeltaPx) > 5;
      if (hasMoved) ctx.clearHoldTimers();

      const applySnap = (m: number) =>
        freePrecision ? Math.round(m) : snapMinutes(m, cam.pxPerHour);

      if (cur.kind === 'create-node') {
        const mins = applySnap(ctx.clientXToMinutesFromAnchor(clientX));
        const next: InteractionState = {
          ...cur,
          currentMinutes: mins,
          lastClientX: clientX,
          moved: hasMoved,
        };
        interactionRef.current = next;
        setInteraction(next);
        return;
      }

      const rawDeltaMins = (dx / cam.pxPerHour) * 60;
      const snappedDelta = applySnap(rawDeltaMins);

      if (cur.kind === 'move-node') {
        let nextStart = addMinutes(cur.origStartAt, snappedDelta);
        let nextEnd = addMinutes(cur.origEndAt, snappedDelta);
        if (ctx.focusedTask) {
          const spanMins = diffMinutes(cur.origStartAt, cur.origEndAt);
          if (nextStart < ctx.focusedTask.startAt) {
            nextStart = ctx.focusedTask.startAt;
            nextEnd = addMinutes(nextStart, spanMins);
          }
          if (nextEnd > ctx.focusedTask.endAt) {
            nextEnd = ctx.focusedTask.endAt;
            nextStart = addMinutes(nextEnd, -spanMins);
            if (nextStart < ctx.focusedTask.startAt) nextStart = ctx.focusedTask.startAt;
          }
        }
        const next: InteractionState = {
          ...cur,
          currentStartAt: nextStart,
          currentEndAt: nextEnd,
          lastClientX: clientX,
          moved: hasMoved,
        };
        interactionRef.current = next;
        setInteraction(next);
      } else if (cur.kind === 'resize-start') {
        const maxStart = addMinutes(cur.origEndAt, -30);
        let candidate = addMinutes(cur.origStartAt, snappedDelta);
        if (ctx.focusedTask && candidate < ctx.focusedTask.startAt) {
          candidate = ctx.focusedTask.startAt;
        }
        const clamped = candidate > maxStart ? maxStart : candidate;
        const next: InteractionState = {
          ...cur,
          currentStartAt: clamped,
          lastClientX: clientX,
          moved: hasMoved,
        };
        interactionRef.current = next;
        setInteraction(next);
      } else if (cur.kind === 'resize-end') {
        const minEnd = addMinutes(cur.origStartAt, 30);
        let candidate = addMinutes(cur.origEndAt, snappedDelta);
        if (ctx.focusedTask && candidate > ctx.focusedTask.endAt) {
          candidate = ctx.focusedTask.endAt;
        }
        const clamped = candidate < minEnd ? minEnd : candidate;
        const next: InteractionState = {
          ...cur,
          currentEndAt: clamped,
          lastClientX: clientX,
          moved: hasMoved,
        };
        interactionRef.current = next;
        setInteraction(next);
      }
    };

    const stopAutoScroll = () => {
      if (autoScrollRaf !== null) {
        cancelAnimationFrame(autoScrollRaf);
        autoScrollRaf = null;
      }
    };

    const tickAutoScroll = () => {
      autoScrollRaf = null;
      const cur = interactionRef.current;
      const el = containerRef.current;
      if (!cur || !el) return;
      const rect = el.getBoundingClientRect();
      const edgeZone = 56;
      let scrollDeltaPx = 0;
      if (cur.lastClientX < rect.left + edgeZone) {
        const ratio = Math.min(1, (rect.left + edgeZone - cur.lastClientX) / edgeZone);
        scrollDeltaPx = -Math.max(3, Math.round(ratio * 14));
      } else if (cur.lastClientX > rect.right - edgeZone) {
        const ratio = Math.min(1, (cur.lastClientX - (rect.right - edgeZone)) / edgeZone);
        scrollDeltaPx = Math.max(3, Math.round(ratio * 14));
      }
      if (scrollDeltaPx !== 0) {
        const cam = cameraStateRef.current;
        const nextCam = {
          viewStartMs: cam.viewStartMs + (scrollDeltaPx / cam.pxPerHour) * 3600000,
          pxPerHour: cam.pxPerHour,
        };
        cameraStateRef.current = nextCam;
        setCamera(nextCam);
        applyAtClientX(cur.lastClientX, lastFreePrecision);
        autoScrollRaf = requestAnimationFrame(tickAutoScroll);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      lastFreePrecision = e.altKey;
      applyAtClientX(e.clientX, e.altKey);
      const el = containerRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const nearEdge = e.clientX < rect.left + 56 || e.clientX > rect.right - 56;
        if (nearEdge && autoScrollRaf === null) {
          autoScrollRaf = requestAnimationFrame(tickAutoScroll);
        } else if (!nearEdge) {
          stopAutoScroll();
        }
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      stopAutoScroll();
      const cur = interactionRef.current;
      const ctx = latestInteractionCtxRef.current;
      ctx.clearHoldTimers();
      interactionRef.current = null;
      setInteraction(null);
      if (!cur) return;

      if (holdFiredRef.current) {
        holdFiredRef.current = false;
        return;
      }

      if (cur.kind === 'create-node') {
        const fallbackDur = cur.parentId ? ctx.defaultSubDurationMins : ctx.defaultCreateDurationMins;
        let minM = cur.moved
          ? Math.min(cur.anchorMinutes, cur.currentMinutes)
          : cur.anchorMinutes;
        let maxM = cur.moved
          ? Math.max(cur.anchorMinutes, cur.currentMinutes)
          : cur.anchorMinutes + fallbackDur;

        if (maxM - minM < 30) maxM = minM + 60;
        if (ctx.focusedTask) {
          const minBound = diffMinutes(ctx.snapAnchorIso, ctx.focusedTask.startAt);
          const maxBound = diffMinutes(ctx.snapAnchorIso, ctx.focusedTask.endAt);
          minM = Math.max(minBound, Math.min(maxBound - 30, minM));
          maxM = Math.max(minM + 30, Math.min(maxBound, maxM));
        }

        const domRect = cur.laneEl?.getBoundingClientRect();
        const rect: AnchorRect = domRect
          ? {
              left: domRect.left,
              right: domRect.right,
              top: domRect.top,
              bottom: domRect.bottom,
              clickX: e.clientX,
            }
          : {
              left: Math.min(cur.startClientX, e.clientX),
              right: Math.max(cur.startClientX, e.clientX) + 120,
              top: cur.startClientY - 26,
              bottom: cur.startClientY + 28,
              clickX: e.clientX,
            };

        ctx.onCreateNodeRange(
          cur.parentId,
          addMinutes(ctx.snapAnchorIso, minM),
          addMinutes(ctx.snapAnchorIso, maxM),
          rect
        );
      } else {
        if (!cur.moved) {
          if (e.shiftKey) {
            ctx.onToggleSelect(cur.nodeId, true);
          } else {
            const domRect = cur.targetEl.getBoundingClientRect();
            ctx.onOpenNode(cur.nodeId, {
              left: domRect.left,
              right: domRect.right,
              top: domRect.top,
              bottom: domRect.bottom,
              clickX: e.clientX,
            });
          }
        } else if (
          cur.currentStartAt !== cur.origStartAt ||
          cur.currentEndAt !== cur.origEndAt
        ) {
          ctx.onUpdateNodeRange(cur.nodeId, cur.currentStartAt, cur.currentEndAt);
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopAutoScroll();
        latestInteractionCtxRef.current.clearHoldTimers();
        interactionRef.current = null;
        setInteraction(null);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      stopAutoScroll();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isInteracting]);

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
    const startIso = addMinutes(snapAnchorIso, minM);
    const leftPx = msToX(parseLocalDateTime(startIso).getTime());
    return {
      parentId: interaction.parentId,
      leftPx,
      widthPx: (spanM / 60) * pxPerHour,
      label: formatShortDateTime(startIso),
    };
  }, [interaction, pxPerHour, snapAnchorIso, msToX, defaultCreateDurationMins, defaultSubDurationMins]);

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

  // Pre-compute heavy per-node render fields once per data/time change (zero work on zoom/pan frames)
  const precomputedMap = useMemo(() => {
    const map = new Map<string, PrecomputedNodeRenderData>();
    const farHorizonIso = addHours(snapAnchorIso, 24 * 365);

    for (const node of filteredNodes) {
      const isIndefinite = node.kind === 'continuous' && Boolean(node.indefinite);
      const effectiveEndAt = isIndefinite
        ? farHorizonIso > node.startAt
          ? farHorizonIso
          : addHours(node.startAt, 24)
        : node.endAt;
      const startMs = parseLocalDateTime(node.startAt).getTime();
      const endMs = parseLocalDateTime(effectiveEndAt).getTime();
      const progressDetail = getTaskProgressDetail(node, nowAt);
      const progress = progressDetail.progress;
      const priorityTier = getTaskPriorityTier(node, nowAt);
      const overdue = isTaskOverdue(node, nowAt);
      const nowRatio = getTaskNowRatio(node, nowAt, effectiveEndAt);
      const continuousEval =
        node.kind === 'continuous'
          ? buildContinuousUrgencyGradient(node, nowAt, nowRatio)
          : null;
      const gradientBg = continuousEval
        ? continuousEval.background
        : buildUrgencyGradient(node.color, node.urgencyModel, progress / 100, nowRatio);
      const cycleUrgency = continuousEval?.cycleUrgency ?? null;
      const patternCss = getPatternBackgroundCss(node.pattern);
      const numericPaceInfo = node.mode === 'numeric' ? getAdaptiveNumericPace(node, nowAt) : null;
      const numericSmart =
        node.mode === 'numeric'
          ? getSmartNumericSteps(node.targetValue ?? 100, numericPaceInfo?.perDay ?? 1)
          : null;
      const numericPaceText =
        node.mode === 'numeric'
          ? `${formatNumericValue(node.currentValue ?? 0, node.unit)} / ${formatNumericValue(
              node.targetValue ?? 0,
              node.unit
            )}`
          : null;

      const continuousSegmentsMs: Array<{ key: string; startMs: number; endMs: number }> = [];
      if (node.kind === 'continuous') {
        const segments = getContinuousTimelineProgressSegments(
          node,
          nowAt,
          node.startAt,
          effectiveEndAt,
          numericPaceInfo?.perDay
        );
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i];
          continuousSegmentsMs.push({
            key: `${seg.kind}-${i}`,
            startMs: parseLocalDateTime(seg.startIso).getTime(),
            endMs: parseLocalDateTime(seg.endIso).getTime(),
          });
        }
      }

      const pauseBandsMs: PrecomputedNodeRenderData['pauseBandsMs'] = [];
      if (node.kind === 'continuous' && node.pauseRanges && node.pauseRanges.length > 0) {
        for (const p of node.pauseRanges) {
          const ps = parseLocalDateTime(`${p.startDate.slice(0, 10)}T00:00`).getTime();
          const pe = parseLocalDateTime(`${p.resumeDate.slice(0, 10)}T00:00`).getTime();
          if (pe > ps) {
            pauseBandsMs.push({
              id: p.id,
              startMs: ps,
              endMs: pe,
              startDate: p.startDate.slice(0, 10),
              resumeDate: p.resumeDate.slice(0, 10),
              reason: p.reason,
            });
          }
        }
      }

      map.set(node.id, {
        startMs,
        endMs,
        isIndefinite,
        progress,
        progressDetail,
        priorityTier,
        overdue,
        nowRatio,
        gradientBg,
        cycleUrgency,
        patternCss,
        numericPaceInfo,
        numericSmart,
        numericPaceText,
        continuousSegmentsMs,
        pauseBandsMs,
        countdownLabel: formatCountdownHuman(nowAt, node.startAt),
        shortScheduleLabel: formatEventShortSchedule(node.startAt, nowAt),
        completedSet: new Set((node.completedDates ?? []).map((d) => d.slice(0, 10))),
        restSet: new Set((node.restDates ?? []).map((d) => d.slice(0, 10))),
        isFutureCandidate:
          !focusedTask &&
          node.kind === 'deadline' &&
          !node.isMilestone &&
          progress < 100 &&
          !overdue &&
          startMs > nowMs &&
          startMs - nowMs <= LEAD_IN_MAX_MINUTES * 60000,
      });
    }
    return map;
  }, [filteredNodes, nowAt, nowMs, focusedTask, snapAnchorIso]);

  const sortList = useCallback(
    (list: TaskNode[]) => sortTasksList(list, sortBy, nowAt),
    [sortBy, nowAt]
  );

  // Build grouped sections
  const sections = useMemo(() => {
    const sorted = sortList(filteredNodes);
    if (focusedTask) {
      return [{ id: 'all', title: '', badge: '', items: sorted }];
    }
    if (groupBy === 'none') {
      const activeItems = sorted.filter((n) => getTaskPriorityTier(n, nowAt) !== 'done' || n.kind === 'continuous');
      const doneItems = sorted
        .filter((n) => n.kind !== 'continuous' && getTaskPriorityTier(n, nowAt) === 'done')
        .sort((a, b) => b.endAt.localeCompare(a.endAt));
      const out: Array<{ id: string; title: string; badge: string; items: TaskNode[] }> = [];
      if (activeItems.length > 0 || doneItems.length === 0) {
        out.push({ id: 'all', title: '', badge: '', items: activeItems });
      }
      if (doneItems.length > 0) {
        out.push({
          id: 'completed',
          title: 'Concluídas & Passadas',
          badge: `${doneItems.length}`,
          items: doneItems,
        });
      }
      return out;
    }
    if (groupBy === 'kind') {
      const cont = sorted.filter((n) => n.kind === 'continuous');
      const deadAll = sorted.filter((n) => n.kind !== 'continuous');
      const deadActive = deadAll.filter((n) => getTaskPriorityTier(n, nowAt) !== 'done');
      const deadDone = deadAll
        .filter((n) => getTaskPriorityTier(n, nowAt) === 'done')
        .sort((a, b) => b.endAt.localeCompare(a.endAt));
      const out: Array<{ id: string; title: string; badge: string; items: TaskNode[] }> = [];
      if (cont.length > 0) {
        out.push({
          id: 'continuous',
          title: 'Contínuas · Ritmo & Hábitos',
          badge: `${cont.length}`,
          items: cont,
        });
      }
      if (deadActive.length > 0) {
        out.push({
          id: 'deadline',
          title: 'Prazo Único · Ativas',
          badge: `${deadActive.length}`,
          items: deadActive,
        });
      }
      if (deadDone.length > 0) {
        out.push({
          id: 'completed',
          title: 'Concluídas & Passadas',
          badge: `${deadDone.length}`,
          items: deadDone,
        });
      }
      return out;
    }
    if (groupBy === 'horizon') {
      const critical: TaskNode[] = [];
      const active: TaskNode[] = [];
      const distant: TaskNode[] = [];
      const done: TaskNode[] = [];
      for (const n of sorted) {
        const tier = getTaskPriorityTier(n, nowAt);
        if (tier === 'pinned' || tier === 'critical') critical.push(n);
        else if (tier === 'active' || tier === 'bonus_only') active.push(n);
        else if (tier === 'distant') distant.push(n);
        else if (n.kind === 'continuous') distant.push(n);
        else done.push(n);
      }
      done.sort((a, b) => b.endAt.localeCompare(a.endAt));
      const out: Array<{ id: string; title: string; badge: string; items: TaskNode[] }> = [];
      if (critical.length > 0) {
        out.push({ id: 'hz-critical', title: 'Agora & Críticas', badge: `${critical.length}`, items: critical });
      }
      if (active.length > 0) {
        out.push({ id: 'hz-active', title: 'Em Andamento & Próximas', badge: `${active.length}`, items: active });
      }
      if (distant.length > 0) {
        out.push({ id: 'hz-distant', title: 'Horizonte Distante', badge: `${distant.length}`, items: distant });
      }
      if (done.length > 0) {
        out.push({ id: 'completed', title: 'Concluídas & Passadas', badge: `${done.length}`, items: done });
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
    return [
      { id: 'en-high', title: 'Energia Profunda', badge: '', items: sorted.filter((n) => n.energy === 'high') },
      { id: 'en-med', title: 'Fluxo Constante', badge: '', items: sorted.filter((n) => !n.energy || n.energy === 'medium') },
      { id: 'en-low', title: 'Energia Leve', badge: '', items: sorted.filter((n) => n.energy === 'low') },
    ].filter((g) => g.items.length > 0);
  }, [filteredNodes, focusedTask, groupBy, sortList, nowAt]);

  const overdueDeadlineCount = useMemo(
    () => nodes.filter((n) => isTaskOverdue(n, nowAt)).length,
    [nodes, nowAt]
  );

  const conflictedIds = useMemo(
    () => detectHourConflicts(filteredNodes),
    [filteredNodes]
  );

  // Zoom-independent stable row packing (tasks never jump vertically between rows during zoom)
  const packHorizonIso = useMemo(
    () => addHours(snapAnchorIso, 24 * 120),
    [snapAnchorIso]
  );
  const packNowLeftPx = useMemo(
    () => (diffMinutes(snapAnchorIso, nowAt) / 60) * PACK_REF_PX_PER_HOUR,
    [snapAnchorIso, nowAt]
  );

  const packedSections = useMemo(
    () =>
      sections.map((sec) => ({
        ...sec,
        rows: packTopLevelRows(
          sec.items,
          snapAnchorIso,
          PACK_REF_PX_PER_HOUR,
          packHorizonIso,
          focusedTask ? undefined : nowAt,
          focusedTask ? undefined : packNowLeftPx
        ),
      })),
    [sections, snapAnchorIso, packHorizonIso, focusedTask, nowAt, packNowLeftPx]
  );

  const hasAnyDependencies = useMemo(
    () =>
      !focusedTask &&
      groupBy === 'none' &&
      nodes.some((n) => (n.dependsOn?.length ?? 0) > 0),
    [focusedTask, groupBy, nodes]
  );

  const barLayoutMap = useMemo(() => {
    if (!hasAnyDependencies) return new Map<string, { startAt: string; endAt: string; rowIdx: number }>();
    const map = new Map<string, { startAt: string; endAt: string; rowIdx: number }>();
    let rowIdx = 0;
    for (const sec of packedSections) {
      if (collapsedGroups[sec.id]) continue;
      for (const row of sec.rows) {
        for (const entry of row) {
          map.set(entry.node.id, {
            startAt: entry.node.startAt,
            endAt: getEffectiveEndAt(entry.node, horizonEndIso),
            rowIdx,
          });
        }
        rowIdx++;
      }
    }
    return map;
  }, [hasAnyDependencies, packedSections, collapsedGroups, horizonEndIso]);

  const barHeight = compactMode ? 40 : 54;
  const rowStep = compactMode ? 50 : 66;

  // Recursive infinite details sub-lane renderer (viewport-relative)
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
    const parentCycleDate = isContinuousParent
      ? resolveEffectiveCycleDate(parentNode, nowAt).targetDate
      : nowAt;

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

      const rawSlotLeft = msToX(parseLocalDateTime(slotStartIso).getTime()) - parentAbsLeftPx;
      const minInset = parentAbsLeftPx < 0 ? Math.round(-parentAbsLeftPx + 12) : 0;
      continuousCycleLeftPx = Math.max(minInset, rawSlotLeft);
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
        viewStartMs,
        pxPerHour,
        parentAbsLeftPx,
        interaction,
        parentDeltaMins
      );
    }

    const hoverLeftInLane =
      hoverGhost?.kind === 'details' && hoverGhost.parentId === parentNode.id
        ? msToX(parseLocalDateTime(addMinutes(snapAnchorIso, hoverGhost.startMinutes)).getTime()) -
          parentAbsLeftPx
        : 0;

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
          const mins = snapMinutes(clientXToMinutesFromAnchor(e.clientX), pxPerHour);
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
          const mins = snapMinutes(clientXToMinutesFromAnchor(e.clientX), pxPerHour);
          setHoverGhost(null);
          setInteraction({
            kind: 'create-node',
            parentId: parentNode.id,
            anchorMinutes: mins,
            currentMinutes: mins + defaultSubDurationMins,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startViewStartMs: cameraStateRef.current.viewStartMs,
            lastClientX: e.clientX,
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
                  left: `${Math.max(4, hoverLeftInLane)}px`,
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
                      left: `${Math.max(4, hoverLeftInLane)}px`,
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
                  ? isContinuousChildDoneOnDate(child, parentCycleDate)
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
                      child.optional ? 'is-optional' : ''
                    } ${child.isMilestone ? 'is-milestone' : ''} ${
                      isMicroChild ? 'is-micro-tick' : ''
                    } ${isManipulating ? 'is-manipulating' : ''} ${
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
                    onDoubleClick={
                      isContinuousParent
                        ? undefined
                        : (e) => {
                            const target = e.target as HTMLElement;
                            if (
                              target.closest('.detail-check-btn') ||
                              target.closest('.detail-expand-btn') ||
                              target.closest('.bar-edge-handle')
                            ) {
                              return;
                            }
                            e.stopPropagation();
                            onFocusTask(child.id);
                          }
                    }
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
                      if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) {
                        commitZoomPreviewImmediately();
                      }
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
                      if (kind === 'move-node' && e.pointerType === 'touch') {
                        startHoldTimers(child.id);
                      }
                      setInteraction({
                        kind,
                        nodeId: child.id,
                        parentId: parentNode.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        startViewStartMs: cameraStateRef.current.viewStartMs,
                        lastClientX: e.clientX,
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

                    {child.optional && !isMicroChild && (
                      <span className="detail-optional-tag" title="Subtarefa opcional">
                        OPC
                      </span>
                    )}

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
                const nestedRelLeft = Math.max(0, item.left);
                const nestedAbsLeft = parentAbsLeftPx + nestedRelLeft;
                const nestedWidth = Math.max(
                  32,
                  Math.min(viewportWidth + 12 - nestedAbsLeft, item.width - Math.max(0, -item.left))
                );
                const childDelta = item.isManipulating
                  ? diffMinutes(item.node.startAt, item.startAt)
                  : parentDeltaMins;
                return (
                  <div key={`${item.node.id}-details`} className="nested-details-wrap">
                    {renderDetailsLane(
                      item.node,
                      nestedRelLeft,
                      nestedWidth,
                      nestedAbsLeft,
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
    const deltaLabel =
      interaction.kind === 'move-node'
        ? formatSignedDeltaHuman(diffMinutes(interaction.origStartAt, interaction.currentStartAt))
        : null;
    return {
      startAt: interaction.currentStartAt,
      endAt: interaction.currentEndAt,
      duration: formatDurationHuman(interaction.currentStartAt, interaction.currentEndAt),
      deltaLabel,
    };
  }, [interaction]);

  const activeDragGuides = useMemo(() => {
    if (!interaction || interaction.kind === 'create-node' || !interaction.moved) return null;
    return {
      startLeftPx: msToX(parseLocalDateTime(interaction.currentStartAt).getTime()),
      endLeftPx: msToX(parseLocalDateTime(interaction.currentEndAt).getTime()),
    };
  }, [interaction, msToX]);

  // Mini-scrubber geometry (±45d around now, expanding if camera is outside)
  const scrubberInfo = useMemo(() => {
    const viewSpanMs = (viewportWidth / pxPerHour) * 3600000;
    const minWindowStart = nowMs - 45 * 86400000;
    const maxWindowEnd = nowMs + 75 * 86400000;
    const rangeStartMs = Math.min(minWindowStart, viewStartMs - 7 * 86400000);
    const rangeEndMs = Math.max(maxWindowEnd, viewStartMs + viewSpanMs + 7 * 86400000);
    const totalRangeMs = Math.max(1, rangeEndMs - rangeStartMs);

    const thumbLeftPct = Math.max(0, Math.min(96, ((viewStartMs - rangeStartMs) / totalRangeMs) * 100));
    const thumbWidthPct = Math.max(4, Math.min(100 - thumbLeftPct, (viewSpanMs / totalRangeMs) * 100));
    const nowPct = Math.max(0, Math.min(100, ((nowMs - rangeStartMs) / totalRangeMs) * 100));
    return { rangeStartMs, totalRangeMs, thumbLeftPct, thumbWidthPct, nowPct };
  }, [nowMs, viewStartMs, viewportWidth, pxPerHour]);

  useLayoutEffect(() => {
    committedCameraRef.current = camera;

    if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) {
      rebakeInFlightRef.current = false;
      applyCameraPreviewVisuals(
        cameraStateRef.current,
        zoomPreviewActiveRef.current ? 'zoom' : 'pan',
        false
      );
      return;
    }

    if (pendingSettleClearRef.current) {
      pendingSettleClearRef.current = false;
      clearZoomTransforms();
      const container = containerRef.current;
      if (container) {
        container.classList.remove('is-zoom-preview', 'is-pan-moving');
        container.classList.add('is-zoom-settling');
      }

      if (nowHairlineRef.current) {
        nowHairlineRef.current.style.transform = tx3d(nowLeftPx);
        nowHairlineRef.current.style.opacity = showNowLine ? '1' : '0';
      }
      if (nowRulerCapsuleRef.current) {
        nowRulerCapsuleRef.current.style.transform = `${tx3d(nowLeftPx)} translateX(-50%)`;
        nowRulerCapsuleRef.current.style.opacity = showNowLine ? '1' : '0';
      }

      if (zoomHudRef.current) {
        zoomHudRef.current.classList.remove('is-visible', 'is-rendering');
      }

      if (zoomSettlingTimerRef.current !== null) {
        window.clearTimeout(zoomSettlingTimerRef.current);
      }
      zoomSettlingTimerRef.current = window.setTimeout(() => {
        zoomSettlingTimerRef.current = null;
        containerRef.current?.classList.remove('is-zoom-settling');
      }, 210);
    }
  }, [
    camera,
    nowLeftPx,
    showNowLine,
    applyCameraPreviewVisuals,
    clearZoomTransforms,
  ]);

  const visMin = -activeOverscan;
  const visMax = viewportWidth + activeOverscan;

  return (
    <div className="timeline-shell">
      <div
        ref={containerRef}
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
          const mins = snapMinutes(clientXToMinutesFromAnchor(e.clientX), pxPerHour);
          onDropInboxAt(inboxId, addMinutes(snapAnchorIso, mins));
        }}
      >
        <div
          key={focusedTask?.id ?? 'root'}
          className={`timeline-surface ${focusedTask ? 'focus-enter' : ''}`}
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

            <div ref={rulerDaysRef} className="ruler-days-tier">
              {visibleDays.map((day) => {
                const compact = day.widthPx < 92;
                const ultraCompact = day.widthPx < 54;
                const denseMonth = day.widthPx < 30;
                const dayNum = day.date.getDate();
                const showMonthOnFirst = dayNum === 1;
                const showDenseLabel = !denseMonth || showMonthOnFirst || dayNum % 2 === 1;
                const stickyDayPadLeft =
                  day.leftPx < 0 && day.leftPx + day.widthPx > 46
                    ? Math.min(
                        Math.max(9, Math.floor(day.widthPx - 48)),
                        Math.max(9, Math.round(-day.leftPx + 10))
                      )
                    : undefined;
                return (
                  <div
                    key={day.key}
                    className={`ruler-day-cell ${day.isToday ? 'is-today' : ''} ${
                      day.isWeekend ? 'is-weekend' : ''
                    } ${showMonthOnFirst ? 'is-month-start' : ''}`}
                    style={{
                      transform: tx3d(day.leftPx),
                      width: `${day.widthPx.toFixed(2)}px`,
                      paddingLeft: stickyDayPadLeft !== undefined ? `${stickyDayPadLeft}px` : undefined,
                    }}
                    title={formatFullDatePt(day.date)}
                  >
                    {ultraCompact ? (
                      <span className="ruler-day-compact tabular-nums">
                        {showMonthOnFirst ? (
                          <span className="ruler-month-tag">{formatMonthShort(day.date)}</span>
                        ) : showDenseLabel ? (
                          <span>{formatDayNumber(day.date)}</span>
                        ) : null}
                      </span>
                    ) : compact ? (
                      <span className="ruler-day-compact tabular-nums">
                        <span style={{ opacity: 0.55 }}>{formatWeekdayTiny(day.date)}</span>{' '}
                        <span>{formatDayNumber(day.date)}</span>
                      </span>
                    ) : (
                      <span className="ruler-day-full tabular-nums">{formatDayHeader(day.date)}</span>
                    )}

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
              <div ref={rulerHoursRef} className="ruler-hours-tier">
                {visibleHourTicks.map((tick) => (
                  <div
                    key={tick.key}
                    className={`ruler-hour-tick tabular-nums ${tick.isMidnight ? 'midnight' : ''}`}
                    style={{ transform: tx3d(tick.leftPx) }}
                  >
                    <span>{tick.label}</span>
                  </div>
                ))}
              </div>
            )}

            {showNowLine && (
              <div
                ref={nowRulerCapsuleRef}
                className={`now-ruler-capsule tabular-nums ${tickStepMins > 0 ? 'has-hours-tier' : ''}`}
                style={{ transform: `${tx3d(nowLeftPx)} translateX(-50%)` }}
              >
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
              if (interaction || isCameraMovingRef.current) return;
              const target = e.target as HTMLElement;
              if (
                target.closest('.pure-task-bar') ||
                target.closest('.future-leadin-runway') ||
                target.closest('.milestone-diamond-wrap') ||
                target.closest('.details-sub-lane') ||
                target.closest('.section-zone-header')
              ) {
                if (hoverGhost?.kind === 'canvas') setHoverGhost(null);
                return;
              }
              const bodyRect = lanesBodyRef.current?.getBoundingClientRect();
              if (!bodyRect) return;
              const mins = snapMinutes(clientXToMinutesFromAnchor(e.clientX), pxPerHour);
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
              if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) {
                commitZoomPreviewImmediately();
              }
              const target = e.target as HTMLElement;
              if (
                target.closest('.pure-task-bar') ||
                target.closest('.future-leadin-runway') ||
                target.closest('.milestone-diamond-wrap') ||
                target.closest('.details-sub-lane') ||
                target.closest('.section-zone-header') ||
                target.closest('.now-overdue-pill')
              ) {
                return;
              }
              onClearSelection();
              const mins = snapMinutes(clientXToMinutesFromAnchor(e.clientX), pxPerHour);
              setHoverGhost(null);
              setInteraction({
                kind: 'create-node',
                parentId: focusedTask ? focusedTask.id : null,
                anchorMinutes: mins,
                currentMinutes: mins + defaultCreateDurationMins,
                startClientX: e.clientX,
                startClientY: e.clientY,
                startViewStartMs: cameraStateRef.current.viewStartMs,
                lastClientX: e.clientX,
                moved: false,
              });
            }}
          >
            {/* Viewport-locked CSS Grid + Today Highlight + Routine Zones */}
            <div className="grid-backdrop" aria-hidden="true">
              <div ref={gridLinesRef} className="grid-lines-stage" style={gridBackdropStyle} />
              <div ref={gridBandsRef} className="grid-bands-stage">
                {visibleRoutineBands.map((b) => (
                  <div
                    key={b.key}
                    className="grid-routine-band"
                    style={{
                      transform: tx3d(b.leftPx),
                      width: `${b.widthPx.toFixed(2)}px`,
                      background: b.color,
                    }}
                  >
                    {b.widthPx >= 64 && (
                      <span className="grid-routine-band-label">{b.label}</span>
                    )}
                  </div>
                ))}
                {todayColLeft + dayColWidth >= visMin && todayColLeft <= visMax && (
                  <div
                    className="grid-today-wash"
                    style={{
                      transform: tx3d(todayColLeft),
                      width: `${dayColWidth.toFixed(2)}px`,
                    }}
                  />
                )}
              </div>
            </div>

            {/* Active Drag Alignment Guide Lines */}
            {activeDragGuides && (
              <>
                <div
                  className="drag-guide-line"
                  style={{ transform: tx3d(activeDragGuides.startLeftPx) }}
                  aria-hidden="true"
                />
                <div
                  className="drag-guide-line"
                  style={{ transform: tx3d(activeDragGuides.endLeftPx) }}
                  aria-hidden="true"
                />
              </>
            )}

            {/* Live "Agora" Vertical Hairline + Overdue Rescue Pill */}
            {showNowLine && (
              <>
                <div
                  ref={nowHairlineRef}
                  className="now-hairline"
                  style={{ transform: tx3d(nowLeftPx) }}
                  aria-hidden="true"
                />
                {!focusedTask && overdueDeadlineCount > 0 && (
                  <div className="now-overdue-pill" style={{ transform: tx3d(nowLeftPx + 8) }}>
                    <AlertTriangle size={11} />
                    <span>{overdueDeadlineCount} vencida{overdueDeadlineCount > 1 ? 's' : ''}</span>
                    <button type="button" onClick={() => onRescheduleOverdue(1)}>+1d</button>
                    <button type="button" onClick={() => onRescheduleOverdue(7)}>+7d</button>
                  </div>
                )}
              </>
            )}

            {/* SVG Dependency Curves Layer */}
            {hasAnyDependencies && !isZoomDraftRender && (
              <svg
                ref={depsSvgRef}
                className="dependencies-svg-layer"
                width={viewportWidth}
                height={Math.max(400, nodes.length * rowStep + 80)}
              >
                {nodes.map((n) =>
                  (n.dependsOn ?? []).map((depId) => {
                    const from = barLayoutMap.get(depId);
                    const to = barLayoutMap.get(n.id);
                    if (!from || !to) return null;
                    const x1 = msToX(parseLocalDateTime(from.endAt).getTime());
                    const y1 = 22 + from.rowIdx * rowStep + barHeight / 2;
                    const x2 = msToX(parseLocalDateTime(to.startAt).getTime());
                    const y2 = 22 + to.rowIdx * rowStep + barHeight / 2;
                    if (Math.max(x1, x2) < visMin - 40 || Math.min(x1, x2) > visMax + 40) return null;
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
            {!isZoomDraftRender && hoverGhost?.kind === 'canvas' && !interaction && (() => {
              const ghostIso = addMinutes(snapAnchorIso, hoverGhost.startMinutes);
              const ghostLeft = msToX(parseLocalDateTime(ghostIso).getTime());
              return (
                <div
                  className="hover-create-ghost"
                  style={{
                    left: `${ghostLeft}px`,
                    width: `${Math.max(84, (hoverGhost.durationMinutes / 60) * pxPerHour)}px`,
                    top: `${hoverGhost.yPx}px`,
                  }}
                >
                  <span>
                    {focusedTask ? '+ Nova mini-tarefa' : '+ Nova linha'} ·{' '}
                    {formatShortDateTime(ghostIso)}
                  </span>
                </div>
              );
            })()}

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
                        className={`section-zone-header ${
                          sec.id === 'completed' ? 'is-completed-zone' : ''
                        }`}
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
                        {sec.id === 'completed' && <Check size={12} style={{ color: 'var(--text-muted)' }} />}
                        <span>{sec.title}</span>
                        {sec.badge && <span className="section-zone-count tabular-nums">{sec.badge}</span>}
                      </button>
                    )}

                    {!isCollapsed && (
                      <div
                        className="section-rows-stage"
                        ref={(el) => {
                          if (el) sectionRowsStageRefs.current.set(sec.id, el);
                          else sectionRowsStageRefs.current.delete(sec.id);
                        }}
                      >
                        {sec.rows.map((row) => {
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
                          ? msToX(parseLocalDateTime(expandedStartAt).getTime())
                          : 0;
                        const expandedWidthPx =
                          expandedStartAt && expandedEndAt
                            ? Math.max(32, (diffMinutes(expandedStartAt, expandedEndAt) / 60) * pxPerHour)
                            : 0;
                        const expandedDeltaMins =
                          expandedEdit && expandedEdit.kind === 'move-node'
                            ? diffMinutes(expandedEdit.origStartAt, expandedEdit.currentStartAt)
                            : 0;
                        const subLaneLeft = Math.max(visMin, expandedLeftPx);
                        const subLaneRight = Math.min(visMax, expandedLeftPx + expandedWidthPx);
                        const showExpandedSubLane = Boolean(expandedEntry && subLaneRight > subLaneLeft);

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
                              {row.map(({ node }, entryIdx) => {
                                const nextNode = entryIdx + 1 < row.length ? row[entryIdx + 1].node : null;
                                let nextItemStartPx: number | null = null;
                                if (nextNode) {
                                  const nextPre = precomputedMap.get(nextNode.id);
                                  const nextStartMs = nextPre
                                    ? nextPre.startMs
                                    : parseLocalDateTime(nextNode.startAt).getTime();
                                  const nextLeftPx = msToX(nextStartMs);
                                  const nextHasLeadIn = Boolean(
                                    nextPre
                                      ? nextPre.isFutureCandidate && nowLeftPx < nextLeftPx - 4
                                      : !focusedTask &&
                                        nextNode.kind === 'deadline' &&
                                        !nextNode.isMilestone &&
                                        getTaskProgressDetail(nextNode, nowAt).progress < 100 &&
                                        !isTaskOverdue(nextNode, nowAt) &&
                                        nextStartMs > nowMs &&
                                        nextStartMs - nowMs <= LEAD_IN_MAX_MINUTES * 60000 &&
                                        nowLeftPx < nextLeftPx - 4
                                  );
                                  nextItemStartPx = nextHasLeadIn
                                    ? Math.min(nextLeftPx, nowLeftPx)
                                    : nextLeftPx;
                                }
                                const activeEdit =
                                  interaction &&
                                  interaction.kind !== 'create-node' &&
                                  interaction.nodeId === node.id
                                    ? interaction
                                    : null;
                                const pre = !activeEdit ? precomputedMap.get(node.id) : undefined;

                                const startAt = activeEdit ? activeEdit.currentStartAt : node.startAt;
                                const endAt = activeEdit
                                  ? activeEdit.currentEndAt
                                  : getEffectiveEndAt(node, horizonEndIso);

                                const startMs = pre ? pre.startMs : parseLocalDateTime(startAt).getTime();
                                const endMs = pre
                                  ? pre.isIndefinite
                                    ? Math.max(pre.startMs + 86400000, Math.max(visibleEndMs, nowMs) + 30 * 86400000)
                                    : pre.endMs
                                  : parseLocalDateTime(endAt).getTime();

                                const leftPx = msToX(startMs);
                                const rawWidthPx = ((endMs - startMs) / 3600000) * pxPerHour;
                                const progressDetail = pre
                                  ? pre.progressDetail
                                  : getTaskProgressDetail(node, nowAt);
                                const progress = progressDetail.progress;
                                const priorityTier = pre
                                  ? pre.priorityTier
                                  : getTaskPriorityTier(node, nowAt);
                                const overdue = pre ? pre.overdue : isTaskOverdue(node, nowAt);
                                const isFutureCandidate = pre
                                  ? pre.isFutureCandidate
                                  : !focusedTask &&
                                    node.kind === 'deadline' &&
                                    !node.isMilestone &&
                                    progress < 100 &&
                                    !overdue &&
                                    startMs > nowMs &&
                                    startMs - nowMs <= LEAD_IN_MAX_MINUTES * 60000;
                                const hasFutureLeadIn = isFutureCandidate && nowLeftPx < leftPx - 4;
                                const isMicroTick = !node.isMilestone && rawWidthPx < 22;
                                const widthPx = isMicroTick
                                  ? Math.max(hasFutureLeadIn ? 14 : 8, Math.round(rawWidthPx))
                                  : Math.max(22, rawWidthPx);

                                const leadSpanPx = hasFutureLeadIn ? leftPx - nowLeftPx : 0;
                                const hideExternalForLeadIn = hasFutureLeadIn && leadSpanPx >= 92;
                                const showInternalTitle = widthPx >= 130;
                                const itemMinLeft = hasFutureLeadIn ? Math.min(leftPx, nowLeftPx) : leftPx;
                                const extReserve = !showInternalTitle && !hideExternalForLeadIn ? 200 : 0;
                                const itemMaxRight = node.isMilestone
                                  ? leftPx + 230
                                  : leftPx + widthPx + extReserve;

                                if (!activeEdit && (itemMaxRight < visMin - 160 || itemMinLeft > visMax + 160)) {
                                  return null;
                                }

                                const renderLeftPx = !isMicroTick ? Math.max(visMin, leftPx) : leftPx;
                                const renderRightPx = !isMicroTick
                                  ? Math.min(visMax, leftPx + widthPx)
                                  : leftPx + widthPx;
                                const renderWidthPx = Math.max(
                                  hasFutureLeadIn && isMicroTick ? 14 : 8,
                                  renderRightPx - renderLeftPx
                                );
                                const barVisible = isMicroTick || renderRightPx > renderLeftPx;

                                let gradientBg: string;
                                let cycleUrgency: ReturnType<typeof buildContinuousUrgencyGradient>['cycleUrgency'] | null;
                                let numericPaceInfo: ReturnType<typeof getAdaptiveNumericPace> | null;
                                if (pre) {
                                  gradientBg = pre.gradientBg;
                                  cycleUrgency = pre.cycleUrgency;
                                  numericPaceInfo = pre.numericPaceInfo;
                                } else {
                                  const nowRatio = getTaskNowRatio(node, nowAt, endAt);
                                  const continuousEval =
                                    node.kind === 'continuous'
                                      ? buildContinuousUrgencyGradient(node, nowAt, nowRatio)
                                      : null;
                                  gradientBg = continuousEval
                                    ? continuousEval.background
                                    : buildUrgencyGradient(
                                        node.color,
                                        node.urgencyModel,
                                        progress / 100,
                                        nowRatio
                                      );
                                  cycleUrgency = continuousEval?.cycleUrgency ?? null;
                                  numericPaceInfo =
                                    node.mode === 'numeric' ? getAdaptiveNumericPace(node, nowAt) : null;
                                }

                                const progressFillBars: Array<{
                                  key: string;
                                  leftPx: number;
                                  widthPx: number;
                                  texOffsetX: number;
                                  showSeam: boolean;
                                }> = [];
                                if (barVisible) {
                                  if (node.kind === 'continuous') {
                                    if (pre) {
                                      for (let i = 0; i < pre.continuousSegmentsMs.length; i++) {
                                        const seg = pre.continuousSegmentsMs[i];
                                        const segAbsLeft = msToX(seg.startMs);
                                        const segAbsRight = msToX(seg.endMs);
                                        const clampedLeft = Math.max(renderLeftPx, segAbsLeft);
                                        const clampedRight = Math.min(renderRightPx, segAbsRight);
                                        if (clampedRight > clampedLeft) {
                                          progressFillBars.push({
                                            key: seg.key,
                                            leftPx: clampedLeft - renderLeftPx,
                                            widthPx: clampedRight - clampedLeft,
                                            texOffsetX: leftPx - clampedLeft,
                                            showSeam:
                                              segAbsRight <= renderRightPx &&
                                              segAbsRight < leftPx + widthPx - 1,
                                          });
                                        }
                                      }
                                    } else {
                                      const segments = getContinuousTimelineProgressSegments(
                                        node,
                                        nowAt,
                                        startAt,
                                        endAt,
                                        numericPaceInfo?.perDay
                                      );
                                      for (let i = 0; i < segments.length; i++) {
                                        const seg = segments[i];
                                        const segAbsLeft = msToX(parseLocalDateTime(seg.startIso).getTime());
                                        const segAbsRight = msToX(parseLocalDateTime(seg.endIso).getTime());
                                        const clampedLeft = Math.max(renderLeftPx, segAbsLeft);
                                        const clampedRight = Math.min(renderRightPx, segAbsRight);
                                        if (clampedRight > clampedLeft) {
                                          progressFillBars.push({
                                            key: `${seg.kind}-${i}`,
                                            leftPx: clampedLeft - renderLeftPx,
                                            widthPx: clampedRight - clampedLeft,
                                            texOffsetX: leftPx - clampedLeft,
                                            showSeam:
                                              segAbsRight <= renderRightPx &&
                                              segAbsRight < leftPx + widthPx - 1,
                                          });
                                        }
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
                                        texOffsetX: leftPx - clampedLeft,
                                        showSeam: progress < 100 && absRight <= renderRightPx,
                                      });
                                    }
                                  }
                                }

                                const pauseBands: Array<{
                                  id: string;
                                  leftPx: number;
                                  widthPx: number;
                                  label: string;
                                  title: string;
                                }> = [];
                                if (barVisible && node.kind === 'continuous') {
                                  const rawBands = pre
                                    ? pre.pauseBandsMs
                                    : (node.pauseRanges ?? []).map((p) => ({
                                        id: p.id,
                                        startMs: parseLocalDateTime(`${p.startDate.slice(0, 10)}T00:00`).getTime(),
                                        endMs: parseLocalDateTime(`${p.resumeDate.slice(0, 10)}T00:00`).getTime(),
                                        startDate: p.startDate.slice(0, 10),
                                        resumeDate: p.resumeDate.slice(0, 10),
                                        reason: p.reason,
                                      }));
                                  for (let i = 0; i < rawBands.length; i++) {
                                    const b = rawBands[i];
                                    const bLeft = msToX(b.startMs);
                                    const bRight = msToX(b.endMs);
                                    const clampedLeft = Math.max(renderLeftPx, bLeft);
                                    const clampedRight = Math.min(renderRightPx, bRight);
                                    if (clampedRight > clampedLeft) {
                                      const resumeLabel = formatShortWeekdayWithDate(b.resumeDate);
                                      pauseBands.push({
                                        id: b.id,
                                        leftPx: clampedLeft - renderLeftPx,
                                        widthPx: clampedRight - clampedLeft,
                                        label: b.reason || 'Pausada',
                                        title: `Pausada (${b.startDate.slice(8, 10)}/${b.startDate.slice(5, 7)} → volta ${resumeLabel})${b.reason ? ` · ${b.reason}` : ''}`,
                                      });
                                    }
                                  }
                                }

                                const patternCss = pre ? pre.patternCss : getPatternBackgroundCss(node.pattern);
                                const theme = COLOR_THEMES[node.color];
                                const isExpanded = Boolean(node.expanded && node.mode === 'checklist');
                                const isHolding = holdingNodeId === node.id;
                                const isPulsing = pulsingNodeId === node.id;
                                const isHighlighted = highlightedNodeId === node.id;
                                const isSelected = selectedIds.includes(node.id);
                                const isHovered = hoveredNodeId === node.id;
                                const hasConflict = pxPerHour >= 18 && conflictedIds.has(node.id);

                                if (node.isMilestone) {
                                  const availMsLabelPx =
                                    nextItemStartPx !== null
                                      ? Math.floor(nextItemStartPx - (leftPx + 24) - 10)
                                      : 190;
                                  const showMsLabel = isHovered || availMsLabelPx >= 36;
                                  const msLabelMaxW = isHovered
                                    ? 190
                                    : Math.min(190, Math.max(36, availMsLabelPx));
                                  return (
                                    <div
                                      key={node.id}
                                      role="button"
                                      tabIndex={0}
                                      className={`milestone-diamond-wrap ${isSelected ? 'is-selected' : ''}`}
                                      style={{ transform: tx3d(leftPx) }}
                                      title={node.title}
                                      onPointerEnter={() => setHoveredNodeId(node.id)}
                                      onPointerLeave={() =>
                                        setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                                      }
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
                                      {showMsLabel && (
                                        <span
                                          className="milestone-label"
                                          style={{ maxWidth: `${msLabelMaxW}px` }}
                                        >
                                          {node.title}
                                        </span>
                                      )}
                                    </div>
                                  );
                                }

                                const cycleDates =
                                  !isZoomDraftRender &&
                                  node.kind === 'continuous' &&
                                  pxPerHour >= 3.5 &&
                                  barVisible
                                    ? getScheduledDatesInRange(
                                        toLocalISODate(new Date(Math.max(startMs, visibleStartMs))),
                                        toLocalISODate(new Date(Math.min(endMs, visibleEndMs))),
                                        startAt,
                                        node.recurrence,
                                        node.pauseRanges
                                      ).slice(0, 35)
                                    : [];
                                const completedSet = pre
                                  ? pre.completedSet
                                  : new Set((node.completedDates ?? []).map((d) => d.slice(0, 10)));
                                const restSet = pre
                                  ? pre.restSet
                                  : new Set((node.restDates ?? []).map((d) => d.slice(0, 10)));

                                const showExtraMeta = !isZoomDraftRender && widthPx >= 185;
                                const leadRenderLeft = hasFutureLeadIn
                                  ? Math.max(visMin, nowLeftPx)
                                  : 0;
                                const leadRenderRight = hasFutureLeadIn
                                  ? Math.min(visMax, leftPx)
                                  : 0;
                                const leadRenderWidth = Math.max(0, leadRenderRight - leadRenderLeft);

                                const isClippedHoriz =
                                  !isMicroTick &&
                                  (renderLeftPx > leftPx + 0.5 || renderRightPx < leftPx + widthPx - 0.5);
                                const extLeftPx = leftPx + widthPx + 8;
                                const availExtLabelPx =
                                  nextItemStartPx !== null
                                    ? Math.floor(nextItemStartPx - extLeftPx - 10)
                                    : 176;
                                const showExtLabel =
                                  !showInternalTitle &&
                                  !hideExternalForLeadIn &&
                                  (isHovered || availExtLabelPx >= 40);
                                const extLabelMaxW = isHovered
                                  ? 176
                                  : Math.min(176, Math.max(40, availExtLabelPx));
                                const stickyInnerPadLeft =
                                  renderLeftPx < 0 ? Math.max(6, Math.round(-renderLeftPx + 10)) : undefined;
                                const leadStickyPadLeft =
                                  leadRenderLeft < 0 ? Math.max(12, Math.round(-leadRenderLeft + 12)) : undefined;
                                const hatchOffsetX = Number(
                                  ((nowLeftPx - leadRenderLeft) % HATCH_PATTERN_PERIOD_PX).toFixed(2)
                                );
                                const showRunwayTitle =
                                  (!showInternalTitle || leftPx > viewportWidth - 110) &&
                                  leadRenderWidth >= 92;
                                const countdownLabel = pre
                                  ? pre.countdownLabel
                                  : formatCountdownHuman(nowAt, startAt);
                                const shortScheduleLabel = pre
                                  ? pre.shortScheduleLabel
                                  : formatEventShortSchedule(startAt, nowAt);

                                const origLeftPx =
                                  activeEdit && activeEdit.moved
                                    ? Math.max(visMin, msToX(parseLocalDateTime(activeEdit.origStartAt).getTime()))
                                    : 0;
                                const origRightPx =
                                  activeEdit && activeEdit.moved
                                    ? Math.min(visMax, msToX(parseLocalDateTime(activeEdit.origEndAt).getTime()))
                                    : 0;
                                const origWidthPx =
                                  activeEdit && activeEdit.moved
                                    ? Math.max(8, origRightPx - origLeftPx)
                                    : 0;

                                const numericSmart = pre
                                  ? pre.numericSmart
                                  : node.mode === 'numeric'
                                  ? getSmartNumericSteps(
                                      node.targetValue ?? 100,
                                      numericPaceInfo?.perDay ?? 1
                                    )
                                  : null;
                                const numericPaceText = showExtraMeta
                                  ? pre
                                    ? pre.numericPaceText
                                    : node.mode === 'numeric'
                                    ? `${formatNumericValue(node.currentValue ?? 0, node.unit)} / ${formatNumericValue(
                                        node.targetValue ?? 0,
                                        node.unit
                                      )}`
                                    : null
                                  : null;

                                return (
                                  <div key={node.id} style={{ display: 'contents' }}>
                                    {activeEdit && activeEdit.moved && origRightPx > origLeftPx && (
                                      <div
                                        className="bar-drag-origin-ghost"
                                        style={{
                                          transform: tx3d(origLeftPx),
                                          width: `${origWidthPx.toFixed(2)}px`,
                                        }}
                                        aria-hidden="true"
                                      />
                                    )}

                                    {hasFutureLeadIn && leadRenderWidth > 0 && (
                                      <div
                                        role="button"
                                        tabIndex={-1}
                                        aria-label={`${node.title} · ${countdownLabel}`}
                                        className={`future-leadin-runway ${isHovered ? 'is-hovered' : ''} ${
                                          activeEdit ? 'is-manipulating' : ''
                                        }`}
                                        style={{
                                          transform: tx3d(leadRenderLeft),
                                          width: `${leadRenderWidth.toFixed(2)}px`,
                                          backgroundPosition: `${hatchOffsetX}px 0, 0 0`,
                                        }}
                                        onPointerEnter={() => setHoveredNodeId(node.id)}
                                        onPointerLeave={() =>
                                          setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                                        }
                                        onContextMenu={(e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          onOpenContextMenu(node.id, e.clientX, e.clientY);
                                        }}
                                        onDoubleClick={(e) => {
                                          e.stopPropagation();
                                          onFocusTask(node.id);
                                        }}
                                        onPointerDown={(e) => {
                                          if (e.button !== 0) return;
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
                                          if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) {
                                            commitZoomPreviewImmediately();
                                          }
                                          setInteraction({
                                            kind: 'move-node',
                                            nodeId: node.id,
                                            parentId: null,
                                            startClientX: e.clientX,
                                            startClientY: e.clientY,
                                            startViewStartMs: cameraStateRef.current.viewStartMs,
                                            lastClientX: e.clientX,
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
                                        {leadRenderLeft <= nowLeftPx + 1 && (
                                          <span className="future-leadin-anchor" aria-hidden="true" />
                                        )}
                                        <div
                                          className="future-leadin-sticky"
                                          style={
                                            leadStickyPadLeft !== undefined
                                              ? { paddingLeft: `${leadStickyPadLeft}px` }
                                              : undefined
                                          }
                                        >
                                          {showRunwayTitle ? (
                                            <>
                                              <span className="future-leadin-title">{node.title}</span>
                                              <span className="future-leadin-countdown tabular-nums">
                                                {countdownLabel} · {shortScheduleLabel}
                                              </span>
                                            </>
                                          ) : leadSpanPx >= 46 ? (
                                            <span className="future-leadin-countdown solo tabular-nums">
                                              {countdownLabel}
                                            </span>
                                          ) : null}
                                        </div>
                                      </div>
                                    )}

                                    {barVisible && (
                                      <div
                                        role="button"
                                        tabIndex={0}
                                        aria-label={node.title}
                                        className={`pure-task-bar kind-${node.kind} ${
                                          isMicroTick ? 'is-micro-tick' : ''
                                        } ${hasFutureLeadIn ? 'has-future-leadin' : ''} ${
                                          isHovered ? 'is-hovered' : ''
                                        } ${
                                          activeEdit ? 'is-manipulating' : ''
                                        } ${isHolding ? 'is-holding' : ''} ${
                                          overdue ? 'is-overdue' : ''
                                        } ${isPulsing ? 'is-pulsing' : ''} ${
                                          isHighlighted ? 'is-highlighted' : ''
                                        } ${isSelected ? 'is-selected' : ''} ${
                                          hasConflict ? 'has-conflict' : ''
                                        } ${
                                          priorityTier === 'distant' ? 'is-tier-distant' : ''
                                        } ${
                                          priorityTier === 'done' ? 'is-tier-done' : ''
                                        } ${
                                          cycleUrgency?.state === 'paused' ? 'is-paused' : ''
                                        } ${
                                          progressDetail.allRequiredDone &&
                                          progressDetail.hasPendingOptionals
                                            ? 'is-bonus-available'
                                            : ''
                                        }`}
                                        style={{
                                          transform: tx3d(renderLeftPx),
                                          width: `${renderWidthPx.toFixed(2)}px`,
                                          backgroundImage: gradientBg,
                                          backgroundRepeat: 'no-repeat',
                                          ...(isClippedHoriz
                                            ? {
                                                backgroundSize: `${Math.max(renderWidthPx, widthPx)}px 100%`,
                                                backgroundPosition: `${(leftPx - renderLeftPx).toFixed(2)}px 0`,
                                              }
                                            : {}),
                                          borderColor: overdue
                                            ? 'rgba(255, 69, 58, 0.72)'
                                            : isPulsing
                                            ? 'rgba(255, 255, 255, 0.78)'
                                            : `rgba(${theme.highlightRgb.join(',')}, ${
                                                hasFutureLeadIn && isMicroTick ? 0.65 : 0.28
                                              })`,
                                          ...(overdue
                                            ? {
                                                boxShadow:
                                                  '0 0 0 1px rgba(255, 69, 58, 0.35), 0 6px 20px rgba(255, 69, 58, 0.18)',
                                              }
                                            : {}),
                                        }}
                                        onPointerEnter={() => setHoveredNodeId(node.id)}
                                        onPointerLeave={() =>
                                          setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                                        }
                                        onDoubleClick={(e) => {
                                          const target = e.target as HTMLElement;
                                          if (
                                            target.closest('.bar-expand-btn') ||
                                            target.closest('.bar-leaf-check') ||
                                            target.closest('.bar-reorder-grip') ||
                                            target.closest('.cycle-pip-btn') ||
                                            target.closest('.bar-cycle-today-btn') ||
                                            target.closest('.bar-numeric-quick-add') ||
                                            target.closest('.bar-edge-handle')
                                          ) {
                                            return;
                                          }
                                          e.stopPropagation();
                                          onFocusTask(node.id);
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
                                          if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) {
                                            commitZoomPreviewImmediately();
                                          }
                                          const edge = target.dataset.edge;
                                          const kind =
                                            edge === 'start'
                                              ? 'resize-start'
                                              : edge === 'end'
                                              ? 'resize-end'
                                              : 'move-node';
                                          setInteraction({
                                            kind,
                                            nodeId: node.id,
                                            parentId: focusedTask?.id ?? null,
                                            startClientX: e.clientX,
                                            startClientY: e.clientY,
                                            startViewStartMs: cameraStateRef.current.viewStartMs,
                                            lastClientX: e.clientX,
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
                                                  backgroundPosition: `${fill.texOffsetX.toFixed(2)}px 0`,
                                                }}
                                              />
                                            )}
                                            {fill.showSeam && <div className="bar-progress-seam" />}
                                          </div>
                                        ))}

                                        {/* Paused Recurrence Spans */}
                                        {pauseBands.map((band) => (
                                          <div
                                            key={band.id}
                                            className="bar-pause-band"
                                            style={{
                                              left: `${band.leftPx}px`,
                                              width: `${band.widthPx}px`,
                                            }}
                                            title={band.title}
                                          >
                                            {band.widthPx >= 56 && (
                                              <span className="bar-pause-band-label">
                                                <Pause size={9} />
                                                <span>{band.label}</span>
                                              </span>
                                            )}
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
                                                msToX(parseLocalDateTime(`${dIso}T12:00`).getTime()) -
                                                renderLeftPx;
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

                                        <div
                                          className="bar-sticky-inner"
                                          style={
                                            stickyInnerPadLeft !== undefined
                                              ? { paddingLeft: `${stickyInnerPadLeft}px` }
                                              : undefined
                                          }
                                        >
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

                                          {node.mode === 'checklist' &&
                                            progressDetail.optionalTotal > 0 &&
                                            progressDetail.allRequiredDone &&
                                            showInternalTitle &&
                                            (progressDetail.hasPendingOptionals ? (
                                              <span className="bar-optional-pill">
                                                <Sparkles size={10} />
                                                <span>✓ · +{progressDetail.optionalRemaining} opt</span>
                                              </span>
                                            ) : (
                                              <span
                                                className="bar-optional-pill all-bonus-done"
                                                title="Obrigatórias e todos os opcionais concluídos"
                                              >
                                                ★ +{progressDetail.optionalTotal}
                                              </span>
                                            ))}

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
                                                  onUpdateNode(toggleCurrentCycleCheckin(node, nowAt));
                                                }}
                                              >
                                                <Check size={10} />
                                                <span>
                                                  {cycleUrgency.state === 'done_today'
                                                    ? cycleUrgency.doneAdvancedLabel ?? 'Feito hoje'
                                                    : 'Hoje'}
                                                </span>
                                              </button>
                                            ) : cycleUrgency.state === 'paused' ? (
                                              <span className="bar-cycle-muted-chip is-paused" title={cycleUrgency.label}>
                                                <Pause size={9} />
                                                <span>
                                                  {cycleUrgency.pausedUntilDate
                                                    ? `Volta ${cycleUrgency.pausedUntilDate.slice(8, 10)}/${cycleUrgency.pausedUntilDate.slice(5, 7)}`
                                                    : 'Pausada'}
                                                </span>
                                              </span>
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
                                    )}

                                    {barVisible &&
                                      isHovered &&
                                      !activeEdit &&
                                      progressDetail.allRequiredDone &&
                                      progressDetail.hasPendingOptionals && (
                                        <div
                                          className="bar-optional-preview-tooltip"
                                          style={{
                                            transform: tx3d(
                                              Math.max(8, Math.min(viewportWidth - 270, renderLeftPx))
                                            ),
                                          }}
                                        >
                                          <div className="bar-opt-tip-head">
                                            <Sparkles size={11} />
                                            <span>
                                              Meta obrigatória concluída ({progressDetail.requiredDone}/
                                              {progressDetail.requiredTotal})
                                            </span>
                                          </div>
                                          <div className="bar-opt-tip-sub">
                                            +{progressDetail.optionalRemaining}{' '}
                                            {progressDetail.optionalRemaining === 1
                                              ? 'opcional disponível'
                                              : 'opcionais disponíveis'}{' '}
                                            se quiser:
                                          </div>
                                          <ul className="bar-opt-tip-list">
                                            {progressDetail.pendingOptionalTitles.slice(0, 4).map((t, idx) => (
                                              <li key={idx}>{t}</li>
                                            ))}
                                            {progressDetail.pendingOptionalTitles.length > 4 && (
                                              <li className="more">
                                                +{progressDetail.pendingOptionalTitles.length - 4} mais...
                                              </li>
                                            )}
                                          </ul>
                                        </div>
                                      )}

                                    {showExtLabel && (
                                      <button
                                        type="button"
                                        className={`bar-external-label ${isHovered ? 'is-hovered' : ''}`}
                                        style={{
                                          transform: tx3d(extLeftPx),
                                          maxWidth: `${extLabelMaxW}px`,
                                        }}
                                        title={`${node.title} · Clique para editar · Arraste para mover · Duplo-clique para focar`}
                                        onPointerEnter={() => setHoveredNodeId(node.id)}
                                        onPointerLeave={() =>
                                          setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                                        }
                                        onDoubleClick={(e) => {
                                          e.stopPropagation();
                                          onFocusTask(node.id);
                                        }}
                                        onPointerDown={(e) => {
                                          if (e.button !== 0) return;
                                          if (e.pointerType === 'touch') {
                                            touchTapRef.current = {
                                              x: e.clientX,
                                              y: e.clientY,
                                              nodeId: node.id,
                                            };
                                            return;
                                          }
                                          e.stopPropagation();
                                          if (zoomPreviewActiveRef.current || panPreviewActiveRef.current) {
                                            commitZoomPreviewImmediately();
                                          }
                                          setInteraction({
                                            kind: 'move-node',
                                            nodeId: node.id,
                                            parentId: focusedTask?.id ?? null,
                                            startClientX: e.clientX,
                                            startClientY: e.clientY,
                                            startViewStartMs: cameraStateRef.current.viewStartMs,
                                            lastClientX: e.clientX,
                                            origStartAt: node.startAt,
                                            origEndAt: node.endAt,
                                            currentStartAt: node.startAt,
                                            currentEndAt: node.endAt,
                                            moved: false,
                                            targetEl: e.currentTarget,
                                          });
                                        }}
                                        onClick={(e) => {
                                          if (!touchTapRef.current || touchTapRef.current.nodeId !== node.id) {
                                            return;
                                          }
                                          touchTapRef.current = null;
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
                                        {progressDetail.allRequiredDone && progressDetail.hasPendingOptionals && (
                                          <span className="bar-optional-pill inline-ext">
                                            ✓ +{progressDetail.optionalRemaining} opt
                                          </span>
                                        )}
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {showExpandedSubLane &&
                              expandedEntry &&
                              renderDetailsLane(
                                expandedEntry.node,
                                subLaneLeft,
                                Math.max(32, subLaneRight - subLaneLeft),
                                subLaneLeft,
                                expandedDeltaMins,
                                1
                              )}
                          </div>
                        );
                      })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Horizontal Mini-Scrubber (Viewport-Locked Pan) */}
      {!focusedTask && (
        <div className="timeline-scrubber" aria-label="Navegação horizontal no tempo">
          <div
            ref={scrubberTrackRef}
            className="timeline-scrubber-track"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const track = scrubberTrackRef.current;
              if (!track) return;
              e.preventDefault();
              cancelJumpAnimation();
              cancelCameraLerp();
              if (zoomPreviewActiveRef.current) {
                commitZoomPreviewImmediately();
              }
              enterPanPreview();
              const rect = track.getBoundingClientRect();
              const scrubFromClientX = (cx: number) => {
                const ratio = Math.max(0, Math.min(1, (cx - rect.left) / Math.max(1, rect.width)));
                const targetCenterMs =
                  scrubberInfo.rangeStartMs + ratio * scrubberInfo.totalRangeMs;
                const cur = cameraStateRef.current;
                const viewSpanMs = ((viewportWidthRef.current || 1280) / cur.pxPerHour) * 3600000;
                const nextCam = {
                  viewStartMs: targetCenterMs - viewSpanMs * 0.5,
                  pxPerHour: cur.pxPerHour,
                };
                cameraStateRef.current = nextCam;
                markCameraMoving();
                applyCameraPreviewVisuals(nextCam, 'pan', false);
              };
              scrubFromClientX(e.clientX);
              const onMove = (ev: PointerEvent) => scrubFromClientX(ev.clientX);
              const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                commitZoomPreviewImmediately();
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            }}
          >
            <div
              className="timeline-scrubber-now"
              style={{ left: `${scrubberInfo.nowPct}%` }}
              title="Agora"
            />
            <div
              className="timeline-scrubber-thumb"
              style={{
                left: `${scrubberInfo.thumbLeftPct}%`,
                width: `${scrubberInfo.thumbWidthPct}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Razor-Sharp Floating Zoom Scale / Rendering HUD */}
      <div
        ref={zoomHudRef}
        className={`timeline-zoom-hud ${focusedTask ? 'has-focus-strip' : ''}`}
        role="status"
        aria-live="polite"
      >
        <span className="zoom-hud-indicator" aria-hidden="true" />
        <span ref={zoomHudTitleRef} className="zoom-hud-title">
          Ajustando escala
        </span>
        <span ref={zoomHudMetaRef} className="zoom-hud-meta tabular-nums" />
      </div>

      {/* Live Drag / Resize Floating Telemetry Pill */}
      {activeDragTooltip && (
        <div className="drag-telemetry-pill tabular-nums">
          <span>{formatShortDateTime(activeDragTooltip.startAt)}</span>
          <span>→</span>
          <span>{formatShortDateTime(activeDragTooltip.endAt)}</span>
          <strong>{activeDragTooltip.duration}</strong>
          {activeDragTooltip.deltaLabel && (
            <span className="drag-delta-chip">{activeDragTooltip.deltaLabel}</span>
          )}
          <span className="drag-alt-hint">Alt = livre · Esc = cancelar</span>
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
});
