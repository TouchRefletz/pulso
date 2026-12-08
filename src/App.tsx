import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Minimize2, RotateCcw, X } from 'lucide-react';
import {
  type AmbientSound,
  type AnchorRect,
  type AppView,
  DEFAULT_LIST_NAME,
  type EnergyLevel,
  type GroupByMode,
  type HistorySnapshot,
  type PulseSession,
  type PulseTimerMode,
  type RoutineZone,
  type SavedView,
  type SortByMode,
  type TaskKind,
  type TaskNode,
  type TaskTemplate,
  type ThemeMode,
  getTaskListName,
} from './types';
import {
  DEFAULT_ROUTINE_ZONES,
  DEFAULT_SAVED_VIEWS,
  createSeedTasks,
  createSeedTemplates,
} from './data/seedTasks';
import {
  addDays,
  addHours,
  diffMinutes,
  formatMonthYear,
  nowLocalDateTime,
  parseLocalDateTime,
  startOfLocalDay,
  toLocalDateTime,
  toLocalISODate,
} from './utils/time';
import { COLOR_THEMES, getTaskProgress, isTaskOverdue, sortTasksList } from './utils/models';
import { toggleContinuousChildCheckin } from './utils/recurrence';
import {
  addChildToNode,
  cascadeDependentNodes,
  clampRange,
  deleteNodeById,
  duplicateNodeSubtree,
  expandAncestorsOf,
  findNodeById,
  findNodePath,
  findNextFreeSlot,
  instantiateTemplate,
  migrateTasksToV5,
  shiftNodeSubtree,
  splitNodeIntoBlocks,
  syncAncestorBounds,
  toggleNodeDoneSmart,
  updateNodeById,
} from './utils/tree';
import {
  type UndoRedoStack,
  loadLocalSnapshots,
  pushHistoryState,
  saveLocalSnapshot,
} from './utils/history';
import {
  type GitHubSyncConfig,
  type PulsoCloudSnapshot,
  connectAndResolveGist,
  getLocalUpdatedAt,
  loadGitHubSyncConfig,
  pullSnapshotFromGist,
  pushSnapshotToGist,
  saveGitHubSyncConfig,
  stampLocalUpdatedAt,
} from './utils/githubSync';
import { TopBar, ZOOM_MAX, ZOOM_MIN } from './components/TopBar';
import { TimelineCanvas } from './components/TimelineCanvas';
import { AnchoredPopover } from './components/AnchoredPopover';
import { ContextMenu } from './components/ContextMenu';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { InboxDrawer } from './components/InboxDrawer';
import { ImportModal, type ImportTab } from './components/ImportModal';
import { PulseSessionDock } from './components/PulseSessionDock';
import { CommandPalette } from './components/CommandPalette';
import { EisenhowerView } from './components/views/EisenhowerView';
import { KanbanView } from './components/views/KanbanView';
import { CalendarView } from './components/views/CalendarView';
import { HabitsView } from './components/views/HabitsView';
import { StatsModal } from './components/StatsModal';
import { WeeklyReviewModal } from './components/WeeklyReviewModal';
import { SettingsModal, ShortcutsModal, TemplatesModal } from './components/StudioModals';

const STORAGE_KEY = 'pulso_timeline_v5';
const LEGACY_KEY = 'pulso_timeline_v4';
const TEMPLATES_KEY = 'pulso_templates_v1';
const SAVED_VIEWS_KEY = 'pulso_saved_views_v1';
const THEME_KEY = 'pulso_theme_v1';
const LISTS_KEY = 'pulso_lists_v1';
const HIDE_COMPLETED_KEY = 'pulso_hide_completed_v1';
const DAILY_GOAL_KEY = 'pulso_daily_goal_v1';
const DAILY_FOCUS_KEY = 'pulso_daily_focus_v1';
const INITIAL_PAST_DAYS = 30;
const INITIAL_FUTURE_DAYS = 90;
const HORIZON_CHUNK_DAYS = 60;

const MODE_DURATIONS_SEC: Record<PulseTimerMode, number> = {
  pomodoro: 25 * 60,
  deep: 50 * 60,
  flow: 0,
  break: 5 * 60,
};

const THEME_CYCLE: ThemeMode[] = ['obsidian', 'graphite', 'oled', 'light'];

function loadTasks(): TaskNode[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return migrateTasksToV5(parsed as TaskNode[]);
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy !== null) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return migrateTasksToV5(parsed as TaskNode[]);
      }
    }
  } catch {
    // ignore
  }
  return createSeedTasks(new Date());
}

function loadTemplates(): TaskTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as TaskTemplate[];
    }
  } catch {
    // ignore
  }
  return createSeedTemplates(new Date());
}

function loadSavedViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(SAVED_VIEWS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as SavedView[];
    }
  } catch {
    // ignore
  }
  return DEFAULT_SAVED_VIEWS;
}

function loadTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_KEY) as ThemeMode | null;
    if (raw && THEME_CYCLE.includes(raw)) return raw;
  } catch {
    // ignore
  }
  return 'obsidian';
}

function loadCustomLists(): string[] {
  try {
    const raw = localStorage.getItem(LISTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function loadDailyFocus(todayIso: string): number {
  try {
    const raw = localStorage.getItem(DAILY_FOCUS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { date?: string; minutes?: number };
      if (parsed.date === todayIso && typeof parsed.minutes === 'number') {
        return parsed.minutes;
      }
    }
  } catch {
    // ignore
  }
  return 0;
}

export default function App() {
  const [tasks, setTasks] = useState<TaskNode[]>(loadTasks);
  const [history, setHistory] = useState<UndoRedoStack>({ past: [], future: [] });
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const historyRef = useRef(history);
  historyRef.current = history;
  const [snapshots, setSnapshots] = useState<HistorySnapshot[]>(loadLocalSnapshots);
  const [templates, setTemplates] = useState<TaskTemplate[]>(loadTemplates);
  const [savedViews, setSavedViews] = useState<SavedView[]>(loadSavedViews);
  const [customLists, setCustomLists] = useState<string[]>(loadCustomLists);
  // Always starts empty on open so every list is visible by default
  const [hiddenLists, setHiddenLists] = useState<string[]>([]);
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>('sv-all');
  const [routineZones, setRoutineZones] = useState<RoutineZone[]>(DEFAULT_ROUTINE_ZONES);

  const [activeView, setActiveView] = useState<AppView>('timeline');
  const [pxPerHour, setPxPerHour] = useState<number>(5.5);
  const [pastDays, setPastDays] = useState<number>(INITIAL_PAST_DAYS);
  const [futureDays, setFutureDays] = useState<number>(INITIAL_FUTURE_DAYS);
  const pastDaysRef = useRef(pastDays);
  pastDaysRef.current = pastDays;
  const futureDaysRef = useRef(futureDays);
  futureDaysRef.current = futureDays;
  const pendingPrependShiftHoursRef = useRef<number>(0);
  const [nowAt, setNowAt] = useState<string>(() => nowLocalDateTime());
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(loadTheme);
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [showTimeProgress, setShowTimeProgress] = useState<boolean>(false);
  const [compactMode, setCompactMode] = useState<boolean>(false);

  const [groupBy, setGroupBy] = useState<GroupByMode>('kind');
  const [sortBy, setSortBy] = useState<SortByMode>('urgency');
  const [kindFilter, setKindFilter] = useState<TaskKind | 'all'>('all');
  const [spaceFilter, setSpaceFilter] = useState<string | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string | 'all'>('all');
  const [energyFilter, setEnergyFilter] = useState<EnergyLevel | 'all'>('all');

  const [hideCompleted, setHideCompleted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDE_COMPLETED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [dailyGoalMinutes, setDailyGoalMinutes] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(DAILY_GOAL_KEY)) || 90;
    } catch {
      return 90;
    }
  });
  const [dailyFocusedMinutes, setDailyFocusedMinutes] = useState<number>(() =>
    loadDailyFocus(toLocalISODate(new Date()))
  );

  const [activePopover, setActivePopover] = useState<{
    nodeId: string;
    rect: AnchorRect;
    autoFocusTitle?: boolean;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ nodeId: string; x: number; y: number } | null>(
    null
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [inboxOpen, setInboxOpen] = useState<boolean>(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState<boolean>(false);
  const [importModalState, setImportModalState] = useState<{ open: boolean; tab: ImportTab }>({
    open: false,
    tab: 'ticktick',
  });
  const [commandOpen, setCommandOpen] = useState<boolean>(false);
  const [statsOpen, setStatsOpen] = useState<boolean>(false);
  const [weeklyReviewOpen, setWeeklyReviewOpen] = useState<boolean>(false);
  const [templatesOpen, setTemplatesOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);

  const [syncConfig, setSyncConfig] = useState<GitHubSyncConfig | null>(loadGitHubSyncConfig);
  const [syncBusy, setSyncBusy] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncConfigRef = useRef(syncConfig);
  syncConfigRef.current = syncConfig;
  const syncBusyRef = useRef(syncBusy);
  syncBusyRef.current = syncBusy;
  const suppressSyncPushRef = useRef<boolean>(false);
  const didMountSyncRef = useRef<boolean>(false);
  const lastAutoPullMsRef = useRef<number>(0);

  const [pulseSession, setPulseSession] = useState<PulseSession | null>(null);
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);
  const [visiblePeriodLabel, setVisiblePeriodLabel] = useState<string>(() =>
    formatMonthYear(new Date())
  );
  const [statusToast, setStatusToast] = useState<{
    message: string;
    previousTasks?: TaskNode[];
    focusedTaskIdBefore?: string | null;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const initialCenteredRef = useRef<boolean>(false);
  const savedRootViewRef = useRef<{ zoom: number; centerHours: number } | null>(null);
  const pendingRestoreCenterHoursRef = useRef<number | null>(null);
  const pendingZoomAnchorRef = useRef<{ anchorHours: number; anchorRatio: number } | null>(null);
  const predictedZoomScrollRef = useRef<{ pxPerHour: number; scrollLeft: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // Persist tasks, templates, savedViews, theme
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    } catch {
      // ignore
    }
  }, [tasks]);

  useEffect(() => {
    try {
      localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
    } catch {
      // ignore
    }
  }, [templates]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(savedViews));
    } catch {
      // ignore
    }
  }, [savedViews]);

  useEffect(() => {
    try {
      localStorage.setItem(LISTS_KEY, JSON.stringify(customLists));
    } catch {
      // ignore
    }
  }, [customLists]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(DAILY_GOAL_KEY, String(dailyGoalMinutes));
    } catch {
      // ignore
    }
  }, [dailyGoalMinutes]);

  const buildCloudSnapshot = useCallback(
    (updatedAtOverride?: string): PulsoCloudSnapshot => ({
      version: 5,
      updatedAt: updatedAtOverride ?? getLocalUpdatedAt(),
      tasks: tasksRef.current,
      templates,
      savedViews,
      customLists,
      routineZones,
      dailyGoalMinutes,
      theme,
    }),
    [templates, savedViews, customLists, routineZones, dailyGoalMinutes, theme]
  );

  const applyCloudSnapshot = useCallback((snap: PulsoCloudSnapshot) => {
    suppressSyncPushRef.current = true;
    const migrated = Array.isArray(snap.tasks) ? migrateTasksToV5(snap.tasks) : [];
    setTasks(migrated);
    if (Array.isArray(snap.templates)) setTemplates(snap.templates);
    if (Array.isArray(snap.savedViews)) setSavedViews(snap.savedViews);
    if (Array.isArray(snap.customLists)) setCustomLists(snap.customLists);
    if (Array.isArray(snap.routineZones) && snap.routineZones.length > 0) {
      setRoutineZones(snap.routineZones);
    }
    if (typeof snap.dailyGoalMinutes === 'number' && snap.dailyGoalMinutes >= 15) {
      setDailyGoalMinutes(snap.dailyGoalMinutes);
    }
    if (snap.theme) {
      setTheme(snap.theme);
    }
    stampLocalUpdatedAt(snap.updatedAt);
  }, []);

  // Auto-push changes to private GitHub Gist (debounced 2.5s)
  useEffect(() => {
    if (!didMountSyncRef.current) {
      didMountSyncRef.current = true;
      return;
    }
    if (suppressSyncPushRef.current) {
      suppressSyncPushRef.current = false;
      return;
    }
    const stampedAt = stampLocalUpdatedAt();
    const cfg = syncConfigRef.current;
    if (!cfg?.token) return;

    const timer = window.setTimeout(() => {
      const currentCfg = syncConfigRef.current;
      if (!currentCfg?.token || syncBusyRef.current) return;
      const payload: PulsoCloudSnapshot = {
        version: 5,
        updatedAt: stampedAt,
        tasks: tasksRef.current,
        templates,
        savedViews,
        customLists,
        routineZones,
        dailyGoalMinutes,
        theme,
      };
      void pushSnapshotToGist(currentCfg, payload)
        .then((nextCfg) => {
          setSyncConfig(nextCfg);
          setSyncError(null);
        })
        .catch((err) => {
          setSyncError(err instanceof Error ? err.message : 'Falha ao sincronizar');
        });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [tasks, templates, savedViews, customLists, routineZones, dailyGoalMinutes, theme]);

  // Auto-pull newer cloud state on mount / window focus
  const checkCloudUpdates = useCallback(
    async (force = false) => {
      const cfg = syncConfigRef.current;
      if (!cfg?.token || !cfg?.gistId || syncBusyRef.current) return;
      const nowMs = Date.now();
      if (!force && nowMs - lastAutoPullMsRef.current < 20000) return;
      lastAutoPullMsRef.current = nowMs;

      try {
        const remote = await pullSnapshotFromGist(cfg);
        if (!remote) return;
        const remoteMs = new Date(remote.updatedAt).getTime();
        const localMs = new Date(getLocalUpdatedAt()).getTime();
        if (Number.isFinite(remoteMs) && (!Number.isFinite(localMs) || remoteMs > localMs + 1500)) {
          applyCloudSnapshot(remote);
          const nextCfg: GitHubSyncConfig = { ...cfg, lastSyncedAt: new Date().toISOString() };
          saveGitHubSyncConfig(nextCfg);
          setSyncConfig(nextCfg);
          setSyncError(null);
        }
      } catch {
        // Silent on background check
      }
    },
    [applyCloudSnapshot]
  );

  useEffect(() => {
    void checkCloudUpdates(true);
    const onFocus = () => {
      void checkCloudUpdates(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkCloudUpdates(false);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkCloudUpdates]);

  // Clock + Reminder Notification Ticker
  useEffect(() => {
    const checkReminders = (currentIso: string) => {
      const nowMs = parseLocalDateTime(currentIso).getTime();
      const todayDate = currentIso.slice(0, 10);
      setTasks((prev) => {
        let changed = false;
        const next = prev.map((t) => {
          if (!t.reminder || t.archived || getTaskProgress(t, currentIso) === 100) {
            return t;
          }
          if (t.kind === 'continuous') {
            if (t.reminder.firedAt?.slice(0, 10) === todayDate) return t;
            const timePart = t.dailyTime || t.startAt.slice(11, 16) || '09:00';
            const targetIso = `${todayDate}T${timePart}`;
            const targetMs =
              parseLocalDateTime(targetIso).getTime() - t.reminder.offsetMinutes * 60000;
            if (nowMs >= targetMs && nowMs - targetMs < 30 * 60000) {
              changed = true;
              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification(`Pulso · ${t.title}`, {
                  body:
                    t.reminder.offsetMinutes === 0
                      ? 'Hora da sua rotina'
                      : `Início em ${t.reminder.offsetMinutes} min`,
                });
              }
              return { ...t, reminder: { ...t.reminder, firedAt: currentIso } };
            }
            return t;
          }
          if (t.reminder.firedAt) return t;
          const targetMs =
            parseLocalDateTime(t.startAt).getTime() - t.reminder.offsetMinutes * 60000;
          if (nowMs >= targetMs && nowMs - targetMs < 30 * 60000) {
            changed = true;
            if ('Notification' in window && Notification.permission === 'granted') {
              new Notification(`Pulso · ${t.title}`, {
                body:
                  t.reminder.offsetMinutes === 0
                    ? 'Começa agora'
                    : `Início em ${t.reminder.offsetMinutes} min`,
              });
            }
            return { ...t, reminder: { ...t.reminder, firedAt: currentIso } };
          }
          return t;
        });
        return changed ? next : prev;
      });
    };

    const timer = window.setInterval(() => {
      const nextNow = nowLocalDateTime();
      setNowAt(nextNow);
      checkReminders(nextNow);
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const showToast = useCallback(
    (
      message: string,
      undoPayload?: { previousTasks: TaskNode[]; focusedTaskIdBefore: string | null }
    ) => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      setStatusToast({
        message,
        previousTasks: undoPayload?.previousTasks,
        focusedTaskIdBefore: undoPayload?.focusedTaskIdBefore,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setStatusToast(null);
        toastTimerRef.current = null;
      }, 5000);
    },
    []
  );

  const handleConnectGitHub = useCallback(
    async (token: string) => {
      setSyncBusy(true);
      setSyncError(null);
      try {
        const localNow = stampLocalUpdatedAt();
        const localSnap = buildCloudSnapshot(localNow);
        const { config: connectedCfg, remotePayload } = await connectAndResolveGist(token, localSnap);
        setSyncConfig(connectedCfg);
        if (remotePayload) {
          applyCloudSnapshot(remotePayload);
          showToast(`Conectado a @${connectedCfg.username || 'GitHub'} · dados carregados da nuvem`);
        } else {
          showToast(`Conectado a @${connectedCfg.username || 'GitHub'} · backup criado`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao conectar ao GitHub';
        setSyncError(msg);
      } finally {
        setSyncBusy(false);
      }
    },
    [applyCloudSnapshot, buildCloudSnapshot, showToast]
  );

  const handleSyncPush = useCallback(async () => {
    const cfg = syncConfigRef.current;
    if (!cfg) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      const stamped = stampLocalUpdatedAt();
      const nextCfg = await pushSnapshotToGist(cfg, buildCloudSnapshot(stamped));
      setSyncConfig(nextCfg);
      showToast('Dados enviados para sua conta GitHub');
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Erro ao enviar dados');
    } finally {
      setSyncBusy(false);
    }
  }, [buildCloudSnapshot, showToast]);

  const handleSyncPull = useCallback(async () => {
    const cfg = syncConfigRef.current;
    if (!cfg) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      const remote = await pullSnapshotFromGist(cfg);
      if (!remote) {
        showToast('Nenhum snapshot encontrado no Gist');
        return;
      }
      applyCloudSnapshot(remote);
      const nextCfg: GitHubSyncConfig = { ...cfg, lastSyncedAt: new Date().toISOString() };
      saveGitHubSyncConfig(nextCfg);
      setSyncConfig(nextCfg);
      showToast('Dados atualizados da sua conta GitHub');
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Erro ao baixar dados');
    } finally {
      setSyncBusy(false);
    }
  }, [applyCloudSnapshot, showToast]);

  const handleDisconnectGitHub = useCallback(() => {
    saveGitHubSyncConfig(null);
    setSyncConfig(null);
    setSyncError(null);
    showToast('Sincronização com GitHub desconectada');
  }, [showToast]);

  const commitTasks = useCallback((updater: (prev: TaskNode[]) => TaskNode[]) => {
    const prev = tasksRef.current;
    const next = updater(prev);
    if (next !== prev) {
      setHistory((h) => pushHistoryState(h, prev));
      setTasks(next);
    }
  }, []);

  const handleUndo = useCallback(() => {
    const h = historyRef.current;
    if (h.past.length === 0) return;
    const previous = h.past[h.past.length - 1];
    const curr = tasksRef.current;
    setHistory({
      past: h.past.slice(0, -1),
      future: [curr, ...h.future].slice(0, 50),
    });
    setTasks(previous);
    showToast('Ação desfeita');
  }, [showToast]);

  const handleRedo = useCallback(() => {
    const h = historyRef.current;
    if (h.future.length === 0) return;
    const nextState = h.future[0];
    const curr = tasksRef.current;
    setHistory({
      past: [...h.past, curr].slice(-50),
      future: h.future.slice(1),
    });
    setTasks(nextState);
    showToast('Ação refeita');
  }, [showToast]);

  const nowDate = useMemo(() => parseLocalDateTime(nowAt), [nowAt]);
  const dayTimeProgressPct = useMemo(() => {
    const mins = nowDate.getHours() * 60 + nowDate.getMinutes();
    return Math.round((mins / 1440) * 100);
  }, [nowDate]);

  const focusedPath = useMemo(() => {
    if (!focusedTaskId) return [];
    return findNodePath(tasks, focusedTaskId);
  }, [tasks, focusedTaskId]);

  const focusedTask = useMemo(() => {
    if (!focusedTaskId) return null;
    return findNodeById(tasks, focusedTaskId);
  }, [tasks, focusedTaskId]);

  const inboxItems = useMemo(
    () => tasks.filter((t) => Boolean(t.inbox) && !t.archived),
    [tasks]
  );

  const rawDisplayedNodes = useMemo(
    () =>
      focusedTask
        ? focusedTask.children
        : tasks.filter((t) => !t.inbox && !t.archived),
    [focusedTask, tasks]
  );

  const { allLists, listCounts } = useMemo(() => {
    const extraSet = new Set<string>();
    const counts: Record<string, number> = { [DEFAULT_LIST_NAME]: 0 };

    customLists.forEach((l) => {
      const name = l.trim();
      if (name && name.toLowerCase() !== DEFAULT_LIST_NAME.toLowerCase()) {
        extraSet.add(name);
        if (counts[name] === undefined) counts[name] = 0;
      }
    });

    tasks.forEach((t) => {
      if (t.archived) return;
      const name = getTaskListName(t);
      if (name !== DEFAULT_LIST_NAME) extraSet.add(name);
      if (!t.inbox) {
        counts[name] = (counts[name] ?? 0) + 1;
      }
    });

    const sortedExtras = Array.from(extraSet).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return {
      allLists: [DEFAULT_LIST_NAME, ...sortedExtras],
      listCounts: counts,
    };
  }, [customLists, tasks]);

  const soloVisibleList = useMemo(() => {
    if (allLists.length === 0) return null;
    const visible = allLists.filter((l) => !hiddenLists.includes(l));
    return visible.length === 1 ? visible[0] : null;
  }, [allLists, hiddenLists]);

  const displayedNodes = useMemo(
    () =>
      rawDisplayedNodes.filter((n) => {
        if (!focusedTask && hiddenLists.length > 0 && hiddenLists.includes(getTaskListName(n))) {
          return false;
        }
        if (hideCompleted && n.kind === 'deadline' && getTaskProgress(n, nowAt) === 100) {
          return false;
        }
        if (energyFilter !== 'all' && (n.energy ?? 'medium') !== energyFilter) {
          return false;
        }
        return true;
      }),
    [rawDisplayedNodes, focusedTask, hiddenLists, hideCompleted, energyFilter, nowAt]
  );

  const availableSpaces = allLists;

  const handleToggleListVisibility = useCallback((listName: string) => {
    setHiddenLists((prev) =>
      prev.includes(listName) ? prev.filter((x) => x !== listName) : [...prev, listName]
    );
  }, []);

  const handleSoloList = useCallback(
    (listName: string) => {
      setHiddenLists((prev) => {
        const currentlyVisible = allLists.filter((l) => !prev.includes(l));
        if (currentlyVisible.length === 1 && currentlyVisible[0] === listName) {
          return [];
        }
        return allLists.filter((l) => l !== listName);
      });
    },
    [allLists]
  );

  const handleShowAllLists = useCallback(() => {
    setHiddenLists([]);
  }, []);

  const handleCreateList = useCallback(
    (rawName: string) => {
      const clean = rawName.trim();
      if (!clean) return;
      if (allLists.some((l) => l.toLowerCase() === clean.toLowerCase())) {
        showToast(`Lista "${clean}" já existe`);
        return;
      }
      setCustomLists((prev) => [...prev, clean]);
      showToast(`Lista "${clean}" criada`);
    },
    [allLists, showToast]
  );

  const handleDeleteList = useCallback(
    (listName: string) => {
      if (listName === DEFAULT_LIST_NAME) return;
      setCustomLists((prev) => prev.filter((l) => l !== listName));
      setHiddenLists((prev) => prev.filter((l) => l !== listName));
      commitTasks((prev) =>
        prev.map((t) => (getTaskListName(t) === listName ? { ...t, space: undefined } : t))
      );
      showToast(`Lista "${listName}" excluída (itens movidos para ${DEFAULT_LIST_NAME})`);
    },
    [commitTasks, showToast]
  );

  const availableTags = useMemo(() => {
    const t = new Set<string>();
    displayedNodes.forEach((n) => {
      (n.tags ?? []).forEach((tag) => t.add(tag));
    });
    return Array.from(t);
  }, [displayedNodes]);

  const pulsingNode = useMemo(() => {
    if (!pulseSession) return null;
    return findNodeById(tasks, pulseSession.nodeId);
  }, [tasks, pulseSession]);

  const handleExtendHorizon = useCallback((dir: 'past' | 'future') => {
    if (dir === 'past') {
      const curr = pastDaysRef.current;
      if (curr >= 3650) return;
      const next = Math.min(3650, curr + HORIZON_CHUNK_DAYS);
      const delta = next - curr;
      if (delta <= 0) return;
      pendingPrependShiftHoursRef.current += delta * 24;
      pastDaysRef.current = next;
      setPastDays(next);
    } else {
      const curr = futureDaysRef.current;
      if (curr >= 3650) return;
      const next = Math.min(3650, curr + HORIZON_CHUNK_DAYS);
      futureDaysRef.current = next;
      setFutureDays(next);
    }
  }, []);

  const ensureHorizonCoversDate = useCallback(
    (targetIso: string): number => {
      const todayOrigin = startOfLocalDay(parseLocalDateTime(nowAt));
      const targetDt = parseLocalDateTime(targetIso);
      const dayDelta = Math.round((targetDt.getTime() - todayOrigin.getTime()) / 86400000);
      let activePast = pastDaysRef.current;
      if (dayDelta < -activePast + 7) {
        const neededPast = Math.min(3650, Math.abs(dayDelta) + 21);
        if (neededPast > activePast) {
          pendingPrependShiftHoursRef.current += (neededPast - activePast) * 24;
          pastDaysRef.current = neededPast;
          setPastDays(neededPast);
          activePast = neededPast;
        }
      } else if (dayDelta > futureDaysRef.current - 7) {
        const neededFuture = Math.min(3650, dayDelta + 30);
        if (neededFuture > futureDaysRef.current) {
          futureDaysRef.current = neededFuture;
          setFutureDays(neededFuture);
        }
      }
      return activePast;
    },
    [nowAt]
  );

  const getNowHoursFromOrigin = useCallback(() => {
    if (focusedTask) return diffMinutes(focusedTask.startAt, nowAt) / 60;
    const origin = startOfLocalDay(parseLocalDateTime(nowAt));
    origin.setDate(origin.getDate() - pastDaysRef.current);
    return diffMinutes(toLocalDateTime(origin), nowAt) / 60;
  }, [focusedTask, nowAt]);

  const scrollToNow = useCallback(
    (smooth: boolean = true, targetPxPerHour: number = pxPerHour) => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const nowX = getNowHoursFromOrigin() * targetPxPerHour;
      const leadRatio = el.clientWidth < 520 ? 0.28 : 0.34;
      const left = Math.max(0, nowX - el.clientWidth * leadRatio);
      if (smooth) {
        el.scrollTo({ left, behavior: 'smooth' });
      } else {
        el.scrollLeft = left;
      }
    },
    [getNowHoursFromOrigin, pxPerHour]
  );

  useLayoutEffect(() => {
    if (initialCenteredRef.current) return;
    const el = scrollContainerRef.current;
    if (!el || el.clientWidth === 0) return;
    scrollToNow(false, pxPerHour);
    initialCenteredRef.current = true;
    requestAnimationFrame(() => {
      const targetEl = scrollContainerRef.current;
      if (targetEl && targetEl.clientWidth > 0) {
        scrollToNow(false, pxPerHour);
      }
    });
  }, [pxPerHour, scrollToNow]);

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    if (focusedTaskId === null && pendingRestoreCenterHoursRef.current !== null) {
      const centerHours = pendingRestoreCenterHoursRef.current;
      pendingRestoreCenterHoursRef.current = null;
      pendingZoomAnchorRef.current = null;
      predictedZoomScrollRef.current = null;
      el.scrollLeft = Math.max(0, centerHours * pxPerHour - el.clientWidth * 0.5);
      return;
    }

    const pending = pendingZoomAnchorRef.current;
    if (!pending) return;
    pendingZoomAnchorRef.current = null;
    el.scrollLeft = Math.max(
      0,
      pending.anchorHours * pxPerHour - el.clientWidth * pending.anchorRatio
    );
  }, [focusedTaskId, pxPerHour]);

  useLayoutEffect(() => {
    const shiftHours = pendingPrependShiftHoursRef.current;
    if (shiftHours > 0 && scrollContainerRef.current) {
      pendingPrependShiftHoursRef.current = 0;
      scrollContainerRef.current.scrollLeft += shiftHours * pxPerHour;
    }
  }, [pastDays, pxPerHour]);

  const prevActiveViewRef = useRef<AppView>(activeView);
  useLayoutEffect(() => {
    if (activeView === 'timeline' && prevActiveViewRef.current !== 'timeline') {
      requestAnimationFrame(() => scrollToNow(false));
    }
    prevActiveViewRef.current = activeView;
  }, [activeView, scrollToNow]);

  const handleChangeZoomAnchored = useCallback(
    (nextPxPerHour: number, explicitAnchorRatio?: number) => {
      const clampedZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nextPxPerHour));
      if (clampedZoom === pxPerHour) return;
      const el = scrollContainerRef.current;
      if (!el) {
        setPxPerHour(clampedZoom);
        return;
      }

      let anchorRatio = explicitAnchorRatio ?? 0.5;
      let anchorHours: number;

      if (explicitAnchorRatio === undefined && !focusedTask) {
        const nowHours = getNowHoursFromOrigin();
        const nowX = nowHours * pxPerHour;
        const visibleLeft = el.scrollLeft;
        const visibleRight = visibleLeft + el.clientWidth;
        if (nowX >= visibleLeft && nowX <= visibleRight) {
          anchorHours = nowHours;
          anchorRatio = (nowX - visibleLeft) / Math.max(1, el.clientWidth);
        } else {
          anchorHours = (el.scrollLeft + el.clientWidth * 0.5) / pxPerHour;
        }
      } else {
        anchorHours = (el.scrollLeft + el.clientWidth * anchorRatio) / pxPerHour;
      }

      const targetScrollLeft = Math.max(
        0,
        anchorHours * clampedZoom - el.clientWidth * anchorRatio
      );
      predictedZoomScrollRef.current = { pxPerHour: clampedZoom, scrollLeft: targetScrollLeft };
      pendingZoomAnchorRef.current = { anchorHours, anchorRatio };
      setPxPerHour(clampedZoom);
    },
    [pxPerHour, focusedTask, getNowHoursFromOrigin]
  );

  const handleFocusTask = useCallback(
    (nodeId: string) => {
      const target = findNodeById(tasks, nodeId);
      if (!target) return;
      const el = scrollContainerRef.current;
      if (!focusedTaskId) {
        const centerHours = el
          ? (el.scrollLeft + el.clientWidth * 0.5) / pxPerHour
          : getNowHoursFromOrigin();
        savedRootViewRef.current = { zoom: pxPerHour, centerHours };
      }
      pendingZoomAnchorRef.current = null;
      predictedZoomScrollRef.current = null;
      pendingRestoreCenterHoursRef.current = null;
      setActivePopover(null);
      setActiveView('timeline');
      setFocusedTaskId(nodeId);

      const availWidth = Math.max(320, (el?.clientWidth ?? window.innerWidth) - 48);
      const totalHrs = Math.max(1, diffMinutes(target.startAt, target.endAt) / 60);
      const fitZoom = Math.max(
        ZOOM_MIN,
        Math.min(ZOOM_MAX, Number((availWidth / totalHrs).toFixed(2)))
      );
      setPxPerHour(fitZoom);
      requestAnimationFrame(() => {
        scrollContainerRef.current?.scrollTo({ left: 0, behavior: 'auto' });
      });
    },
    [tasks, focusedTaskId, pxPerHour, getNowHoursFromOrigin]
  );

  const handleNavigateBreadcrumb = useCallback(
    (targetId: string | null) => {
      if (targetId === null) {
        const saved = savedRootViewRef.current;
        const restoredZoom = saved?.zoom || 5.5;
        pendingZoomAnchorRef.current = null;
        predictedZoomScrollRef.current = null;
        pendingRestoreCenterHoursRef.current = saved ? saved.centerHours : getNowHoursFromOrigin();
        savedRootViewRef.current = null;
        setFocusedTaskId(null);
        setActivePopover(null);
        setPxPerHour(restoredZoom);
        return;
      }
      if (targetId === focusedTaskId) return;
      handleFocusTask(targetId);
    },
    [focusedTaskId, handleFocusTask, getNowHoursFromOrigin]
  );

  const handleExitFocusOneLevel = useCallback(() => {
    if (!focusedTaskId) return;
    if (focusedPath.length <= 1) {
      handleNavigateBreadcrumb(null);
    } else {
      handleNavigateBreadcrumb(focusedPath[focusedPath.length - 2].id);
    }
  }, [focusedTaskId, focusedPath, handleNavigateBreadcrumb]);

  const handleUpdateNode = useCallback(
    (updated: TaskNode) => {
      if (
        updated.reminder &&
        'Notification' in window &&
        Notification.permission === 'default'
      ) {
        Notification.requestPermission().catch(() => {});
      }
      commitTasks((prev) =>
        syncAncestorBounds(
          updateNodeById(prev, updated.id, () => updated),
          updated.id
        )
      );
    },
    [commitTasks]
  );

  const handleUpdateNodeRange = useCallback(
    (nodeId: string, startAt: string, endAt: string) => {
      commitTasks((prev) => {
        const next = updateNodeById(prev, nodeId, (node) => {
          const deltaStart = diffMinutes(node.startAt, startAt);
          const deltaEnd = diffMinutes(node.endAt, endAt);
          const isPureMove = deltaStart !== 0 && deltaStart === deltaEnd;
          return isPureMove ? shiftNodeSubtree(node, deltaStart) : { ...node, startAt, endAt };
        });
        const synced = syncAncestorBounds(next, nodeId);
        return cascadeDependentNodes(synced, nodeId);
      });
    },
    [commitTasks]
  );

  const handleToggleExpand = useCallback((nodeId: string) => {
    setTasks((prev) =>
      updateNodeById(prev, nodeId, (node) => ({ ...node, expanded: !node.expanded }))
    );
  }, []);

  const handleToggleDone = useCallback(
    (nodeId: string) => {
      commitTasks((prev) => {
        const path = findNodePath(prev, nodeId);
        const parent = path.length >= 2 ? path[path.length - 2] : null;
        if (parent && parent.kind === 'continuous') {
          return updateNodeById(prev, parent.id, (p) =>
            toggleContinuousChildCheckin(p, nodeId, nowAt)
          );
        }
        return toggleNodeDoneSmart(prev, nodeId);
      });
    },
    [commitTasks, nowAt]
  );

  const handleQuickIncrement = useCallback(
    (nodeId: string, delta: number) => {
      commitTasks((prev) =>
        updateNodeById(prev, nodeId, (node) => ({
          ...node,
          currentValue: Math.max(0, (node.currentValue ?? 0) + delta),
          numericLogs: [
            { id: `nl-${Date.now()}`, date: nowAt, delta },
            ...(node.numericLogs ?? []),
          ].slice(0, 20),
        }))
      );
    },
    [commitTasks, nowAt]
  );

  const handleCreateNodeRange = useCallback(
    (parentId: string | null, rawStartAt: string, rawEndAt: string, rect: AnchorRect) => {
      const effectiveParentId = parentId ?? focusedTaskId;
      const parentNode = effectiveParentId ? findNodeById(tasks, effectiveParentId) : null;
      const { startAt, endAt } = focusedTask
        ? clampRange(rawStartAt, rawEndAt, focusedTask.startAt, focusedTask.endAt)
        : { startAt: rawStartAt, endAt: rawEndAt };

      const newNode: TaskNode = {
        id: `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: parentNode ? 'Nova mini-tarefa' : 'Nova tarefa',
        notes: '',
        color: parentNode?.color ?? 'indigo',
        pattern: parentNode?.pattern ?? 'stars',
        urgencyModel: parentNode ? 'linear' : 'hyperbolic',
        mode: 'checklist',
        kind: 'deadline',
        done: false,
        expanded: !parentNode,
        space:
          !effectiveParentId && soloVisibleList && soloVisibleList !== DEFAULT_LIST_NAME
            ? soloVisibleList
            : parentNode?.space,
        priority: 3,
        status: 'todo',
        startAt,
        endAt,
        children: [],
      };

      commitTasks((prev) =>
        effectiveParentId ? addChildToNode(prev, effectiveParentId, newNode) : [newNode, ...prev]
      );
      setActivePopover({ nodeId: newNode.id, rect, autoFocusTitle: true });
    },
    [focusedTaskId, focusedTask, tasks, commitTasks]
  );

  const handleCreateQuickTask = useCallback(
    (defaultKind: TaskKind = 'deadline') => {
      const base = new Date(nowDate);
      base.setMinutes(0, 0, 0);
      const startAt = focusedTask ? focusedTask.startAt : toLocalDateTime(base);
      const spanHours =
        defaultKind === 'continuous'
          ? 21 * 24
          : focusedTask
          ? Math.max(1, Math.round(diffMinutes(focusedTask.startAt, focusedTask.endAt) / 180))
          : pxPerHour >= 24
          ? 4
          : 72;
      const endAt = addHours(startAt, spanHours);

      const newNode: TaskNode = {
        id: `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: defaultKind === 'continuous' ? 'Nova tarefa contínua' : 'Nova tarefa',
        notes: '',
        color: defaultKind === 'continuous' ? 'emerald' : 'indigo',
        pattern: defaultKind === 'continuous' ? 'dots' : 'stars',
        urgencyModel: defaultKind === 'continuous' ? 'linear' : 'hyperbolic',
        mode: 'checklist',
        kind: defaultKind,
        indefinite: defaultKind === 'continuous' ? true : undefined,
        dailyTime: defaultKind === 'continuous' ? startAt.slice(11, 16) : undefined,
        recurrence: defaultKind === 'continuous' ? { freq: 'daily' } : undefined,
        completedDates: [],
        done: false,
        expanded: false,
        space:
          !focusedTaskId && soloVisibleList && soloVisibleList !== DEFAULT_LIST_NAME
            ? soloVisibleList
            : focusedTask?.space,
        priority: 3,
        status: 'todo',
        startAt,
        endAt: focusedTask && endAt > focusedTask.endAt ? focusedTask.endAt : endAt,
        children: [],
      };

      commitTasks((prev) =>
        focusedTaskId ? addChildToNode(prev, focusedTaskId, newNode) : [newNode, ...prev]
      );
      setActiveView('timeline');
      setActivePopover({
        nodeId: newNode.id,
        rect: {
          left: window.innerWidth - 440,
          right: window.innerWidth - 20,
          top: 56,
          bottom: 100,
          clickX: window.innerWidth - 180,
        },
        autoFocusTitle: true,
      });
    },
    [focusedTask, focusedTaskId, nowDate, pxPerHour, commitTasks]
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const target = findNodeById(tasks, nodeId);
      const snapshot = tasks;
      const prevFocus = focusedTaskId;

      if (focusedTaskId === nodeId) handleExitFocusOneLevel();
      if (pulseSession?.nodeId === nodeId) setPulseSession(null);

      commitTasks((prev) => deleteNodeById(prev, nodeId));
      setActivePopover(null);
      setSelectedIds((prev) => prev.filter((id) => id !== nodeId));

      if (target) {
        showToast(`${target.title || 'Tarefa'} removida`, {
          previousTasks: snapshot,
          focusedTaskIdBefore: prevFocus,
        });
      }
    },
    [tasks, focusedTaskId, pulseSession, handleExitFocusOneLevel, commitTasks, showToast]
  );

  const handleDuplicateNode = useCallback(
    (nodeId: string) => {
      const target = findNodeById(tasks, nodeId);
      if (!target) return;
      const copy = duplicateNodeSubtree(target, 24 * 60);
      commitTasks((prev) => [copy, ...prev]);
      showToast(`"${target.title}" duplicada`);
    },
    [tasks, commitTasks, showToast]
  );

  const handleSplitBlocks = useCallback(
    (nodeId: string, count: number) => {
      commitTasks((prev) => updateNodeById(prev, nodeId, (n) => splitNodeIntoBlocks(n, count)));
      showToast(`Prazo fatiado em ${count} blocos na timeline`);
    },
    [commitTasks, showToast]
  );

  const handleRescheduleNode = useCallback(
    (nodeId: string, extraDays: number) => {
      const target = findNodeById(tasks, nodeId);
      if (!target) return;
      const base = target.endAt < nowAt ? nowAt : target.endAt;
      const nextEnd = addDays(base, extraDays);
      commitTasks((prev) =>
        syncAncestorBounds(
          updateNodeById(prev, nodeId, (node) => ({ ...node, endAt: nextEnd })),
          nodeId
        )
      );
      showToast(`Prazo estendido (+${extraDays}d)`);
    },
    [tasks, nowAt, commitTasks, showToast]
  );

  const handleRescheduleOverdue = useCallback(
    (extraDays: number) => {
      commitTasks((prev) =>
        prev.map((n) =>
          isTaskOverdue(n, nowAt) ? { ...n, endAt: addDays(nowAt, extraDays) } : n
        )
      );
      showToast(`Atrasadas reajustadas para +${extraDays}d sem culpa`);
    },
    [nowAt, commitTasks, showToast]
  );

  const applyOrderedIds = useCallback(
    (orderedVisible: TaskNode[]) => {
      const orderById = new Map<string, number>();
      orderedVisible.forEach((n, idx) => orderById.set(n.id, idx * 10));
      setSortBy('manual');
      setActiveSavedViewId(null);
      if (focusedTaskId) {
        commitTasks((prev) =>
          updateNodeById(prev, focusedTaskId, (parent) => ({
            ...parent,
            children: [...parent.children]
              .map((c) => (orderById.has(c.id) ? { ...c, order: orderById.get(c.id)! } : c))
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
          }))
        );
      } else {
        commitTasks((prev) =>
          prev
            .map((t) => (orderById.has(t.id) ? { ...t, order: orderById.get(t.id)! } : t))
            .sort((a, b) => (orderById.get(a.id) ?? 999999) - (orderById.get(b.id) ?? 999999))
        );
      }
    },
    [commitTasks, focusedTaskId]
  );

  const handleReorderNodes = useCallback(
    (draggedId: string, targetId: string) => {
      const visual = sortTasksList(displayedNodes, sortBy, nowAt);
      const idxA = visual.findIndex((t) => t.id === draggedId);
      const idxB = visual.findIndex((t) => t.id === targetId);
      if (idxA === -1 || idxB === -1 || idxA === idxB) return;
      const copy = [...visual];
      const [moved] = copy.splice(idxA, 1);
      copy.splice(idxB, 0, moved);
      applyOrderedIds(copy);
    },
    [displayedNodes, sortBy, nowAt, applyOrderedIds]
  );

  const handleMoveNodeOrder = useCallback(
    (nodeId: string, dir: 'up' | 'down' | 'top' | 'bottom') => {
      const visual = sortTasksList(displayedNodes, sortBy, nowAt);
      const currNode = visual.find((t) => t.id === nodeId);
      if (!currNode) return;

      const isPeer = (other: TaskNode): boolean => {
        if (focusedTaskId || groupBy === 'none') return true;
        if (groupBy === 'kind') return other.kind === currNode.kind;
        if (groupBy === 'space') return (other.space?.trim() || '') === (currNode.space?.trim() || '');
        if (groupBy === 'priority') return (other.priority ?? 3) === (currNode.priority ?? 3);
        return (other.energy ?? 'medium') === (currNode.energy ?? 'medium');
      };

      const peerIndices: number[] = [];
      visual.forEach((n, i) => {
        if (isPeer(n)) peerIndices.push(i);
      });
      const currPosInPeers = peerIndices.findIndex((i) => visual[i].id === nodeId);
      if (currPosInPeers === -1) return;

      let targetPosInPeers = currPosInPeers;
      if (dir === 'up') targetPosInPeers = Math.max(0, currPosInPeers - 1);
      else if (dir === 'down') targetPosInPeers = Math.min(peerIndices.length - 1, currPosInPeers + 1);
      else if (dir === 'top') targetPosInPeers = 0;
      else targetPosInPeers = peerIndices.length - 1;

      if (targetPosInPeers === currPosInPeers) return;

      const copy = [...visual];
      const fromIdx = peerIndices[currPosInPeers];
      const toIdx = peerIndices[targetPosInPeers];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      applyOrderedIds(copy);
      showToast('Ordem atualizada');
    },
    [displayedNodes, sortBy, nowAt, focusedTaskId, groupBy, applyOrderedIds, showToast]
  );

  const handleMergeIntoLane = useCallback(
    (sourceId: string, targetId: string) => {
      const targetNode = displayedNodes.find((n) => n.id === targetId);
      const sourceNode = displayedNodes.find((n) => n.id === sourceId);
      if (!targetNode || !sourceNode) return;
      const groupId = targetNode.laneGroupId || `lane-${targetNode.id}`;
      commitTasks((prev) =>
        prev.map((n) =>
          n.id === targetId || n.id === sourceId
            ? { ...n, laneGroupId: groupId, soloRow: false }
            : n
        )
      );
      showToast(`"${sourceNode.title}" unida na linha de "${targetNode.title}"`);
    },
    [displayedNodes, commitTasks, showToast]
  );

  const handleSeparateLane = useCallback(
    (nodeId: string) => {
      commitTasks((prev) =>
        updateNodeById(prev, nodeId, (n) => ({
          ...n,
          laneGroupId: undefined,
          soloRow: true,
        }))
      );
      showToast('Tarefa isolada em linha própria');
    },
    [commitTasks, showToast]
  );

  const contextMergeCandidates = useMemo(() => {
    if (!contextMenu) return [];
    const curr = findNodeById(tasks, contextMenu.nodeId);
    if (!curr || focusedTaskId) return [];
    const padMins = 60;
    return displayedNodes
      .filter((other) => {
        if (other.id === curr.id) return false;
        if (groupBy === 'kind' && other.kind !== curr.kind) return false;
        if (groupBy === 'space' && (other.space ?? '') !== (curr.space ?? '')) return false;
        if (other.expanded && other.mode === 'checklist' && other.children.length > 0) return false;
        // Must NOT overlap in time
        const gapA = diffMinutes(curr.endAt, other.startAt);
        const gapB = diffMinutes(other.endAt, curr.startAt);
        return gapA >= padMins || gapB >= padMins;
      })
      .slice(0, 8)
      .map((n) => ({
        id: n.id,
        title: n.title,
        swatch: COLOR_THEMES[n.color].swatch,
      }));
  }, [contextMenu, tasks, focusedTaskId, displayedNodes, groupBy]);

  const handleDropInboxAt = useCallback(
    (inboxNodeId: string, startAt: string) => {
      commitTasks((prev) =>
        updateNodeById(prev, inboxNodeId, (n) => {
          const dur = Math.max(120, diffMinutes(n.startAt, n.endAt));
          return {
            ...n,
            inbox: false,
            startAt,
            endAt: addHours(startAt, Math.max(1, Math.round(dur / 60))),
          };
        })
      );
      showToast('Agendada na timeline');
    },
    [commitTasks, showToast]
  );

  const handleAutoScheduleInbox = useCallback(
    (inboxNodeId: string) => {
      const target = findNodeById(tasks, inboxNodeId);
      if (!target) return;
      const slot = findNextFreeSlot(tasks, nowAt, 120);
      commitTasks((prev) =>
        updateNodeById(prev, inboxNodeId, (n) => ({
          ...n,
          inbox: false,
          startAt: slot.startAt,
          endAt: slot.endAt,
        }))
      );
      showToast(`"${target.title}" encaixada em horário livre`);
    },
    [tasks, nowAt, commitTasks, showToast]
  );

  const handleQuickCaptureCreate = useCallback(
    (opts: {
      title: string;
      kind: TaskKind;
      startAt: string;
      endAt: string;
      recurrence?: TaskNode['recurrence'];
      priority: 1 | 2 | 3 | 4;
      tags: string[];
      space?: string;
      energy?: EnergyLevel;
      isMilestone: boolean;
      toInbox: boolean;
      fitFreeSlot: boolean;
      durationMinutes: number;
    }) => {
      let startAt = opts.startAt;
      let endAt = opts.endAt;
      if (opts.fitFreeSlot && !opts.toInbox && opts.kind === 'deadline') {
        const slot = findNextFreeSlot(tasks, nowAt, Math.max(60, opts.durationMinutes));
        startAt = slot.startAt;
        endAt = slot.endAt;
      }

      const newNode: TaskNode = {
        id: `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: opts.title,
        notes: '',
        color: opts.kind === 'continuous' ? 'emerald' : 'indigo',
        pattern: opts.kind === 'continuous' ? 'dots' : 'stars',
        urgencyModel: opts.kind === 'continuous' ? 'linear' : 'hyperbolic',
        mode: 'checklist',
        kind: opts.kind,
        recurrence: opts.recurrence,
        completedDates: [],
        done: false,
        isMilestone: opts.isMilestone,
        priority: opts.priority,
        status: 'todo',
        tags: opts.tags,
        space: opts.space,
        energy: opts.energy,
        inbox: opts.toInbox,
        startAt,
        endAt,
        children: [],
      };
      commitTasks((prev) => [newNode, ...prev]);
      showToast(opts.toInbox ? 'Salva na Inbox' : `"${newNode.title}" criada`);
    },
    [tasks, nowAt, commitTasks, showToast]
  );

  const handleBatchAction = useCallback(
    (action: 'shift1d' | 'shift7d' | 'archive' | 'delete') => {
      const idSet = new Set(selectedIds);
      commitTasks((prev) => {
        if (action === 'delete') return prev.filter((n) => !idSet.has(n.id));
        if (action === 'archive') {
          return prev.map((n) => (idSet.has(n.id) ? { ...n, archived: true } : n));
        }
        const mins = (action === 'shift1d' ? 1 : 7) * 24 * 60;
        return prev.map((n) => (idSet.has(n.id) ? shiftNodeSubtree(n, mins) : n));
      });
      setSelectedIds([]);
      showToast(`${selectedIds.length} barras atualizadas`);
    },
    [selectedIds, commitTasks, showToast]
  );

  const handleSaveTemplate = useCallback(
    (node: TaskNode) => {
      const tpl: TaskTemplate = {
        id: `tpl-${Date.now()}`,
        name: node.title,
        description: `${node.kind === 'continuous' ? 'Contínua' : 'Prazo único'} · ${
          node.children.length
        } etapas`,
        root: duplicateNodeSubtree(node, 0, ''),
      };
      setTemplates((prev) => [tpl, ...prev]);
      showToast(`Template "${node.title}" salvo`);
    },
    [showToast]
  );

  const handleUseTemplate = useCallback(
    (tpl: TaskTemplate) => {
      const inst = instantiateTemplate(tpl.root, `${toLocalISODate(nowDate)}T09:00`);
      commitTasks((prev) => [inst, ...prev]);
      setActiveView('timeline');
      showToast(`Template "${tpl.name}" criado na timeline`);
    },
    [nowDate, commitTasks, showToast]
  );

  const handleStartPulse = useCallback((nodeId: string, mode: PulseTimerMode = 'pomodoro') => {
    setActivePopover(null);
    setPulseSession({
      nodeId,
      mode,
      startedAtMs: Date.now(),
      durationSec: MODE_DURATIONS_SEC[mode],
      elapsedBeforePauseSec: 0,
      running: true,
      ambientSound: 'off',
    });
  }, []);

  const handleFinishPulse = (loggedMinutes: number) => {
    if (pulseSession && loggedMinutes > 0) {
      const target = findNodeById(tasks, pulseSession.nodeId);
      setTasks((prev) =>
        updateNodeById(prev, pulseSession.nodeId, (node) => ({
          ...node,
          focusedMinutes: (node.focusedMinutes ?? 0) + loggedMinutes,
        }))
      );
      setDailyFocusedMinutes((prev) => {
        const next = prev + loggedMinutes;
        try {
          localStorage.setItem(
            DAILY_FOCUS_KEY,
            JSON.stringify({ date: toLocalISODate(new Date()), minutes: next })
          );
        } catch {
          // ignore
        }
        return next;
      });
      showToast(`Pulso registrado · +${loggedMinutes}m em ${target?.title || 'tarefa'}`);
    }
    setPulseSession(null);
  };

  const handleJumpToNode = useCallback(
    (nodeId: string) => {
      const target = findNodeById(tasks, nodeId);
      if (!target) return;
      setCommandOpen(false);
      setActivePopover(null);
      setActiveView('timeline');
      setTasks((prev) => expandAncestorsOf(prev, nodeId));
      setHighlightedNodeId(nodeId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => setHighlightedNodeId(null), 2200);

      const activePast = ensureHorizonCoversDate(target.startAt);
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        const origin = startOfLocalDay(parseLocalDateTime(nowAt));
        origin.setDate(origin.getDate() - activePast);
        const startHrs = diffMinutes(toLocalDateTime(origin), target.startAt) / 60;
        el.scrollTo({ left: Math.max(0, startHrs * pxPerHour - el.clientWidth * 0.25), behavior: 'smooth' });
      });
    },
    [tasks, nowAt, pxPerHour, ensureHorizonCoversDate]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const isEditingText =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && !isEditingText) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((k === 'z' && e.shiftKey) || k === 'y') {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (k === 'd' && activePopover) {
          e.preventDefault();
          handleDuplicateNode(activePopover.nodeId);
          return;
        }
      }

      if (e.key === 'Escape') {
        if (commandOpen) return setCommandOpen(false);
        if (quickCaptureOpen) return setQuickCaptureOpen(false);
        if (importModalState.open) return setImportModalState((s) => ({ ...s, open: false }));
        if (statsOpen) return setStatsOpen(false);
        if (weeklyReviewOpen) return setWeeklyReviewOpen(false);
        if (templatesOpen) return setTemplatesOpen(false);
        if (settingsOpen) return setSettingsOpen(false);
        if (shortcutsOpen) return setShortcutsOpen(false);
        if (contextMenu) return setContextMenu(null);
        if (activePopover) return setActivePopover(null);
        if (selectedIds.length > 0) return setSelectedIds([]);
        if (zenMode) return setZenMode(false);
        if (focusedTaskId) handleExitFocusOneLevel();
        return;
      }

      if (isEditingText || e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === '1') setActiveView('timeline');
      else if (key === '2') setActiveView('eisenhower');
      else if (key === '3') setActiveView('kanban');
      else if (key === '4') setActiveView('calendar');
      else if (key === '5') setActiveView('habits');
      else if (key === 'q') {
        e.preventDefault();
        setQuickCaptureOpen(true);
      } else if (key === 'z') {
        e.preventDefault();
        setZenMode((v) => !v);
      } else if (key === '?' || e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (key === '/') {
        e.preventDefault();
        setCommandOpen(true);
      } else if (key === 'h' || key === 't') {
        e.preventDefault();
        setActiveView('timeline');
        requestAnimationFrame(() => scrollToNow(true));
      } else if (key === 'n') {
        e.preventDefault();
        handleCreateQuickTask('deadline');
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleChangeZoomAnchored(Math.min(ZOOM_MAX, Number((pxPerHour * 1.38).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        handleChangeZoomAnchored(Math.max(ZOOM_MIN, Number((pxPerHour * 0.72).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commandOpen,
    quickCaptureOpen,
    importModalState.open,
    statsOpen,
    weeklyReviewOpen,
    templatesOpen,
    settingsOpen,
    shortcutsOpen,
    contextMenu,
    activePopover,
    selectedIds.length,
    zenMode,
    focusedTaskId,
    pxPerHour,
    handleUndo,
    handleRedo,
    handleDuplicateNode,
    handleExitFocusOneLevel,
    scrollToNow,
    handleCreateQuickTask,
    handleChangeZoomAnchored,
  ]);

  const activePopoverNode = useMemo(
    () => (activePopover ? findNodeById(tasks, activePopover.nodeId) : null),
    [tasks, activePopover]
  );
  const activePopoverPath = useMemo(
    () => (activePopover ? findNodePath(tasks, activePopover.nodeId) : []),
    [tasks, activePopover]
  );
  const contextNode = useMemo(
    () => (contextMenu ? findNodeById(tasks, contextMenu.nodeId) : null),
    [tasks, contextMenu]
  );

  return (
    <div className={`pulso-workspace ${zenMode ? 'zen-mode' : ''}`}>
      {!zenMode && (
        <TopBar
          activeView={activeView}
          onChangeView={setActiveView}
          pxPerHour={pxPerHour}
          focusedPath={focusedPath}
          visiblePeriodLabel={visiblePeriodLabel}
          hideCompleted={hideCompleted}
          inboxCount={inboxItems.length}
          inboxOpen={inboxOpen}
          dayTimeProgressPct={dayTimeProgressPct}
          showTimeProgress={showTimeProgress}
          theme={theme}
          syncUsername={syncConfig?.username}
          kindFilter={kindFilter}
          spaceFilter={spaceFilter}
          tagFilter={tagFilter}
          availableSpaces={availableSpaces}
          availableTags={availableTags}
          allLists={allLists}
          listCounts={listCounts}
          hiddenLists={hiddenLists}
          onToggleListVisibility={handleToggleListVisibility}
          onSoloList={handleSoloList}
          onShowAllLists={handleShowAllLists}
          onCreateList={handleCreateList}
          onDeleteList={handleDeleteList}
          groupBy={groupBy}
          sortBy={sortBy}
          compactMode={compactMode}
          savedViews={savedViews}
          activeSavedViewId={activeSavedViewId}
          onChangeKindFilter={(k) => {
            setKindFilter(k);
            setActiveSavedViewId(null);
          }}
          onChangeSpaceFilter={(s) => {
            setSpaceFilter(s);
            setActiveSavedViewId(null);
          }}
          onChangeTagFilter={(t) => {
            setTagFilter(t);
            setActiveSavedViewId(null);
          }}
          onChangeGroupBy={(g) => {
            setGroupBy(g);
            setActiveSavedViewId(null);
          }}
          onChangeSortBy={(s) => {
            setSortBy(s);
            setActiveSavedViewId(null);
          }}
          onToggleCompact={() => setCompactMode((v) => !v)}
          onApplySavedView={(sv) => {
            setGroupBy(sv.groupBy);
            setSortBy(sv.sortBy);
            setKindFilter(sv.kindFilter);
            setSpaceFilter(sv.spaceFilter);
            setEnergyFilter(sv.energyFilter);
            setTagFilter(sv.tagFilter);
            setActiveSavedViewId(sv.id);
          }}
          onSaveCurrentView={() => {
            const name = `Visão ${savedViews.length + 1}`;
            const next: SavedView = {
              id: `sv-${Date.now()}`,
              name,
              groupBy,
              sortBy,
              kindFilter,
              spaceFilter,
              energyFilter,
              tagFilter,
            };
            setSavedViews((prev) => [...prev, next]);
            setActiveSavedViewId(next.id);
            showToast(`Visão "${name}" salva`);
          }}
          onNavigateBreadcrumb={handleNavigateBreadcrumb}
          onChangeZoom={(next) => handleChangeZoomAnchored(next)}
          onJumpToNow={() => {
            setActiveView('timeline');
            requestAnimationFrame(() => scrollToNow(true));
          }}
          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
          onCreateNew={() => handleCreateQuickTask('deadline')}
          onToggleInbox={() => setInboxOpen((v) => !v)}
          onOpenCommandPalette={() => setCommandOpen(true)}
          onToggleHideCompleted={() => {
            setHideCompleted((prev) => {
              const next = !prev;
              try {
                localStorage.setItem(HIDE_COMPLETED_KEY, next ? '1' : '0');
              } catch {
                // ignore
              }
              return next;
            });
          }}
          onOpenImportModal={(tab = 'ticktick') => setImportModalState({ open: true, tab })}
          onOpenStats={() => setStatsOpen(true)}
          onOpenWeeklyReview={() => setWeeklyReviewOpen(true)}
          onOpenTemplates={() => setTemplatesOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onToggleZenMode={() => setZenMode((v) => !v)}
          onCycleTheme={() =>
            setTheme((curr) => THEME_CYCLE[(THEME_CYCLE.indexOf(curr) + 1) % THEME_CYCLE.length])
          }
        />
      )}

      {zenMode && (
        <button type="button" className="zen-exit-pill" onClick={() => setZenMode(false)}>
          <Minimize2 size={12} />
          <span>Sair do Zen (Esc)</span>
        </button>
      )}

      <div className="workspace-main-body">
        {activeView === 'timeline' && (
          <TimelineCanvas
            nodes={displayedNodes}
            focusedTask={focusedTask}
            pxPerHour={pxPerHour}
            pastDays={pastDays}
            futureDays={futureDays}
            nowAt={nowAt}
            energyFilter={energyFilter}
            kindFilter={kindFilter}
            spaceFilter={spaceFilter}
            tagFilter={tagFilter}
            groupBy={groupBy}
            sortBy={sortBy}
            compactMode={compactMode}
            routineZones={routineZones}
            pulsingNodeId={pulseSession?.nodeId ?? null}
            highlightedNodeId={highlightedNodeId}
            selectedIds={selectedIds}
            scrollContainerRef={scrollContainerRef}
            predictedZoomScrollRef={predictedZoomScrollRef}
            onExtendHorizon={handleExtendHorizon}
            onChangeZoomAnchored={handleChangeZoomAnchored}
            onVisiblePeriodChange={setVisiblePeriodLabel}
            onFocusTask={handleFocusTask}
            onExitFocus={handleExitFocusOneLevel}
            onOpenNode={(nodeId, rect) => setActivePopover({ nodeId, rect })}
            onOpenContextMenu={(nodeId, x, y) => setContextMenu({ nodeId, x, y })}
            onToggleSelect={(nodeId, additive) => {
              setSelectedIds((prev) =>
                additive
                  ? prev.includes(nodeId)
                    ? prev.filter((id) => id !== nodeId)
                    : [...prev, nodeId]
                  : [nodeId]
              );
            }}
            onClearSelection={() => setSelectedIds([])}
            onBatchAction={handleBatchAction}
            onToggleExpand={handleToggleExpand}
            onToggleDone={handleToggleDone}
            onUpdateNode={handleUpdateNode}
            onUpdateNodeRange={handleUpdateNodeRange}
            onReorderNodes={handleReorderNodes}
            onDropInboxAt={handleDropInboxAt}
            onRescheduleOverdue={handleRescheduleOverdue}
            onCreateNodeRange={handleCreateNodeRange}
            onCreateQuickTask={() => handleCreateQuickTask('deadline')}
            onLoadSeedTasks={() => setTasks(createSeedTasks(new Date()))}
          />
        )}

        {activeView === 'eisenhower' && (
          <EisenhowerView
            tasks={tasks}
            nowAt={nowAt}
            onUpdateNode={handleUpdateNode}
            onOpenNode={(nodeId, rect) => setActivePopover({ nodeId, rect })}
            onStartPulse={(id) => handleStartPulse(id)}
          />
        )}

        {activeView === 'kanban' && (
          <KanbanView
            tasks={tasks}
            nowAt={nowAt}
            onUpdateNode={handleUpdateNode}
            onOpenNode={(nodeId, rect) => setActivePopover({ nodeId, rect })}
            onStartPulse={(id) => handleStartPulse(id)}
          />
        )}

        {activeView === 'calendar' && (
          <CalendarView
            tasks={tasks}
            nowAt={nowAt}
            onOpenNode={(nodeId, rect) => setActivePopover({ nodeId, rect })}
            onJumpToDayInHours={(dateIso) => {
              const activePast = ensureHorizonCoversDate(`${dateIso}T08:00`);
              setActiveView('timeline');
              setPxPerHour(34);
              requestAnimationFrame(() => {
                const el = scrollContainerRef.current;
                if (!el) return;
                const origin = startOfLocalDay(parseLocalDateTime(nowAt));
                origin.setDate(origin.getDate() - activePast);
                const hrs = diffMinutes(toLocalDateTime(origin), `${dateIso}T08:00`) / 60;
                el.scrollTo({ left: Math.max(0, hrs * 34 - 40), behavior: 'smooth' });
              });
            }}
          />
        )}

        {activeView === 'habits' && (
          <HabitsView
            tasks={tasks}
            nowAt={nowAt}
            onUpdateNode={handleUpdateNode}
            onOpenNode={(nodeId, rect) => setActivePopover({ nodeId, rect })}
            onCreateContinuous={() => handleCreateQuickTask('continuous')}
          />
        )}

        {inboxOpen && (
          <InboxDrawer
            items={inboxItems}
            onClose={() => setInboxOpen(false)}
            onAddInboxItem={(title) => {
              const newNode: TaskNode = {
                id: `inbox-${Date.now()}`,
                title,
                notes: '',
                color: 'indigo',
                pattern: 'dots',
                urgencyModel: 'linear',
                mode: 'checklist',
                kind: 'deadline',
                done: false,
                inbox: true,
                priority: 3,
                status: 'todo',
                startAt: `${toLocalISODate(nowDate)}T09:00`,
                endAt: `${toLocalISODate(nowDate)}T11:00`,
                children: [],
              };
              commitTasks((prev) => [newNode, ...prev]);
            }}
            onAutoSchedule={handleAutoScheduleInbox}
            onDelete={handleDeleteNode}
            onOpenNode={(id) =>
              setActivePopover({
                nodeId: id,
                rect: {
                  left: window.innerWidth - 460,
                  right: window.innerWidth - 320,
                  top: 80,
                  bottom: 130,
                  clickX: window.innerWidth - 380,
                },
              })
            }
          />
        )}
      </div>

      {pulseSession && pulsingNode && (
        <PulseSessionDock
          session={pulseSession}
          node={pulsingNode}
          nowAt={nowAt}
          dailyFocusedMinutes={dailyFocusedMinutes}
          dailyGoalMinutes={dailyGoalMinutes}
          onToggleRun={() =>
            setPulseSession((prev) => {
              if (!prev) return null;
              if (prev.running) {
                const extra = Math.max(0, Math.floor((Date.now() - prev.startedAtMs) / 1000));
                return { ...prev, running: false, elapsedBeforePauseSec: prev.elapsedBeforePauseSec + extra };
              }
              return { ...prev, running: true, startedAtMs: Date.now() };
            })
          }
          onChangeMode={(mode) =>
            setPulseSession((prev) =>
              prev
                ? {
                    ...prev,
                    mode,
                    durationSec: MODE_DURATIONS_SEC[mode],
                    startedAtMs: Date.now(),
                    elapsedBeforePauseSec: 0,
                    running: true,
                  }
                : null
            )
          }
          onChangeAmbient={(ambientSound: AmbientSound) =>
            setPulseSession((prev) => (prev ? { ...prev, ambientSound } : null))
          }
          onCompleteStep={handleToggleDone}
          onQuickIncrement={handleQuickIncrement}
          onFinish={handleFinishPulse}
          onOpenNode={(id) =>
            setActivePopover({
              nodeId: id,
              rect: {
                left: Math.max(16, window.innerWidth / 2 - 200),
                right: Math.min(window.innerWidth - 16, window.innerWidth / 2 + 200),
                top: window.innerHeight - 120,
                bottom: window.innerHeight - 60,
                clickX: window.innerWidth / 2,
              },
            })
          }
        />
      )}

      {statusToast && (
        <div className={`undo-toast ${pulseSession ? 'above-dock' : ''}`} role="status" aria-live="polite">
          <span className="undo-toast-text">{statusToast.message}</span>
          {statusToast.previousTasks && (
            <button
              type="button"
              className="undo-toast-btn"
              onClick={() => {
                if (statusToast.previousTasks) {
                  setTasks(statusToast.previousTasks);
                  if (statusToast.focusedTaskIdBefore !== undefined) {
                    setFocusedTaskId(statusToast.focusedTaskIdBefore);
                  }
                  setStatusToast(null);
                }
              }}
            >
              <RotateCcw size={12} />
              <span>Desfazer</span>
            </button>
          )}
          <button
            type="button"
            className="undo-toast-close"
            onClick={() => setStatusToast(null)}
            aria-label="Fechar aviso"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {contextMenu && contextNode && (
        <ContextMenu
          node={contextNode}
          x={contextMenu.x}
          y={contextMenu.y}
          mergeCandidates={contextMergeCandidates}
          onClose={() => setContextMenu(null)}
          onFocus={handleFocusTask}
          onStartPulse={(id) => handleStartPulse(id)}
          onMoveOrder={handleMoveNodeOrder}
          onMergeIntoLane={handleMergeIntoLane}
          onSeparateLane={handleSeparateLane}
          onDuplicate={handleDuplicateNode}
          onSplitBlocks={handleSplitBlocks}
          onReschedule={handleRescheduleNode}
          onToggleKind={(id) =>
            commitTasks((prev) =>
              updateNodeById(prev, id, (n) => ({
                ...n,
                kind: n.kind === 'continuous' ? 'deadline' : 'continuous',
                recurrence: n.kind === 'deadline' ? n.recurrence ?? { freq: 'daily' } : n.recurrence,
              }))
            )
          }
          onTogglePin={(id) =>
            commitTasks((prev) => updateNodeById(prev, id, (n) => ({ ...n, pinned: !n.pinned })))
          }
          onArchive={(id) => {
            commitTasks((prev) => updateNodeById(prev, id, (n) => ({ ...n, archived: true })));
            showToast('Linha arquivada');
          }}
          onDelete={handleDeleteNode}
        />
      )}

      {activePopover && activePopoverNode && (
        <AnchoredPopover
          node={activePopoverNode}
          allRootTasks={tasks}
          allLists={allLists}
          ancestorPath={activePopoverPath}
          onCreateList={handleCreateList}
          nowAt={nowAt}
          anchorRect={activePopover.rect}
          autoFocusTitle={activePopover.autoFocusTitle}
          isPulsing={pulseSession?.nodeId === activePopoverNode.id}
          onStartPulse={(id) => handleStartPulse(id)}
          onMoveOrder={handleMoveNodeOrder}
          onRescheduleNode={handleRescheduleNode}
          onUpdate={handleUpdateNode}
          onToggleDone={handleToggleDone}
          onDuplicate={handleDuplicateNode}
          onSplitBlocks={handleSplitBlocks}
          onSaveTemplate={handleSaveTemplate}
          onDelete={handleDeleteNode}
          onFocusNode={handleFocusTask}
          onSelectNode={(nodeId, rect) => setActivePopover({ nodeId, rect })}
          onClose={() => setActivePopover(null)}
        />
      )}

      {quickCaptureOpen && (
        <QuickCaptureModal
          onCreate={handleQuickCaptureCreate}
          onClose={() => setQuickCaptureOpen(false)}
        />
      )}

      {importModalState.open && (
        <ImportModal
          initialTab={importModalState.tab}
          existingTasks={tasks}
          onApplyImport={(nextTasks, msg) => {
            const snap = saveLocalSnapshot(tasks, 'Antes de importar');
            setSnapshots(snap);
            commitTasks(() => nextTasks);
            setFocusedTaskId(null);
            showToast(msg);
          }}
          onClose={() => setImportModalState((s) => ({ ...s, open: false }))}
        />
      )}

      {commandOpen && (
        <CommandPalette
          tasks={tasks}
          nowAt={nowAt}
          hideCompleted={hideCompleted}
          onJumpToNode={handleJumpToNode}
          onStartPulse={(id) => handleStartPulse(id)}
          onCreateNew={() => handleCreateQuickTask('deadline')}
          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
          onJumpToNow={() => {
            setActiveView('timeline');
            requestAnimationFrame(() => scrollToNow(true));
          }}
          onChangeView={setActiveView}
          onToggleHideCompleted={() => setHideCompleted((v) => !v)}
          onOpenImportTickTick={() => setImportModalState({ open: true, tab: 'ticktick' })}
          onOpenStats={() => setStatsOpen(true)}
          onOpenWeeklyReview={() => setWeeklyReviewOpen(true)}
          onOpenTemplates={() => setTemplatesOpen(true)}
          onToggleZen={() => setZenMode((v) => !v)}
          onCycleTheme={() =>
            setTheme((curr) => THEME_CYCLE[(THEME_CYCLE.indexOf(curr) + 1) % THEME_CYCLE.length])
          }
          onClose={() => setCommandOpen(false)}
        />
      )}

      {statsOpen && <StatsModal tasks={tasks} nowAt={nowAt} onClose={() => setStatsOpen(false)} />}

      {weeklyReviewOpen && (
        <WeeklyReviewModal
          tasks={tasks}
          nowAt={nowAt}
          onRescheduleNode={handleRescheduleNode}
          onTogglePin={(id) =>
            commitTasks((prev) => updateNodeById(prev, id, (n) => ({ ...n, pinned: !n.pinned })))
          }
          onArchiveDone={() => {
            commitTasks((prev) =>
              prev.map((n) =>
                n.kind === 'deadline' && getTaskProgress(n, nowAt) === 100
                  ? { ...n, archived: true }
                  : n
              )
            );
            showToast('Concluídas arquivadas');
          }}
          onClose={() => setWeeklyReviewOpen(false)}
        />
      )}

      {templatesOpen && (
        <TemplatesModal
          templates={templates}
          onUseTemplate={handleUseTemplate}
          onDeleteTemplate={(id) => setTemplates((prev) => prev.filter((t) => t.id !== id))}
          onClose={() => setTemplatesOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          theme={theme}
          onChangeTheme={setTheme}
          showTimeProgress={showTimeProgress}
          onToggleTimeProgress={() => setShowTimeProgress((v) => !v)}
          dailyGoalMinutes={dailyGoalMinutes}
          onChangeDailyGoal={setDailyGoalMinutes}
          routineZones={routineZones}
          onResetRoutineZones={() => setRoutineZones(DEFAULT_ROUTINE_ZONES)}
          snapshots={snapshots}
          onSaveSnapshotNow={() => {
            const next = saveLocalSnapshot(tasks, 'Snapshot manual');
            setSnapshots(next);
            showToast('Snapshot local salvo');
          }}
          onRestoreSnapshot={(snap) => {
            commitTasks(() => snap.tasks);
            showToast(`Restaurado: ${snap.label}`);
          }}
          syncConfig={syncConfig}
          syncBusy={syncBusy}
          syncError={syncError}
          onConnectGitHub={handleConnectGitHub}
          onSyncPush={handleSyncPush}
          onSyncPull={handleSyncPull}
          onDisconnectGitHub={handleDisconnectGitHub}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </div>
  );
}
