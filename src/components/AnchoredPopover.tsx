import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Diamond,
  ExternalLink,
  Eye,
  Flame,
  Layers,
  Link2,
  Maximize2,
  PauseCircle,
  Pencil,
  Pin,
  Play,
  Plus,
  Repeat,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AnchorRect,
  type ColorTheme,
  DEFAULT_LIST_NAME,
  type EnergyLevel,
  type PatternStyle,
  type RecurrenceFreq,
  type RecurrencePause,
  type TaskKind,
  type TaskNode,
  type TaskPriority,
  type TaskStatus,
  type UrgencyModel,
  getTaskListName,
} from '../types';
import {
  COLOR_THEMES,
  ENERGY_SPECS,
  NUMERIC_UNIT_PRESETS,
  PATTERN_STYLES,
  PRIORITY_SPECS,
  STATUS_SPECS,
  URGENCY_MODELS,
  buildContinuousUrgencyGradient,
  buildCurvePolylinePoints,
  buildUrgencyGradient,
  formatFocusedDuration,
  formatNumericValue,
  getAdaptiveNumericPace,
  getContinuousCycleUrgency,
  getCurvePointAt,
  getPatternBackgroundCss,
  getSmartNumericSteps,
  getTaskNowRatio,
  getTaskProgress,
  getTaskProgressDetail,
  isTaskOverdue,
} from '../utils/models';
import {
  computeStreakStats,
  formatRecurrenceLabel,
  formatShortWeekdayWithDate,
  getContinuousCycleRange,
  getUpcomingPauses,
  isContinuousChildDoneOnDate,
  pauseRecurrenceUntil,
  removeRecurrencePause,
  resumeRecurrenceNow,
  toggleCurrentCycleCheckin,
  toggleCurrentCycleRestDate,
  updateRecurrencePause,
} from '../utils/recurrence';
import { parseMarkdownLite, toggleMarkdownCheckLine } from '../utils/markdownLite';
import {
  addDays,
  addHours,
  addMinutes,
  diffHours,
  diffMinutes,
  formatDateWithWeekdayPt,
  formatDurationHuman,
  getNextWeekdayDate,
} from '../utils/time';

interface AnchoredPopoverProps {
  node: TaskNode;
  allRootTasks: TaskNode[];
  allLists: string[];
  ancestorPath: TaskNode[];
  onCreateList: (name: string) => void;
  nowAt: string;
  anchorRect: AnchorRect;
  autoFocusTitle?: boolean;
  initialPauseEditor?: boolean;
  isPulsing: boolean;
  onStartPulse: (nodeId: string) => void;
  onMoveOrder?: (nodeId: string, dir: 'up' | 'down' | 'top' | 'bottom') => void;
  onRescheduleNode: (nodeId: string, extraDays: number) => void;
  onUpdate: (updated: TaskNode) => void;
  onToggleDone: (nodeId: string) => void;
  onDuplicate: (nodeId: string) => void;
  onSplitBlocks: (nodeId: string, count: number) => void;
  onSaveTemplate: (node: TaskNode) => void;
  onDelete: (nodeId: string) => void;
  onFocusNode: (nodeId: string) => void;
  onSelectNode: (nodeId: string, rect: AnchorRect) => void;
  onClose: () => void;
}

const WEEKDAY_BTNS = [
  { d: 0, label: 'D' },
  { d: 1, label: 'S' },
  { d: 2, label: 'T' },
  { d: 3, label: 'Q' },
  { d: 4, label: 'Q' },
  { d: 5, label: 'S' },
  { d: 6, label: 'S' },
];

export function AnchoredPopover({
  node,
  allRootTasks,
  allLists,
  ancestorPath,
  onCreateList,
  nowAt,
  anchorRect,
  autoFocusTitle,
  initialPauseEditor,
  isPulsing,
  onStartPulse,
  onMoveOrder,
  onRescheduleNode,
  onUpdate,
  onToggleDone,
  onDuplicate,
  onSplitBlocks,
  onSaveTemplate,
  onDelete,
  onFocusNode,
  onSelectNode,
  onClose,
}: AnchoredPopoverProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingNotesCursorRef = useRef<number | null>(null);
  const lastChecklistEnterRef = useRef<{ expectedVal: string; pos: number; ts: number } | null>(null);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [sheetDragging, setSheetDragging] = useState(false);
  const [sheetClosing, setSheetClosing] = useState(false);
  const sheetSwipeRef = useRef<{
    startY: number;
    startX: number;
    startTime: number;
    eligible: boolean;
    dragging: boolean;
    dragY: number;
  } | null>(null);
  const [newChildTitle, setNewChildTitle] = useState('');
  const [customIncrement, setCustomIncrement] = useState('');
  const [newTag, setNewTag] = useState('');
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [previewNotes, setPreviewNotes] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [editingNumericConfig, setEditingNumericConfig] = useState(false);
  const [creatingListInline, setCreatingListInline] = useState(false);
  const [inlineListName, setInlineListName] = useState('');
  const [showPauseForm, setShowPauseForm] = useState(false);
  const [editingPauseId, setEditingPauseId] = useState<string | null>(null);
  const [pauseStartDate, setPauseStartDate] = useState(() => nowAt.slice(0, 10));
  const [pauseResumeDate, setPauseResumeDate] = useState(() =>
    addDays(`${nowAt.slice(0, 10)}T00:00`, 7).slice(0, 10)
  );
  const [pauseReason, setPauseReason] = useState('');
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    origin: string;
    isMobileSheet: boolean;
  }>(() => ({
    top: 72,
    left: 24,
    maxHeight: 620,
    origin: 'top center',
    isMobileSheet: typeof window !== 'undefined' && window.innerWidth <= 640,
  }));

  const parentNode = ancestorPath.length > 1 ? ancestorPath[ancestorPath.length - 2] : null;
  const cardWidth = 408;

  const openPauseEditor = (existing?: RecurrencePause | null) => {
    const today = nowAt.slice(0, 10);
    if (existing) {
      setEditingPauseId(existing.id);
      setPauseStartDate(existing.startDate.slice(0, 10));
      setPauseResumeDate(existing.resumeDate.slice(0, 10));
      setPauseReason(existing.reason ?? '');
    } else {
      setEditingPauseId(null);
      setPauseStartDate(today);
      setPauseResumeDate(addDays(`${today}T00:00`, 7).slice(0, 10));
      setPauseReason('');
    }
    setShowPauseForm(true);
  };

  useEffect(() => {
    setShowAdvanced(false);
    setEditingNumericConfig(false);
    setSheetDragY(0);
    setSheetDragging(false);
    setSheetClosing(false);
    if (initialPauseEditor && node.kind === 'continuous') {
      const active = getContinuousCycleRange(node, nowAt).activePause;
      openPauseEditor(active);
    } else {
      setShowPauseForm(false);
      setEditingPauseId(null);
    }
  }, [node.id, initialPauseEditor]);

  // Mobile native swipe-down-to-dismiss gesture on Bottom Sheet (Pointer + Touch overscroll)
  useEffect(() => {
    const cardEl = cardRef.current;
    if (!cardEl || !coords.isMobileSheet) return;

    let pointerTrack: {
      pointerId: number;
      startY: number;
      startX: number;
      startTime: number;
      dragging: boolean;
      dragY: number;
    } | null = null;

    const finishDrag = (dragY: number, startTime: number) => {
      setSheetDragging(false);
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = dragY / elapsed;
      if (dragY > 88 || (dragY > 36 && velocity > 0.42)) {
        setSheetClosing(true);
        window.setTimeout(() => onClose(), 180);
      } else {
        setSheetDragY(0);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement;
      const onGrabber = Boolean(target.closest('.sheet-grabber-row'));
      const onHeaderArea =
        Boolean(target.closest('.anchored-top-actions')) &&
        !target.closest('button, a, input, select, textarea');
      if (!onGrabber && !onHeaderArea) return;

      pointerTrack = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startX: e.clientX,
        startTime: Date.now(),
        dragging: false,
        dragY: 0,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!pointerTrack || e.pointerId !== pointerTrack.pointerId) return;
      const dy = e.clientY - pointerTrack.startY;
      const dx = Math.abs(e.clientX - pointerTrack.startX);
      if (!pointerTrack.dragging) {
        if (dy > 6 && dy > dx) {
          pointerTrack.dragging = true;
          setSheetDragging(true);
        } else if (dy < -8 || dx > 18) {
          pointerTrack = null;
          return;
        }
      }
      if (pointerTrack.dragging) {
        pointerTrack.dragY = Math.max(0, dy);
        setSheetDragY(pointerTrack.dragY);
      }
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (!pointerTrack || e.pointerId !== pointerTrack.pointerId) return;
      const track = pointerTrack;
      pointerTrack = null;
      if (!track.dragging) {
        setSheetDragging(false);
        return;
      }
      finishDrag(track.dragY, track.startTime);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || pointerTrack) return;
      const target = e.target as HTMLElement;
      const inGrabberOrHeader = Boolean(
        target.closest('.sheet-grabber-row') || target.closest('.anchored-top-actions')
      );
      if (inGrabberOrHeader) return; // Handled uniformly via PointerEvents
      const inEditable = Boolean(target.closest('textarea, input, select'));
      const atScrollTop = (scrollBodyRef.current?.scrollTop ?? 0) <= 2;

      sheetSwipeRef.current = {
        startY: e.touches[0].clientY,
        startX: e.touches[0].clientX,
        startTime: Date.now(),
        eligible: atScrollTop && !inEditable,
        dragging: false,
        dragY: 0,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const swipe = sheetSwipeRef.current;
      if (!swipe || !swipe.eligible || e.touches.length !== 1) return;

      const dy = e.touches[0].clientY - swipe.startY;
      const dx = Math.abs(e.touches[0].clientX - swipe.startX);

      if (!swipe.dragging) {
        if (dy > 8 && dy > dx * 1.15) {
          swipe.dragging = true;
          setSheetDragging(true);
        } else if (dy < -8 || dx > 16) {
          swipe.eligible = false;
          return;
        }
      }

      if (swipe.dragging) {
        e.preventDefault();
        const clamped = Math.max(0, dy);
        swipe.dragY = clamped;
        setSheetDragY(clamped);
      }
    };

    const onTouchEnd = () => {
      const swipe = sheetSwipeRef.current;
      sheetSwipeRef.current = null;
      if (!swipe || !swipe.dragging) {
        setSheetDragging(false);
        return;
      }
      finishDrag(swipe.dragY, swipe.startTime);
    };

    cardEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUpOrCancel);
    window.addEventListener('pointercancel', onPointerUpOrCancel);
    cardEl.addEventListener('touchstart', onTouchStart, { passive: true });
    cardEl.addEventListener('touchmove', onTouchMove, { passive: false });
    cardEl.addEventListener('touchend', onTouchEnd, { passive: true });
    cardEl.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      cardEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUpOrCancel);
      window.removeEventListener('pointercancel', onPointerUpOrCancel);
      cardEl.removeEventListener('touchstart', onTouchStart);
      cardEl.removeEventListener('touchmove', onTouchMove);
      cardEl.removeEventListener('touchend', onTouchEnd);
      cardEl.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [coords.isMobileSheet, onClose]);

  useLayoutEffect(() => {
    if (pendingNotesCursorRef.current !== null && notesRef.current) {
      const p = pendingNotesCursorRef.current;
      pendingNotesCursorRef.current = null;
      notesRef.current.setSelectionRange(p, p);
    }
  }, [node.notes]);

  useEffect(() => {
    if (autoFocusTitle) {
      requestAnimationFrame(() => {
        titleRef.current?.focus();
        titleRef.current?.select();
      });
    }
  }, [autoFocusTitle, node.id]);

  useLayoutEffect(() => {
    const computePosition = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isMobile = vw <= 640;
      if (isMobile) {
        setCoords({
          top: 0,
          left: 8,
          maxHeight: Math.max(320, Math.round(vh * 0.86)),
          origin: 'bottom center',
          isMobileSheet: true,
        });
        return;
      }

      const pad = 12;
      const gap = 10;
      const actualWidth = Math.min(cardWidth, vw - pad * 2);
      const maxUsableHeight = Math.max(320, Math.min(720, vh - pad * 2));
      const measuredH = Math.min(
        maxUsableHeight,
        cardRef.current?.offsetHeight && cardRef.current.offsetHeight > 80
          ? cardRef.current.offsetHeight
          : 480
      );

      const spaceBelow = vh - anchorRect.bottom - gap - pad;
      const spaceAbove = anchorRect.top - gap - pad;

      let top: number;
      let left: number;
      let maxHeight = maxUsableHeight;
      let originY = 'center';

      const desiredCenteredLeft = anchorRect.clickX - actualWidth / 2;
      left = Math.max(pad, Math.min(vw - actualWidth - pad, desiredCenteredLeft));

      if (spaceBelow >= Math.min(430, measuredH)) {
        maxHeight = Math.min(maxUsableHeight, spaceBelow);
        top = anchorRect.bottom + gap;
        originY = 'top';
      } else if (spaceAbove >= Math.min(430, measuredH)) {
        maxHeight = Math.min(maxUsableHeight, spaceAbove);
        top = Math.max(pad, anchorRect.top - gap - Math.min(measuredH, maxHeight));
        originY = 'bottom';
      } else {
        // Middle of viewport: try opening beside the clicked region so the card gets full vertical breathing room
        const spaceRight = vw - anchorRect.right - gap - pad;
        const spaceLeft = anchorRect.left - gap - pad;
        if (spaceRight >= actualWidth) {
          left = anchorRect.right + gap;
        } else if (spaceLeft >= actualWidth) {
          left = anchorRect.left - gap - actualWidth;
        }
        maxHeight = maxUsableHeight;
        const idealTop = (anchorRect.top + anchorRect.bottom) / 2 - measuredH / 2;
        top = Math.max(pad, Math.min(vh - Math.min(measuredH, maxHeight) - pad, idealTop));
        originY = 'center';
      }

      // Hard clamp so footer/header can NEVER extend outside viewport on any screen size
      const effectiveH = Math.min(measuredH, maxHeight);
      top = Math.max(pad, Math.min(vh - effectiveH - pad, top));
      left = Math.max(pad, Math.min(vw - actualWidth - pad, left));

      const relX = Math.max(16, Math.min(actualWidth - 16, anchorRect.clickX - left));

      setCoords({
        top: Math.round(top),
        left: Math.round(left),
        maxHeight: Math.round(maxHeight),
        origin: `${Math.round(relX)}px ${originY}`,
        isMobileSheet: false,
      });
    };

    computePosition();
    const ro = cardRef.current ? new ResizeObserver(() => computePosition()) : null;
    if (ro && cardRef.current) ro.observe(cardRef.current);
    window.addEventListener('resize', computePosition);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', computePosition);
    };
  }, [
    anchorRect,
    cardWidth,
    node.id,
    node.kind,
    node.mode,
    node.children.length,
    showAdvanced,
    showPauseForm,
    editingNumericConfig,
    previewNotes,
  ]);

  const progressDetail = getTaskProgressDetail(node, nowAt);
  const progress = progressDetail.progress;
  const nowRatio = getTaskNowRatio(node, nowAt);
  const overdue = isTaskOverdue(node, nowAt);
  const cycleUrgency =
    node.kind === 'continuous' ? getContinuousCycleUrgency(node, nowAt) : null;
  const gradientBg =
    node.kind === 'continuous'
      ? buildContinuousUrgencyGradient(node, nowAt, nowRatio).background
      : buildUrgencyGradient(node.color, node.urgencyModel, progress / 100, nowRatio);
  const patternCss = getPatternBackgroundCss(node.pattern);
  const theme = COLOR_THEMES[node.color];
  const selectedModelSpec =
    URGENCY_MODELS.find((m) => m.id === node.urgencyModel) ?? URGENCY_MODELS[0];
  const curveRatio = cycleUrgency ? cycleUrgency.cycleRatio : nowRatio;
  const curvePts = buildCurvePolylinePoints(
    node.urgencyModel,
    progress / 100,
    curveRatio,
    112,
    40
  );
  const curveNowPt = getCurvePointAt(
    node.urgencyModel,
    curveRatio,
    progress / 100,
    curveRatio,
    112,
    40
  );

  const numericPace = node.mode === 'numeric' ? getAdaptiveNumericPace(node, nowAt) : null;
  const streakStats = node.kind === 'continuous' ? computeStreakStats(node, nowAt) : null;
  const cycleToday = node.kind === 'continuous' ? getContinuousCycleRange(node, nowAt) : null;
  const upcomingPauses = node.kind === 'continuous' ? getUpcomingPauses(node, nowAt) : [];

  const updateField = <K extends keyof TaskNode>(key: K, value: TaskNode[K]) => {
    onUpdate({ ...node, [key]: value });
  };

  const handleToggleKind = (nextKind: TaskKind) => {
    if (nextKind === node.kind) return;
    if (nextKind === 'continuous') {
      const timeFromStart = node.startAt.slice(11, 16);
      onUpdate({
        ...node,
        kind: 'continuous',
        isMilestone: false,
        indefinite: node.indefinite ?? true,
        dailyTime: node.dailyTime ?? (timeFromStart && timeFromStart !== '00:00' ? timeFromStart : undefined),
        recurrence: node.recurrence ?? { freq: 'daily' },
        completedDates: node.completedDates ?? [],
        endAt: node.endAt <= addHours(node.startAt, 24) ? addDays(node.startAt, 21) : node.endAt,
      });
    } else {
      onUpdate({ ...node, kind: 'deadline' });
    }
  };

  const handleAddChild = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newChildTitle.trim();
    if (!title) return;

    let childStart: string;
    let childEnd: string;

    if (node.kind === 'continuous') {
      const today = nowAt.slice(0, 10);
      const startTime = node.dailyTime || '09:00';
      childStart = `${today}T${startTime}`;
      const candidateEnd = node.dailyEndTime ? `${today}T${node.dailyEndTime}` : addHours(childStart, 1);
      childEnd = candidateEnd > childStart ? candidateEnd : addHours(childStart, 1);
    } else {
      const totalHours = Math.max(2, diffHours(node.startAt, node.endAt));
      const slotCount = Math.max(1, node.children.length + 1);
      const slotHours = Math.max(1, Math.min(24, totalHours / Math.min(slotCount, 4)));
      const idx = node.children.length;
      const offsetH = Math.min(totalHours - slotHours, (idx * totalHours) / (slotCount + 0.5));
      childStart = addHours(node.startAt, Math.max(0, Math.round(offsetH)));
      const rawEnd = addHours(childStart, Math.max(1, Math.round(slotHours)));
      childEnd = rawEnd > node.endAt ? node.endAt : rawEnd;
    }

    const nextChild: TaskNode = {
      id: `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      notes: '',
      color: node.color,
      pattern: node.pattern,
      urgencyModel: 'linear',
      mode: 'checklist',
      kind: 'deadline',
      done: false,
      completedDates: node.kind === 'continuous' ? [] : undefined,
      startAt: childStart,
      endAt: childEnd,
      children: [],
    };

    onUpdate({
      ...node,
      expanded: true,
      children: [...node.children, nextChild],
    });
    setNewChildTitle('');
  };

  const handleUpdateChildTitle = (childId: string, nextTitle: string) => {
    updateField(
      'children',
      node.children.map((c) => (c.id === childId ? { ...c, title: nextTitle } : c))
    );
  };

  const handleNumericAdd = (delta: number) => {
    if (!delta) return;
    const prevVal = node.currentValue ?? 0;
    const nextVal = Math.max(0, prevVal + delta);
    const actualDelta = nextVal - prevVal;
    if (actualDelta === 0) return;
    const nextLogs = [
      { id: `nl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, date: nowAt, delta: actualDelta },
      ...(node.numericLogs ?? []),
    ].slice(0, 20);
    onUpdate({
      ...node,
      currentValue: nextVal,
      numericLogs: nextLogs,
    });
  };

  const handleNumericRemoveLog = (logId: string) => {
    const targetLog = (node.numericLogs ?? []).find((l) => l.id === logId);
    if (!targetLog) return;
    const nextVal = Math.max(0, (node.currentValue ?? 0) - targetLog.delta);
    onUpdate({
      ...node,
      currentValue: nextVal,
      numericLogs: (node.numericLogs ?? []).filter((l) => l.id !== logId),
    });
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTag.replace(/^#/, '').trim().toLowerCase();
    if (!clean) return;
    const current = new Set(node.tags ?? []);
    current.add(clean);
    updateField('tags', Array.from(current));
    setNewTag('');
  };

  const handleAddLink = (e: React.FormEvent) => {
    e.preventDefault();
    const url = newLinkUrl.trim();
    if (!url) return;
    const normalizedUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const label = newLinkLabel.trim() || normalizedUrl.replace(/^https?:\/\//i, '').split('/')[0];
    updateField('links', [
      ...(node.links ?? []),
      { id: `lnk-${Date.now()}`, label, url: normalizedUrl },
    ]);
    setNewLinkLabel('');
    setNewLinkUrl('');
    setShowLinkInput(false);
  };

  const mdBlocks = previewNotes ? parseMarkdownLite(node.notes) : [];
  const otherRootTasks = allRootTasks.filter((t) => t.id !== node.id && !t.archived);

  return (
    <>
      <div
        className={`popover-transparent-clickaway ${coords.isMobileSheet ? 'mobile-sheet-backdrop' : ''}`}
        style={
          coords.isMobileSheet
            ? {
                opacity: sheetClosing ? 0 : Math.max(0.1, 1 - sheetDragY / 340),
                transition: sheetDragging ? 'none' : 'opacity 0.2s ease',
              }
            : undefined
        }
        onClick={onClose}
      />
      <div
        ref={cardRef}
        className={`anchored-popover ${coords.isMobileSheet ? 'is-mobile-sheet' : ''} ${sheetClosing ? 'is-closing' : ''}`}
        role="dialog"
        aria-modal={coords.isMobileSheet ? 'true' : 'false'}
        aria-label={`Editar ${node.title}`}
        style={
          coords.isMobileSheet
            ? {
                transformOrigin: 'bottom center',
                transform: sheetClosing
                  ? 'translateY(100%)'
                  : sheetDragY > 0
                  ? `translateY(${sheetDragY}px)`
                  : undefined,
                transition: sheetDragging ? 'none' : 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : {
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                maxHeight: `${coords.maxHeight}px`,
                transformOrigin: coords.origin,
              }
        }
      >
        <div className="sheet-grabber-row" aria-hidden="true">
          <span className="sheet-grabber-bar" />
        </div>
        {/* Top Action Strip */}
        <div className="anchored-top-actions">
          {parentNode ? (
            <button
              type="button"
              className="anchored-parent-link"
              onClick={() => onSelectNode(parentNode.id, anchorRect)}
            >
              <span
                className="popover-color-dot"
                style={{ backgroundColor: COLOR_THEMES[parentNode.color].swatch }}
              />
              <span>← {parentNode.title}</span>
            </button>
          ) : (
            <div className="anchored-kind-pill-switch">
              <button
                type="button"
                className={node.kind === 'deadline' ? 'active' : ''}
                onClick={() => handleToggleKind('deadline')}
                title="Fazer 1 vez até a data"
              >
                Prazo Único
              </button>
              <button
                type="button"
                className={node.kind === 'continuous' ? 'active' : ''}
                onClick={() => handleToggleKind('continuous')}
                title="Ritmo contínuo / recorrente"
              >
                <Repeat size={10} />
                Contínua
              </button>
            </div>
          )}

          <div className="anchored-top-btns">
            {!parentNode && onMoveOrder && (
              <div className="anchored-order-mini" role="group" aria-label="Ordem vertical">
                <button
                  type="button"
                  className="anchored-icon-mini"
                  onClick={() => onMoveOrder(node.id, 'up')}
                  title="Subir na timeline"
                  aria-label="Subir na timeline"
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  className="anchored-icon-mini"
                  onClick={() => onMoveOrder(node.id, 'down')}
                  title="Descer na timeline"
                  aria-label="Descer na timeline"
                >
                  <ArrowDown size={12} />
                </button>
              </div>
            )}

            <button
              type="button"
              className={`anchored-focus-btn pulse ${isPulsing ? 'active' : ''}`}
              onClick={() => onStartPulse(node.id)}
              title="Iniciar Modo Pulso"
            >
              <Play size={11} />
              <span>{isPulsing ? 'Pulsando' : 'Pulso'}</span>
            </button>

            <button
              type="button"
              className="anchored-focus-btn"
              onClick={() => {
                onClose();
                onFocusNode(node.id);
              }}
              title="Abrir timeline fechada só nesta tarefa"
            >
              <Maximize2 size={11} />
              <span>Focar</span>
            </button>

            <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
              <X size={15} />
            </button>
          </div>
        </div>

        <div ref={scrollBodyRef} className="anchored-scroll-body">
          {/* Notion Title + Leaf Check */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {node.kind === 'deadline' && node.children.length === 0 && node.mode === 'checklist' && (
              <button
                type="button"
                className={`trello-checkbox ${node.done ? 'checked' : ''}`}
                style={
                  node.done
                    ? { backgroundColor: theme.swatch, borderColor: theme.swatch }
                    : undefined
                }
                onClick={() => onToggleDone(node.id)}
                aria-label={node.done ? 'Desmarcar' : 'Concluir'}
              >
                {node.done && <Check size={12} />}
              </button>
            )}
            <input
              ref={titleRef}
              type="text"
              className="notion-title-input"
              value={node.title}
              placeholder="Nome da tarefa..."
              onChange={(e) => updateField('title', e.target.value)}
            />
            {parentNode && (
              <button
                type="button"
                className={`trello-optional-btn ${node.optional ? 'active' : ''}`}
                onClick={() => updateField('optional', !node.optional)}
                title={
                  node.optional
                    ? 'Subtarefa opcional (não bloqueia 100% da tarefa pai). Clique para tornar obrigatória.'
                    : 'Marcar esta subtarefa como opcional (bônus)'
                }
              >
                <Sparkles size={11} />
                <span>{node.optional ? 'Opcional' : 'Obrig.'}</span>
              </button>
            )}
          </div>

          {/* Continuous Check-in & Streak Telemetry */}
          {node.kind === 'continuous' && streakStats && cycleToday && (
            <div className="continuous-cycle-card">
              <div className="continuous-cycle-top">
                <div className="continuous-streak-badges tabular-nums">
                  <span className="streak-pill hot">
                    <Flame size={12} />
                    <strong>{streakStats.currentStreak}d</strong> seq.
                  </span>
                  <span className="streak-pill">Recorde: {streakStats.bestStreak}d</span>
                  <span className="streak-pill">
                    {streakStats.scheduled30dCount > 0 || streakStats.totalCheckins > 0
                      ? `${streakStats.consistency30d}% (30d)`
                      : 'Próx. ciclo'}
                  </span>
                </div>

                <div className="continuous-today-btns">
                  {cycleToday.isPausedToday && cycleToday.activePause ? (
                    <button
                      type="button"
                      className="cycle-checkin-btn"
                      onClick={() => {
                        setShowPauseForm(false);
                        onUpdate(resumeRecurrenceNow(node, nowAt));
                      }}
                      title="Encerrar pausa hoje e voltar ao ritmo normal"
                    >
                      <Play size={11} />
                      <span>Retomar agora</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`cycle-checkin-btn ${cycleToday.isDoneToday ? 'done' : ''}`}
                        style={
                          cycleToday.isDoneToday
                            ? { backgroundColor: theme.swatch, borderColor: theme.swatch, color: '#fff' }
                            : undefined
                        }
                        title={
                          cycleToday.isAdvancedCycle
                            ? cycleToday.isDoneForCycle
                              ? `Ciclo de ${formatShortWeekdayWithDate(cycleToday.targetCycleDate)} concluído adiantado. Clique para desfazer.`
                              : `Marcar o ciclo de ${formatShortWeekdayWithDate(cycleToday.targetCycleDate)} como concluído adiantado`
                            : undefined
                        }
                        onClick={() => onUpdate(toggleCurrentCycleCheckin(node, nowAt))}
                      >
                        <Check size={12} />
                        <span>
                          {cycleToday.isDoneToday
                            ? cycleToday.isAdvancedCycle && cycleToday.isDoneForCycle
                              ? `Feito (${formatShortWeekdayWithDate(cycleToday.targetCycleDate)})`
                              : 'Feito hoje'
                            : cycleToday.isAdvancedCycle
                            ? `Adiantar ${formatShortWeekdayWithDate(cycleToday.targetCycleDate)}`
                            : 'Check-in hoje'}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`cycle-rest-btn ${cycleToday.isRestToday ? 'active' : ''}`}
                        onClick={() => onUpdate(toggleCurrentCycleRestDate(node, nowAt))}
                        title="Marcar dia de folga sem quebrar seu streak"
                      >
                        Folga
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={`cycle-pause-btn ${showPauseForm ? 'active' : ''}`}
                    onClick={() => {
                      if (showPauseForm) setShowPauseForm(false);
                      else openPauseEditor(cycleToday.activePause);
                    }}
                    title="Pausar ou agendar recesso até uma data sem marcar como feita"
                  >
                    <PauseCircle size={12} />
                    <span>{cycleToday.isPausedToday ? 'Editar pausa' : 'Pausar até...'}</span>
                  </button>
                </div>
              </div>

              {cycleToday.isPausedToday && cycleToday.activePause && !showPauseForm && (
                <div className="continuous-pause-banner">
                  <div className="continuous-pause-banner-info">
                    <PauseCircle size={13} />
                    <span>
                      Pausada até{' '}
                      <strong>{formatShortWeekdayWithDate(cycleToday.activePause.resumeDate)}</strong>
                      {cycleToday.activePause.reason ? ` · ${cycleToday.activePause.reason}` : ''}
                    </span>
                  </div>
                  <div className="continuous-pause-banner-actions">
                    <button
                      type="button"
                      className="overdue-chip-btn"
                      onClick={() => openPauseEditor(cycleToday.activePause)}
                    >
                      Alterar
                    </button>
                    <button
                      type="button"
                      className="overdue-chip-btn"
                      onClick={() => onUpdate(removeRecurrencePause(node, cycleToday.activePause!.id))}
                      title="Remover esta pausa completamente"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {showPauseForm && (
                <div className="continuous-pause-editor">
                  <div className="continuous-pause-presets">
                    {[
                      {
                        label: '+1 sem',
                        date: addDays(`${pauseStartDate}T00:00`, 7).slice(0, 10),
                      },
                      {
                        label: '+2 sem',
                        date: addDays(`${pauseStartDate}T00:00`, 14).slice(0, 10),
                      },
                      {
                        label: '+1 mês',
                        date: addDays(`${pauseStartDate}T00:00`, 30).slice(0, 10),
                      },
                      {
                        label: 'Próx. seg',
                        date: getNextWeekdayDate(`${pauseStartDate}T00:00`, 1),
                      },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={`schedule-preset-btn ${
                          pauseResumeDate === preset.date ? 'active' : ''
                        }`}
                        onClick={() => setPauseResumeDate(preset.date)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="continuous-pause-grid">
                    <label className="continuous-pause-field">
                      <span>Volta em</span>
                      <input
                        type="date"
                        className="apple-datetime-input"
                        min={addDays(`${pauseStartDate}T00:00`, 1).slice(0, 10)}
                        value={pauseResumeDate}
                        onChange={(e) => {
                          if (e.target.value) setPauseResumeDate(e.target.value);
                        }}
                      />
                    </label>
                    <label className="continuous-pause-field">
                      <span>A partir de</span>
                      <input
                        type="date"
                        className="apple-datetime-input"
                        value={pauseStartDate}
                        onChange={(e) => {
                          const nextStart = e.target.value;
                          if (!nextStart) return;
                          setPauseStartDate(nextStart);
                          if (pauseResumeDate <= nextStart) {
                            setPauseResumeDate(addDays(`${nextStart}T00:00`, 1).slice(0, 10));
                          }
                        }}
                      />
                    </label>
                  </div>

                  <input
                    type="text"
                    className="apple-small-input"
                    placeholder="Motivo opcional (ex: Férias, Recesso, Viagem...)"
                    maxLength={32}
                    value={pauseReason}
                    onChange={(e) => setPauseReason(e.target.value)}
                  />

                  {pauseResumeDate > pauseStartDate && (
                    <div className="continuous-pause-preview">
                      Sem evento de{' '}
                      <strong>
                        {pauseStartDate.slice(8, 10)}/{pauseStartDate.slice(5, 7)}
                      </strong>{' '}
                      até{' '}
                      <strong>
                        {(() => {
                          const lastOff = addDays(`${pauseResumeDate}T00:00`, -1).slice(0, 10);
                          return `${lastOff.slice(8, 10)}/${lastOff.slice(5, 7)}`;
                        })()}
                      </strong>{' '}
                      · volta em <strong>{formatShortWeekdayWithDate(pauseResumeDate)}</strong> (streak preservado)
                    </div>
                  )}

                  <div className="continuous-pause-actions">
                    <button
                      type="button"
                      className="trello-add-sub-btn"
                      disabled={pauseResumeDate <= pauseStartDate}
                      onClick={() => {
                        if (pauseResumeDate <= pauseStartDate) return;
                        const updated = editingPauseId
                          ? updateRecurrencePause(
                              node,
                              editingPauseId,
                              pauseStartDate,
                              pauseResumeDate,
                              pauseReason
                            )
                          : pauseRecurrenceUntil(
                              node,
                              pauseStartDate,
                              pauseResumeDate,
                              pauseReason
                            );
                        onUpdate(updated);
                        setShowPauseForm(false);
                        setEditingPauseId(null);
                      }}
                    >
                      Confirmar pausa
                    </button>
                    <button
                      type="button"
                      className="overdue-chip-btn"
                      onClick={() => {
                        setShowPauseForm(false);
                        setEditingPauseId(null);
                      }}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {cycleUrgency && (
                <div className={`continuous-priority-pill state-${cycleUrgency.state}`}>
                  <span
                    className="priority-live-dot"
                    style={{
                      backgroundColor:
                        cycleUrgency.state === 'pending_today'
                          ? theme.swatch
                          : cycleUrgency.state === 'done_today'
                          ? 'var(--apple-green)'
                          : 'var(--text-muted)',
                      opacity: cycleUrgency.state === 'pending_today' ? 0.5 + cycleUrgency.urgency * 0.5 : 0.85,
                    }}
                  />
                  <span>{cycleUrgency.label}</span>
                </div>
              )}

              <div className="continuous-recurrence-row">
                <select
                  className="apple-small-select"
                  value={node.recurrence?.freq ?? 'daily'}
                  onChange={(e) =>
                    updateField('recurrence', {
                      ...(node.recurrence ?? {}),
                      freq: e.target.value as RecurrenceFreq,
                      daysOfWeek: node.recurrence?.daysOfWeek ?? [1, 3, 5],
                      interval: node.recurrence?.interval ?? 2,
                      timesPerWeek: node.recurrence?.timesPerWeek ?? 3,
                      dayOfMonth: node.recurrence?.dayOfMonth ?? 1,
                    })
                  }
                >
                  <option value="daily">Todos os dias</option>
                  <option value="weekdays">Dias úteis (Seg–Sex)</option>
                  <option value="weekly_days">Dias da semana</option>
                  <option value="interval">A cada N dias</option>
                  <option value="times_per_week">X vezes por semana</option>
                  <option value="monthly">Mensal (dia fixo)</option>
                </select>

                {node.recurrence?.freq === 'weekly_days' && (
                  <div className="weekday-chip-group">
                    {WEEKDAY_BTNS.map((wb) => {
                      const active = (node.recurrence?.daysOfWeek ?? [1, 3, 5]).includes(wb.d);
                      return (
                        <button
                          key={wb.d}
                          type="button"
                          className={`weekday-mini-btn ${active ? 'active' : ''}`}
                          onClick={() => {
                            const curr = new Set(node.recurrence?.daysOfWeek ?? [1, 3, 5]);
                            if (curr.has(wb.d) && curr.size > 1) curr.delete(wb.d);
                            else curr.add(wb.d);
                            updateField('recurrence', {
                              ...node.recurrence!,
                              daysOfWeek: Array.from(curr).sort(),
                            });
                          }}
                        >
                          {wb.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {node.recurrence?.freq === 'interval' && (
                  <input
                    type="number"
                    min={1}
                    max={90}
                    className="apple-small-input tabular-nums"
                    style={{ width: 64 }}
                    value={node.recurrence.interval ?? 2}
                    onChange={(e) =>
                      updateField('recurrence', {
                        ...node.recurrence!,
                        interval: Math.max(1, Number(e.target.value) || 2),
                      })
                    }
                  />
                )}

                {node.recurrence?.freq === 'times_per_week' && (
                  <input
                    type="number"
                    min={1}
                    max={7}
                    className="apple-small-input tabular-nums"
                    style={{ width: 64 }}
                    value={node.recurrence.timesPerWeek ?? 3}
                    onChange={(e) =>
                      updateField('recurrence', {
                        ...node.recurrence!,
                        timesPerWeek: Math.max(1, Math.min(7, Number(e.target.value) || 3)),
                      })
                    }
                  />
                )}

                {node.recurrence?.freq === 'monthly' && (
                  <input
                    type="number"
                    min={1}
                    max={31}
                    className="apple-small-input tabular-nums"
                    style={{ width: 64 }}
                    value={node.recurrence.dayOfMonth ?? 1}
                    onChange={(e) =>
                      updateField('recurrence', {
                        ...node.recurrence!,
                        dayOfMonth: Math.max(1, Math.min(31, Number(e.target.value) || 1)),
                      })
                    }
                  />
                )}

                <span className="recurrence-summary-label">
                  {formatRecurrenceLabel(node.recurrence)}
                </span>
              </div>

              {upcomingPauses.length > 0 && (
                <div className="continuous-upcoming-pauses">
                  {upcomingPauses.map((p) => (
                    <span key={p.id} className="continuous-pause-chip tabular-nums">
                      <PauseCircle size={11} />
                      <span>
                        Pausa: {p.startDate.slice(8, 10)}/{p.startDate.slice(5, 7)} → volta{' '}
                        {p.resumeDate.slice(8, 10)}/{p.resumeDate.slice(5, 7)}
                        {p.reason ? ` (${p.reason})` : ''}
                      </span>
                      <button
                        type="button"
                        className="continuous-pause-chip-remove"
                        onClick={() => onUpdate(removeRecurrencePause(node, p.id))}
                        aria-label="Remover pausa agendada"
                        title="Remover pausa agendada"
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Guilt-free Overdue Banner */}
          {overdue && (
            <div className="overdue-rescue-banner">
              <span>Prazo encerrado. Reajustar sem culpa:</span>
              <div className="overdue-rescue-actions">
                <button type="button" className="overdue-chip-btn" onClick={() => onRescheduleNode(node.id, 1)}>
                  <CalendarPlus size={11} /> +1d
                </button>
                <button type="button" className="overdue-chip-btn" onClick={() => onRescheduleNode(node.id, 3)}>
                  +3d
                </button>
                <button type="button" className="overdue-chip-btn" onClick={() => onRescheduleNode(node.id, 7)}>
                  +7d
                </button>
              </div>
            </div>
          )}

          {/* Essential Properties: Janela (or Contínua Duração/Horário) & Cor */}
          <div className="notion-props">
            {node.kind === 'continuous' && !parentNode ? (
              <>
                <div className="notion-prop-row">
                  <span className="notion-prop-label">Duração</span>
                  <div className="continuous-schedule-controls">
                    <div className="anchored-kind-pill-switch">
                      <button
                        type="button"
                        className={node.indefinite ? 'active' : ''}
                        onClick={() => updateField('indefinite', true)}
                        title="Repete continuamente sem data final"
                      >
                        ∞ Sem fim
                      </button>
                      <button
                        type="button"
                        className={!node.indefinite ? 'active' : ''}
                        onClick={() =>
                          onUpdate({
                            ...node,
                            indefinite: false,
                            endAt:
                              node.endAt <= addHours(node.startAt, 24)
                                ? addDays(node.startAt, 21)
                                : node.endAt,
                          })
                        }
                        title="Definir uma data final na timeline"
                      >
                        Até data
                      </button>
                    </div>

                    <div className="continuous-dates-row">
                      <input
                        type="date"
                        className="apple-datetime-input"
                        aria-label="Data de início"
                        value={node.startAt.slice(0, 10)}
                        onChange={(e) => {
                          const nextDate = e.target.value;
                          if (!nextDate) return;
                          const timePart = node.dailyTime || node.startAt.slice(11, 16) || '09:00';
                          const nextStart = `${nextDate}T${timePart}`;
                          const nextEnd =
                            node.endAt <= nextStart ? addDays(nextStart, 21) : node.endAt;
                          onUpdate({ ...node, inbox: false, startAt: nextStart, endAt: nextEnd });
                        }}
                      />
                      {node.indefinite ? (
                        <span className="continuous-infinite-pill">Repete continuamente</span>
                      ) : (
                        <>
                          <span className="schedule-arrow">→</span>
                          <input
                            type="date"
                            className="apple-datetime-input"
                            aria-label="Data final"
                            min={node.startAt.slice(0, 10)}
                            value={node.endAt.slice(0, 10)}
                            onChange={(e) => {
                              const nextDate = e.target.value;
                              if (!nextDate) return;
                              const timePart = node.endAt.slice(11, 16) || '23:59';
                              const nextEnd = `${nextDate}T${timePart}`;
                              onUpdate({
                                ...node,
                                inbox: false,
                                endAt: nextEnd < node.startAt ? node.startAt : nextEnd,
                              });
                            }}
                          />
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="notion-prop-row">
                  <span className="notion-prop-label">Horário</span>
                  <div className="continuous-time-row">
                    <input
                      type="time"
                      className="apple-datetime-input"
                      aria-label="Horário diário de início"
                      value={node.dailyTime ?? ''}
                      onChange={(e) => {
                        const t = e.target.value;
                        const nextStart = `${node.startAt.slice(0, 10)}T${t || '09:00'}`;
                        onUpdate({
                          ...node,
                          dailyTime: t || undefined,
                          dailyEndTime: t ? node.dailyEndTime : undefined,
                          startAt: nextStart,
                        });
                      }}
                    />
                    {node.dailyTime ? (
                      <>
                        <span className="schedule-arrow">até</span>
                        <input
                          type="time"
                          className="apple-datetime-input"
                          aria-label="Horário diário de término"
                          value={node.dailyEndTime ?? ''}
                          onChange={(e) =>
                            onUpdate({
                              ...node,
                              dailyEndTime: e.target.value || undefined,
                            })
                          }
                        />
                        <button
                          type="button"
                          className="continuous-time-clear-btn"
                          title="Remover horário fixo"
                          onClick={() =>
                            onUpdate({
                              ...node,
                              dailyTime: undefined,
                              dailyEndTime: undefined,
                            })
                          }
                        >
                          <X size={11} />
                        </button>
                      </>
                    ) : (
                      <span className="continuous-infinite-pill">Sem horário fixo (qualquer hora)</span>
                    )}
                  </div>
                </div>
              </>
            ) : (() => {
              const spanMins = Math.max(15, diffMinutes(node.startAt, node.endAt));
              const startDatePart = node.startAt.slice(0, 10);
              const startTimePart = node.startAt.slice(11, 16) || '09:00';
              const endDatePart = node.endAt.slice(0, 10);
              const endTimePart = node.endAt.slice(11, 16) || '10:00';
              const todayDateStr = nowAt.slice(0, 10);
              const tomorrowDateStr = addDays(`${todayDateStr}T00:00`, 1).slice(0, 10);
              const plus3DateStr = addDays(`${todayDateStr}T00:00`, 3).slice(0, 10);
              const nextMonDateStr = getNextWeekdayDate(nowAt, 1);

              const applyStartAt = (nextStart: string) => {
                if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(nextStart)) return;
                onUpdate({
                  ...node,
                  inbox: false,
                  startAt: nextStart,
                  endAt: addMinutes(nextStart, spanMins),
                });
              };

              const applyEndAt = (nextEnd: string) => {
                if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(nextEnd)) return;
                const minEnd = addMinutes(node.startAt, 15);
                onUpdate({
                  ...node,
                  inbox: false,
                  endAt: nextEnd < minEnd ? minEnd : nextEnd,
                });
              };

              const quickStarts = [
                { label: 'Hoje', date: todayDateStr },
                { label: 'Amanhã', date: tomorrowDateStr },
                { label: '+3d', date: plus3DateStr },
                { label: 'Próx. seg', date: nextMonDateStr },
              ];

              const quickDurations = [
                { label: '30m', mins: 30 },
                { label: '1h', mins: 60 },
                { label: '2h', mins: 120 },
                { label: '3d', mins: 4320 },
                { label: '1 sem', mins: 10080 },
              ];

              const isFullDay =
                startDatePart === endDatePart && startTimePart === '09:00' && endTimePart === '18:00';

              return (
                <div className="notion-prop-row schedule-prop-row">
                  <span className="notion-prop-label">Janela</span>
                  <div className="schedule-card">
                    <div className="schedule-presets-row">
                      {quickStarts.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className={`schedule-preset-btn ${
                            startDatePart === preset.date ? 'active' : ''
                          }`}
                          onClick={() => applyStartAt(`${preset.date}T${startTimePart}`)}
                        >
                          {preset.label}
                        </button>
                      ))}
                      <span className="duration-pill tabular-nums" style={{ marginLeft: 'auto' }}>
                        {formatDurationHuman(node.startAt, node.endAt)}
                      </span>
                    </div>

                    <div className="schedule-dt-grid">
                      <div className="schedule-dt-row">
                        <span className="schedule-dt-label">Início</span>
                        <input
                          type="date"
                          className="apple-datetime-input"
                          aria-label="Data de início"
                          value={startDatePart}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            applyStartAt(`${e.target.value}T${startTimePart}`);
                          }}
                        />
                        <input
                          type="time"
                          className="apple-datetime-input"
                          aria-label="Hora de início"
                          value={startTimePart}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            applyStartAt(`${startDatePart}T${e.target.value}`);
                          }}
                        />
                        <span className="schedule-weekday-tag tabular-nums">
                          {formatDateWithWeekdayPt(node.startAt)}
                        </span>
                      </div>

                      <div className="schedule-dt-row">
                        <span className="schedule-dt-label">Fim</span>
                        <input
                          type="date"
                          className="apple-datetime-input"
                          aria-label="Data de término"
                          min={startDatePart}
                          value={endDatePart}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            applyEndAt(`${e.target.value}T${endTimePart}`);
                          }}
                        />
                        <input
                          type="time"
                          className="apple-datetime-input"
                          aria-label="Hora de término"
                          value={endTimePart}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            applyEndAt(`${endDatePart}T${e.target.value}`);
                          }}
                        />
                        <span className="schedule-weekday-tag tabular-nums">
                          {formatDateWithWeekdayPt(node.endAt)}
                        </span>
                      </div>
                    </div>

                    <div className="schedule-duration-pills">
                      {quickDurations.map((dur) => (
                        <button
                          key={dur.label}
                          type="button"
                          className={`schedule-dur-btn tabular-nums ${
                            spanMins === dur.mins ? 'active' : ''
                          }`}
                          onClick={() =>
                            onUpdate({
                              ...node,
                              inbox: false,
                              endAt: addMinutes(node.startAt, dur.mins),
                            })
                          }
                        >
                          {dur.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`schedule-dur-btn ${isFullDay ? 'active' : ''}`}
                        onClick={() =>
                          onUpdate({
                            ...node,
                            inbox: false,
                            startAt: `${startDatePart}T09:00`,
                            endAt: `${startDatePart}T18:00`,
                          })
                        }
                      >
                        Dia todo
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="notion-prop-row">
              <span className="notion-prop-label">Cor</span>
              <div className="color-dots-row">
                {(Object.keys(COLOR_THEMES) as ColorTheme[]).map((cKey) => {
                  const spec = COLOR_THEMES[cKey];
                  return (
                    <button
                      key={cKey}
                      type="button"
                      className={`apple-color-dot ${node.color === cKey ? 'active' : ''}`}
                      style={{ backgroundColor: spec.swatch }}
                      title={spec.label}
                      aria-label={spec.label}
                      onClick={() => updateField('color', cKey)}
                    />
                  );
                })}
              </div>
            </div>

            {!parentNode && (
              <div className="notion-prop-row">
                <span className="notion-prop-label">Lista</span>
                <div className="popover-list-controls">
                  {!creatingListInline ? (
                    <div className="popover-list-row">
                      <select
                        className="apple-small-select dep-select-full"
                        aria-label="Lista da tarefa"
                        value={getTaskListName(node)}
                        onChange={(e) => {
                          const v = e.target.value;
                          updateField('space', v === DEFAULT_LIST_NAME ? undefined : v);
                        }}
                      >
                        {allLists.map((listName) => (
                          <option key={listName} value={listName}>
                            {listName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="popover-list-add-btn"
                        title="Criar nova lista"
                        aria-label="Criar nova lista"
                        onClick={() => setCreatingListInline(true)}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  ) : (
                    <div className="popover-list-row">
                      <input
                        type="text"
                        className="apple-small-input"
                        style={{ flex: 1, minWidth: 0 }}
                        placeholder="Nome da lista (ex: Vontades)"
                        autoFocus
                        value={inlineListName}
                        onChange={(e) => setInlineListName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const clean = inlineListName.trim();
                            if (!clean) return;
                            onCreateList(clean);
                            updateField('space', clean === DEFAULT_LIST_NAME ? undefined : clean);
                            setInlineListName('');
                            setCreatingListInline(false);
                          } else if (e.key === 'Escape') {
                            setCreatingListInline(false);
                            setInlineListName('');
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="trello-add-sub-btn"
                        disabled={!inlineListName.trim()}
                        onClick={() => {
                          const clean = inlineListName.trim();
                          if (!clean) return;
                          onCreateList(clean);
                          updateField('space', clean === DEFAULT_LIST_NAME ? undefined : clean);
                          setInlineListName('');
                          setCreatingListInline(false);
                        }}
                      >
                        OK
                      </button>
                      <button
                        type="button"
                        className="continuous-time-clear-btn"
                        onClick={() => {
                          setCreatingListInline(false);
                          setInlineListName('');
                        }}
                        aria-label="Cancelar nova lista"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Subtasks / Numeric Section */}
          <div className="card-section">
            <div className="card-section-header">
              <span className="card-section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {node.mode === 'checklist' ? (
                  node.kind === 'continuous' ? (
                    <>
                      <span>
                        {progressDetail.optionalTotal > 0
                          ? `Subtarefas (${progressDetail.requiredDone}/${progressDetail.requiredTotal} obrig. ${
                              cycleToday?.isAdvancedCycle
                                ? `p/ ${formatShortWeekdayWithDate(cycleToday.targetCycleDate)}`
                                : 'hoje'
                            })`
                          : `Subtarefas (${node.children.filter((c) =>
                              isContinuousChildDoneOnDate(c, cycleToday?.targetCycleDate ?? nowAt)
                            ).length}/${node.children.length} ${
                              cycleToday?.isAdvancedCycle
                                ? `p/ ${formatShortWeekdayWithDate(cycleToday.targetCycleDate)}`
                                : 'hoje'
                            })`}
                      </span>
                      <span className="continuous-cycle-sub-badge">Reinicia por ciclo</span>
                    </>
                  ) : progressDetail.optionalTotal > 0 ? (
                    <>
                      <span>
                        Subtarefas ({progressDetail.requiredDone}/{progressDetail.requiredTotal} obrig.)
                      </span>
                      {progressDetail.hasPendingOptionals ? (
                        <span className="optional-count-pill">
                          <Sparkles size={10} />+{progressDetail.optionalRemaining} opt
                        </span>
                      ) : (
                        <span className="optional-count-pill is-complete">
                          ★ {progressDetail.optionalDone}/{progressDetail.optionalTotal} bônus
                        </span>
                      )}
                    </>
                  ) : (
                    `Subtarefas (${node.children.filter((c) => getTaskProgress(c, nowAt) === 100).length}/${node.children.length})`
                  )
                ) : (
                  'Meta numérica'
                )}
              </span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {node.mode === 'checklist' && node.kind === 'deadline' && (
                  <button
                    type="button"
                    className="details-visibility-pill"
                    onClick={() => onSplitBlocks(node.id, 3)}
                    title="Fatiar prazo em 3 blocos iguais"
                  >
                    <Scissors size={11} />
                    <span>Fatiar 3x</span>
                  </button>
                )}

                {node.mode === 'checklist' && (
                  <button
                    type="button"
                    className="details-visibility-pill"
                    onClick={() => updateField('expanded', !node.expanded)}
                  >
                    {node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>{node.expanded ? 'Details abertos' : 'Recolhido'}</span>
                  </button>
                )}

                <div className="mode-mini-switch">
                  <button
                    type="button"
                    className={node.mode === 'checklist' ? 'active' : ''}
                    onClick={() => updateField('mode', 'checklist')}
                  >
                    Etapas
                  </button>
                  <button
                    type="button"
                    className={node.mode === 'numeric' ? 'active' : ''}
                    onClick={() => {
                      setEditingNumericConfig(true);
                      onUpdate({
                        ...node,
                        mode: 'numeric',
                        targetValue: node.targetValue ?? 100,
                        currentValue: node.currentValue ?? 0,
                        unit: node.unit ?? 'un',
                      });
                    }}
                  >
                    Numérica
                  </button>
                </div>
              </div>
            </div>

            {node.mode === 'checklist' ? (
              <div className="trello-checklist">
                {progressDetail.allRequiredDone &&
                  progressDetail.optionalTotal > 0 &&
                  (progressDetail.hasPendingOptionals ? (
                    <div className="optional-smart-banner">
                      <div className="optional-smart-banner-title">
                        <Check size={12} />
                        <span>Meta obrigatória concluída (100%)</span>
                      </div>
                      <div className="optional-smart-banner-sub">
                        Ainda disponíveis se quiser ir além (+{progressDetail.optionalRemaining}):{' '}
                        <strong>
                          {progressDetail.pendingOptionalTitles.slice(0, 3).join(', ')}
                          {progressDetail.pendingOptionalTitles.length > 3
                            ? ` e +${progressDetail.pendingOptionalTitles.length - 3}`
                            : ''}
                        </strong>
                      </div>
                    </div>
                  ) : (
                    <div className="optional-smart-banner is-complete">
                      <div className="optional-smart-banner-title">
                        <Sparkles size={12} />
                        <span>
                          100% + Bônus Completo ({progressDetail.optionalDone}/
                          {progressDetail.optionalTotal} opcionais)
                        </span>
                      </div>
                    </div>
                  ))}

                {node.children.map((child) => {
                  const cProg = getTaskProgress(child, nowAt);
                  const cDone =
                    node.kind === 'continuous'
                      ? isContinuousChildDoneOnDate(child, cycleToday?.targetCycleDate ?? nowAt)
                      : child.children.length > 0
                      ? cProg === 100
                      : child.done;
                  return (
                    <div
                      key={child.id}
                      className={`trello-check-row ${cDone ? 'done' : ''} ${
                        child.optional ? 'is-optional' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className={`trello-checkbox ${cDone ? 'checked' : ''}`}
                        style={
                          cDone
                            ? { backgroundColor: theme.swatch, borderColor: theme.swatch }
                            : undefined
                        }
                        onClick={() => onToggleDone(child.id)}
                        aria-label={cDone ? `Desmarcar ${child.title}` : `Concluir ${child.title}`}
                      >
                        {cDone && <Check size={12} />}
                      </button>

                      <input
                        type="text"
                        className="trello-child-title-input"
                        value={child.title}
                        placeholder="Nome da subtarefa..."
                        onChange={(e) => handleUpdateChildTitle(child.id, e.target.value)}
                      />

                      {child.isMilestone && (
                        <Diamond size={11} className="trello-child-milestone-dot" aria-label="Marco" />
                      )}

                      {child.children.length > 0 && (
                        <span className="trello-child-count tabular-nums">
                          {cProg}% · {child.children.length}
                        </span>
                      )}

                      <button
                        type="button"
                        className={`trello-optional-btn ${child.optional ? 'active' : ''}`}
                        onClick={() =>
                          updateField(
                            'children',
                            node.children.map((c) =>
                              c.id === child.id ? { ...c, optional: !c.optional } : c
                            )
                          )
                        }
                        title={
                          child.optional
                            ? 'Subtarefa opcional (bônus). Clique para tornar obrigatória.'
                            : 'Marcar como opcional (não bloqueia 100%)'
                        }
                        aria-label={
                          child.optional
                            ? `Tornar ${child.title} obrigatória`
                            : `Marcar ${child.title} como opcional`
                        }
                      >
                        <Sparkles size={10} />
                        <span>{child.optional ? 'Opc.' : 'Obrig.'}</span>
                      </button>

                      <button
                        type="button"
                        className="trello-child-detail-btn"
                        onClick={() => onSelectNode(child.id, anchorRect)}
                        title="Abrir detalhes, data e marco"
                        aria-label={`Abrir detalhes de ${child.title}`}
                      >
                        <ChevronRight size={13} />
                      </button>

                      <button
                        type="button"
                        className="trello-check-del"
                        aria-label={`Remover ${child.title}`}
                        onClick={() =>
                          updateField(
                            'children',
                            node.children.filter((c) => c.id !== child.id)
                          )
                        }
                      >
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}

                <form className="trello-add-sub-form" onSubmit={handleAddChild}>
                  <Plus size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  <input
                    type="text"
                    className="trello-add-sub-input"
                    placeholder="Adicionar mini-tarefa na timeline..."
                    value={newChildTitle}
                    onChange={(e) => setNewChildTitle(e.target.value)}
                  />
                  {newChildTitle.trim() && (
                    <button type="submit" className="trello-add-sub-btn">
                      Add
                    </button>
                  )}
                </form>
              </div>
            ) : (() => {
              const targetVal = node.targetValue ?? 100;
              const currentVal = node.currentValue ?? 0;
              const { dailyStep, quickSteps } = getSmartNumericSteps(
                targetVal,
                numericPace?.perDay ?? 1
              );

              return (
                <div className="numeric-editor-box">
                  {/* A. Visual Progress Summary */}
                  <div className="numeric-hero-card">
                    <div className="numeric-hero-top">
                      <div className="numeric-hero-numbers tabular-nums">
                        <strong className="numeric-hero-value">
                          {formatNumericValue(currentVal, node.unit)}
                        </strong>
                        <span className="numeric-hero-target">
                          de {formatNumericValue(targetVal, node.unit)}
                        </span>
                      </div>

                      <div className="numeric-hero-right">
                        <span
                          className="numeric-hero-pct tabular-nums"
                          style={{ color: theme.swatch }}
                        >
                          {progress}%
                        </span>
                        <button
                          type="button"
                          className={`details-visibility-pill ${editingNumericConfig ? 'active' : ''}`}
                          onClick={() => setEditingNumericConfig((v) => !v)}
                        >
                          {editingNumericConfig ? 'Ocultar meta' : 'Editar meta'}
                        </button>
                      </div>
                    </div>

                    <div className="numeric-progress-track">
                      <div
                        className="numeric-progress-fill"
                        style={{
                          width: `${Math.min(100, progress)}%`,
                          backgroundColor: theme.swatch,
                        }}
                      />
                    </div>

                    {numericPace && (
                      <div className="numeric-pace-caption tabular-nums">
                        {numericPace.remaining > 0 ? (
                          <span>
                            Faltam{' '}
                            <strong>{formatNumericValue(numericPace.remaining, node.unit)}</strong> ·
                            ritmo ideal:{' '}
                            <strong>{formatNumericValue(numericPace.perDay, node.unit)}/dia</strong>{' '}
                            ({numericPace.daysLeft}d)
                          </span>
                        ) : (
                          <span style={{ color: 'var(--apple-green)', fontWeight: 600 }}>
                            ✓ Meta concluída!
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* B. 1-Click Action Row + Explicit Form */}
                  <div className="numeric-actions-stack">
                    <div className="numeric-quick-row">
                      {numericPace && numericPace.remaining > 0 && (
                        <button
                          type="button"
                          className="numeric-daily-cta tabular-nums"
                          style={{
                            borderColor: `rgba(${theme.highlightRgb.join(',')}, 0.55)`,
                            background: `rgba(${theme.rgb.join(',')}, 0.24)`,
                          }}
                          onClick={() => handleNumericAdd(dailyStep)}
                          title="Registrar avanço sugerido para hoje"
                        >
                          <Plus size={12} />
                          <span>{formatNumericValue(dailyStep, node.unit)} (hoje)</span>
                        </button>
                      )}

                      {quickSteps.map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          className="numeric-inc-btn tabular-nums"
                          onClick={() => handleNumericAdd(amt)}
                        >
                          +{amt}
                        </button>
                      ))}
                    </div>

                    <form
                      className="numeric-custom-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const v = Number(customIncrement);
                        if (v > 0) {
                          handleNumericAdd(v);
                          setCustomIncrement('');
                        }
                      }}
                    >
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="Outro valor..."
                        className="numeric-custom-input wide tabular-nums"
                        value={customIncrement}
                        onChange={(e) => setCustomIncrement(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="numeric-submit-btn"
                        disabled={!customIncrement || Number(customIncrement) <= 0}
                      >
                        + Somar
                      </button>
                      <button
                        type="button"
                        className="numeric-sub-btn tabular-nums"
                        title={
                          customIncrement && Number(customIncrement) > 0
                            ? `Subtrair ${customIncrement}`
                            : `Subtrair ${quickSteps[0]}`
                        }
                        onClick={() => {
                          const v = Number(customIncrement);
                          if (v > 0) {
                            handleNumericAdd(-v);
                            setCustomIncrement('');
                          } else {
                            handleNumericAdd(-quickSteps[0]);
                          }
                        }}
                      >
                        −{customIncrement && Number(customIncrement) > 0 ? customIncrement : quickSteps[0]}
                      </button>
                    </form>
                  </div>

                  {/* C. Collapsible Goal Setup */}
                  {editingNumericConfig && (
                    <div className="numeric-config-panel">
                      <div className="numeric-inputs-grid">
                        <label className="numeric-field">
                          <span>Meta total</span>
                          <input
                            type="number"
                            min="1"
                            step="any"
                            className="apple-small-input tabular-nums"
                            value={node.targetValue ?? 100}
                            onChange={(e) =>
                              updateField('targetValue', Math.max(1, Number(e.target.value) || 1))
                            }
                          />
                        </label>
                        <label className="numeric-field">
                          <span>Valor atual</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            className="apple-small-input tabular-nums"
                            value={node.currentValue ?? 0}
                            onChange={(e) =>
                              updateField('currentValue', Math.max(0, Number(e.target.value) || 0))
                            }
                          />
                        </label>
                        <label className="numeric-field">
                          <span>Unidade</span>
                          <input
                            type="text"
                            className="apple-small-input"
                            value={node.unit ?? ''}
                            placeholder="R$, páginas..."
                            onChange={(e) => updateField('unit', e.target.value)}
                          />
                        </label>
                      </div>

                      <div className="numeric-unit-presets">
                        {NUMERIC_UNIT_PRESETS.map((presetUnit) => (
                          <button
                            key={presetUnit}
                            type="button"
                            className={`numeric-unit-chip ${(node.unit ?? '') === presetUnit ? 'active' : ''}`}
                            onClick={() => updateField('unit', presetUnit)}
                          >
                            {presetUnit}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* D. Undoable Recent Logs */}
                  {(node.numericLogs ?? []).length > 0 && (
                    <div className="numeric-logs-list">
                      {(node.numericLogs ?? []).slice(0, 4).map((l) => (
                        <div key={l.id} className="numeric-log-item tabular-nums">
                          <span className={l.delta < 0 ? 'neg' : 'pos'}>
                            {l.delta >= 0
                              ? `+${formatNumericValue(l.delta, node.unit)}`
                              : `−${formatNumericValue(Math.abs(l.delta), node.unit)}`}
                          </span>
                          <span className="numeric-log-date">{l.date.slice(5, 16).replace('T', ' ')}</span>
                          <button
                            type="button"
                            className="numeric-log-undo"
                            title="Desfazer este registro"
                            aria-label="Desfazer registro"
                            onClick={() => handleNumericRemoveLog(l.id)}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Markdown Notes (supports [] checklists, headings, bold, code, links) */}
          <div className="card-section">
            <div className="card-section-header">
              <span className="card-section-title">Notas</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <button
                  type="button"
                  className="details-visibility-pill"
                  title="Inserir item de checklist []"
                  onClick={() => {
                    const base = node.notes || '';
                    const nextNotes = base.trim()
                      ? `${base.replace(/\n+$/, '')}\n[] `
                      : '[] ';
                    updateField('notes', nextNotes);
                    setPreviewNotes(false);
                  }}
                >
                  <Plus size={11} />
                  <span>Checklist []</span>
                </button>
                <button
                  type="button"
                  className="details-visibility-pill"
                  onClick={() => setPreviewNotes((v) => !v)}
                >
                  {previewNotes ? <Pencil size={11} /> : <Eye size={11} />}
                  <span>{previewNotes ? 'Editar' : 'Visualizar'}</span>
                </button>
              </div>
            </div>
            {previewNotes ? (
              <div className="markdown-preview-box">
                {mdBlocks.length === 0 || !node.notes.trim() ? (
                  <span style={{ color: 'var(--text-muted)' }}>Sem notas ainda.</span>
                ) : (
                  mdBlocks.map((b, i) =>
                    b.kind === 'check' ? (
                      <label key={i} className={`md-check-line ${b.checked ? 'done' : ''}`}>
                        <button
                          type="button"
                          className={`md-check-box ${b.checked ? 'checked' : ''}`}
                          style={
                            b.checked
                              ? { backgroundColor: theme.swatch, borderColor: theme.swatch }
                              : undefined
                          }
                          aria-label={b.checked ? 'Desmarcar item' : 'Marcar item'}
                          onClick={() =>
                            updateField('notes', toggleMarkdownCheckLine(node.notes, b.lineIndex))
                          }
                        >
                          {b.checked && <Check size={10} />}
                        </button>
                        <span className="md-check-text">
                          {b.segments.map((seg, j) =>
                            seg.href ? (
                              <a key={j} href={seg.href} target="_blank" rel="noreferrer">
                                {seg.text}
                              </a>
                            ) : seg.code ? (
                              <code key={j}>{seg.text}</code>
                            ) : seg.bold ? (
                              <strong key={j}>{seg.text}</strong>
                            ) : (
                              <span key={j}>{seg.text}</span>
                            )
                          )}
                        </span>
                      </label>
                    ) : (
                      <div key={i} className={`md-line md-${b.kind}`}>
                        {b.segments.map((seg, j) =>
                          seg.href ? (
                            <a key={j} href={seg.href} target="_blank" rel="noreferrer">
                              {seg.text}
                            </a>
                          ) : seg.code ? (
                            <code key={j}>{seg.text}</code>
                          ) : seg.bold ? (
                            <strong key={j}>{seg.text}</strong>
                          ) : (
                            <span key={j}>{seg.text}</span>
                          )
                        )}
                      </div>
                    )
                  )
                )}
              </div>
            ) : (
              <textarea
                ref={notesRef}
                rows={3}
                className="notion-notes-area"
                placeholder="Suporta [] checklist, # Título, **negrito**, `código`, [link](url)..."
                value={node.notes}
                onChange={(e) => {
                  const raw = e.target.value;
                  const guard = lastChecklistEnterRef.current;
                  if (guard && Date.now() - guard.ts < 120) {
                    lastChecklistEnterRef.current = null;
                    if (
                      raw ===
                      `${guard.expectedVal.slice(0, guard.pos)}\n${guard.expectedVal.slice(guard.pos)}`
                    ) {
                      pendingNotesCursorRef.current = guard.pos;
                      updateField('notes', guard.expectedVal);
                      return;
                    }
                  }
                  updateField('notes', raw);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    const ta = e.currentTarget;
                    const pos = ta.selectionStart ?? 0;
                    const endPos = ta.selectionEnd ?? pos;
                    const val = ta.value;
                    const lineStart = val.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
                    const currentLine = val.slice(lineStart, pos);
                    const chk = currentLine.match(/^(\s*(?:[-*]\s+)?)\[(?:\s*|[xX])\]\s*(.*)$/);
                    if (chk) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!chk[2].trim()) {
                        const nextVal = `${val.slice(0, lineStart)}${val.slice(endPos)}`;
                        pendingNotesCursorRef.current = lineStart;
                        lastChecklistEnterRef.current = { expectedVal: nextVal, pos: lineStart, ts: Date.now() };
                        updateField('notes', nextVal);
                      } else {
                        const prefix = `${chk[1]}[] `;
                        const nextVal = `${val.slice(0, pos)}\n${prefix}${val.slice(endPos)}`;
                        const nextPos = pos + 1 + prefix.length;
                        pendingNotesCursorRef.current = nextPos;
                        lastChecklistEnterRef.current = { expectedVal: nextVal, pos: nextPos, ts: Date.now() };
                        updateField('notes', nextVal);
                      }
                    }
                  }
                }}
              />
            )}
          </div>

          {/* Progressive Disclosure: Avançado (Curva, Padrão, Meta, Tags, Links & Ações) */}
          <button
            type="button"
            className="advanced-toggle-btn"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <span>Avançado (curva, padrão, tags, links, ações)</span>
            <ChevronRight size={13} className={`adv-chevron ${showAdvanced ? 'open' : ''}`} />
          </button>

          {showAdvanced && (
            <div className="advanced-section-body popover-adv">
              {/* Live Preview Bar */}
              <div
                className="card-preview-bar"
                style={{
                  background: gradientBg,
                  borderColor: `rgba(${theme.highlightRgb.join(',')}, 0.34)`,
                }}
              >
                <div
                  className={`bar-pattern-fill ${node.pattern === 'solid' ? 'is-solid' : ''} ${
                    progress > 0 ? 'has-progress' : ''
                  }`}
                  style={{ width: `${progress}%` }}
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
                  {progress > 0 && progress < 100 && <div className="bar-progress-seam" />}
                </div>
                <span className="card-preview-name">{node.title || 'Sem título'}</span>
                <span className="card-preview-pct tabular-nums">
                  {progressDetail.allRequiredDone && progressDetail.hasPendingOptionals
                    ? `${progress}% · +${progressDetail.optionalRemaining} opt`
                    : `${progress}%`}
                </span>
              </div>

              <div className="notion-props">
                {/* Priority + Status */}
                <div className="notion-prop-row">
                  <span className="notion-prop-label">Meta</span>
                  <div className="meta-trio-row">
                    <select
                      className="apple-small-select"
                      value={node.priority ?? 3}
                      onChange={(e) => updateField('priority', Number(e.target.value) as TaskPriority)}
                    >
                      {PRIORITY_SPECS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.short} · {p.label}
                        </option>
                      ))}
                    </select>
                    <select
                      className="apple-small-select"
                      value={node.status ?? 'todo'}
                      onChange={(e) => updateField('status', e.target.value as TaskStatus)}
                    >
                      {STATUS_SPECS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Tags */}
                <div className="notion-prop-row">
                  <span className="notion-prop-label">Tags</span>
                  <div className="tags-editor-wrap">
                    {(node.tags ?? []).map((t) => (
                      <span key={t} className="tag-pill">
                        #{t}
                        <button
                          type="button"
                          onClick={() =>
                            updateField(
                              'tags',
                              (node.tags ?? []).filter((x) => x !== t)
                            )
                          }
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                    <form onSubmit={handleAddTag} style={{ display: 'inline-flex' }}>
                      <input
                        type="text"
                        className="tag-inline-input"
                        placeholder="+ tag"
                        value={newTag}
                        onChange={(e) => setNewTag(e.target.value)}
                      />
                    </form>
                  </div>
                </div>

                {/* Energy + Trigger */}
                <div className="notion-prop-row">
                  <span className="notion-prop-label">Energia</span>
                  <div className="energy-trigger-stack">
                    <div className="energy-pills-row">
                      {ENERGY_SPECS.map((spec) => (
                        <button
                          key={spec.id}
                          type="button"
                          className={`energy-pill ${(node.energy ?? 'medium') === spec.id ? 'active' : ''}`}
                          onClick={() => updateField('energy', spec.id as EnergyLevel)}
                          title={spec.description}
                        >
                          {spec.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      className="trigger-inline-input"
                      placeholder="Gatilho de 2 min (ex: Abrir editor às 14h)"
                      value={node.trigger ?? ''}
                      onChange={(e) => updateField('trigger', e.target.value)}
                    />
                  </div>
                </div>

                {/* Estimate vs Actual + Reminder */}
                <div className="notion-prop-row">
                  <span className="notion-prop-label">Tempo</span>
                  <div className="time-calibration-row">
                    <label className="time-est-label">
                      <span>Est. (min)</span>
                      <input
                        type="number"
                        min={0}
                        className="apple-small-input tabular-nums"
                        style={{ width: 64 }}
                        value={node.estimatedMinutes ?? ''}
                        placeholder="60"
                        onChange={(e) =>
                          updateField(
                            'estimatedMinutes',
                            e.target.value ? Math.max(0, Number(e.target.value)) : undefined
                          )
                        }
                      />
                    </label>
                    <span className="time-actual-pill tabular-nums">
                      Real: {formatFocusedDuration(node.focusedMinutes)}
                    </span>
                    <select
                      className="apple-small-select"
                      value={node.reminder?.offsetMinutes ?? -1}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        updateField('reminder', v >= 0 ? { offsetMinutes: v } : undefined);
                      }}
                    >
                      <option value={-1}>Sem lembrete</option>
                      <option value={0}>Na hora</option>
                      <option value={15}>15m antes</option>
                      <option value={60}>1h antes</option>
                      <option value={1440}>1d antes</option>
                    </select>
                  </div>
                </div>

                {/* Dependency */}
                {!parentNode && otherRootTasks.length > 0 && (
                  <div className="notion-prop-row">
                    <span className="notion-prop-label">Depende</span>
                    <select
                      className="apple-small-select dep-select-full"
                      value={node.dependsOn?.[0] ?? ''}
                      onChange={(e) =>
                        updateField('dependsOn', e.target.value ? [e.target.value] : [])
                      }
                    >
                      <option value="">Sem bloqueio</option>
                      {otherRootTasks.map((other) => (
                        <option key={other.id} value={other.id}>
                          Após: {other.title.length > 42 ? `${other.title.slice(0, 40)}…` : other.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Pattern */}
                <div className="notion-prop-row">
                  <span className="notion-prop-label">Padrão</span>
                  <div className="pattern-picker-row">
                    {PATTERN_STYLES.map((p) => {
                      const pCss = getPatternBackgroundCss(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`pattern-chip-btn ${node.pattern === p.id ? 'active' : ''}`}
                          onClick={() => updateField('pattern', p.id as PatternStyle)}
                        >
                          <span
                            className="pattern-swatch"
                            style={{
                              backgroundColor: `rgba(${theme.rgb.join(',')}, 0.52)`,
                              backgroundImage: pCss.backgroundImage,
                              backgroundSize: pCss.backgroundSize,
                            }}
                          />
                          <span>{p.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Urgency Curve */}
                <div className="notion-prop-row align-top">
                  <span className="notion-prop-label" style={{ paddingTop: 5 }}>
                    Curva
                  </span>
                  <div className="urgency-model-panel">
                    <div className="urgency-pills-wrap">
                      {URGENCY_MODELS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`urgency-model-pill ${node.urgencyModel === m.id ? 'active' : ''}`}
                          onClick={() => updateField('urgencyModel', m.id as UrgencyModel)}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>

                    <div className="urgency-curve-box">
                      <svg
                        width="112"
                        height="40"
                        viewBox="0 0 112 40"
                        className="urgency-curve-svg"
                        aria-hidden="true"
                      >
                        <line x1="4" y1="35" x2="108" y2="35" stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
                        <polyline
                          fill="none"
                          stroke={theme.swatch}
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={curvePts}
                        />
                        <line
                          x1={curveNowPt.x}
                          y1="4"
                          x2={curveNowPt.x}
                          y2="36"
                          stroke="rgba(255, 69, 58, 0.55)"
                          strokeWidth="1"
                          strokeDasharray="2 2"
                        />
                        <circle cx={curveNowPt.x} cy={curveNowPt.y} r="3" fill="#ffffff" stroke={theme.swatch} strokeWidth="1.5" />
                      </svg>
                      <div className="urgency-curve-meta">
                        <div className="urgency-science-title">{selectedModelSpec.science}</div>
                        <div className="urgency-science-desc">
                          {node.kind === 'continuous'
                            ? 'Em tarefas contínuas, a curva controla como a prioridade sobe ao longo de cada ciclo diário.'
                            : selectedModelSpec.description}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Links */}
              <div className="card-section" style={{ paddingTop: 8 }}>
                <div className="card-section-header">
                  <span className="card-section-title">Links ({(node.links ?? []).length})</span>
                  <button
                    type="button"
                    className="details-visibility-pill"
                    onClick={() => setShowLinkInput((v) => !v)}
                  >
                    <Link2 size={11} />
                    <span>+ Link</span>
                  </button>
                </div>
                {(node.links ?? []).length > 0 && (
                  <div className="links-chip-list">
                    {(node.links ?? []).map((lnk) => (
                      <div key={lnk.id} className="link-chip-item">
                        <a href={lnk.url} target="_blank" rel="noreferrer">
                          <ExternalLink size={11} />
                          <span>{lnk.label}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            updateField(
                              'links',
                              (node.links ?? []).filter((x) => x.id !== lnk.id)
                            )
                          }
                        >
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {showLinkInput && (
                  <form onSubmit={handleAddLink} className="link-add-form">
                    <input
                      type="text"
                      className="apple-small-input"
                      placeholder="Rótulo"
                      value={newLinkLabel}
                      onChange={(e) => setNewLinkLabel(e.target.value)}
                    />
                    <input
                      type="text"
                      className="apple-small-input"
                      placeholder="https://..."
                      value={newLinkUrl}
                      onChange={(e) => setNewLinkUrl(e.target.value)}
                    />
                    <button type="submit" className="trello-add-sub-btn">OK</button>
                  </form>
                )}
              </div>

              {/* Quick Utility Actions */}
              <div className="popover-utility-row">
                {!parentNode && (
                  <>
                    <button
                      type="button"
                      className={`details-visibility-pill ${node.pinned ? 'active' : ''}`}
                      onClick={() => updateField('pinned', !node.pinned)}
                    >
                      <Pin size={11} /> {node.pinned ? 'Fixada' : 'Fixar'}
                    </button>
                    <button
                      type="button"
                      className={`details-visibility-pill ${node.soloRow ? 'active' : ''}`}
                      title={
                        node.soloRow || node.laneGroupId
                          ? 'Voltar a empacotar automaticamente na timeline'
                          : 'Reservar uma linha exclusiva só para esta tarefa'
                      }
                      onClick={() =>
                        onUpdate({
                          ...node,
                          laneGroupId: undefined,
                          soloRow: !node.soloRow,
                        })
                      }
                    >
                      <Layers size={11} /> {node.soloRow ? 'Auto-linha' : 'Linha própria'}
                    </button>
                  </>
                )}
                {node.kind === 'deadline' && (
                  <button
                    type="button"
                    className={`details-visibility-pill ${node.isMilestone ? 'active' : ''}`}
                    onClick={() => updateField('isMilestone', !node.isMilestone)}
                  >
                    <Diamond size={11} /> Marco
                  </button>
                )}
                <button type="button" className="details-visibility-pill" onClick={() => onDuplicate(node.id)}>
                  <Copy size={11} /> Duplicar
                </button>
                {!parentNode && (
                  <button type="button" className="details-visibility-pill" onClick={() => onSaveTemplate(node)}>
                    <Sparkles size={11} /> Template
                  </button>
                )}
                <button
                  type="button"
                  className="details-visibility-pill"
                  onClick={() => {
                    updateField('archived', true);
                    onClose();
                  }}
                >
                  <Archive size={11} /> Arquivar
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="card-footer">
          <button type="button" className="card-delete-btn" onClick={() => onDelete(node.id)}>
            <Trash2 size={14} />
            <span>Excluir</span>
          </button>
          <button type="button" className="card-done-btn" onClick={onClose}>
            Pronto
          </button>
        </div>
      </div>
    </>
  );
}
