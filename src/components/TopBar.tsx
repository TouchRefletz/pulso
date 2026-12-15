import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  Eye,
  EyeOff,
  Flame,
  Grid2x2,
  HelpCircle,
  Inbox,
  Kanban,
  Keyboard,
  ListFilter,
  Maximize,
  MoreHorizontal,
  Palette,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  type AppView,
  DEFAULT_LIST_NAME,
  type GroupByMode,
  type SavedView,
  type SortByMode,
  type TaskKind,
  type TaskNode,
  type ThemeMode,
} from '../types';

export type ZoomPreset = 'hours' | 'days' | 'week' | 'month';

export const ZOOM_MIN = 1.4;
export const ZOOM_MAX = 240;

export const ZOOM_PRESETS: Array<{ id: ZoomPreset; label: string; pxPerHour: number }> = [
  { id: 'hours', label: 'Horas', pxPerHour: 52 },
  { id: 'days', label: 'Dias', pxPerHour: 14 },
  { id: 'week', label: 'Semana', pxPerHour: 5.5 },
  { id: 'month', label: 'Mês', pxPerHour: 2.1 },
];

const VIEW_TABS: Array<{ id: AppView; label: string; icon: typeof CalendarDays; keyHint: string }> = [
  { id: 'timeline', label: 'Timeline', icon: CalendarDays, keyHint: '1' },
  { id: 'eisenhower', label: 'Matriz', icon: Grid2x2, keyHint: '2' },
  { id: 'kanban', label: 'Quadro', icon: Kanban, keyHint: '3' },
  { id: 'calendar', label: 'Mês', icon: CalendarDays, keyHint: '4' },
  { id: 'habits', label: 'Contínuas', icon: Flame, keyHint: '5' },
];

interface TopBarProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  pxPerHour: number;
  focusedPath: TaskNode[];
  visiblePeriodLabel: string;
  hideCompleted: boolean;
  inboxCount: number;
  inboxOpen: boolean;
  dayTimeProgressPct: number;
  showTimeProgress: boolean;
  theme: ThemeMode;
  syncUsername?: string;
  // Filter popover state
  kindFilter: TaskKind | 'all';
  spaceFilter: string | 'all';
  tagFilter: string | 'all';
  availableSpaces: string[];
  availableTags: string[];
  allLists: string[];
  listCounts: Record<string, number>;
  hiddenLists: string[];
  onToggleListVisibility: (name: string) => void;
  onSoloList: (name: string) => void;
  onShowAllLists: () => void;
  onCreateList: (name: string) => void;
  onDeleteList: (name: string) => void;
  groupBy: GroupByMode;
  sortBy: SortByMode;
  compactMode: boolean;
  showRoutineZones: boolean;
  savedViews: SavedView[];
  activeSavedViewId: string | null;
  onChangeKindFilter: (k: TaskKind | 'all') => void;
  onChangeSpaceFilter: (s: string | 'all') => void;
  onChangeTagFilter: (t: string | 'all') => void;
  onChangeGroupBy: (g: GroupByMode) => void;
  onChangeSortBy: (s: SortByMode) => void;
  onToggleCompact: () => void;
  onToggleRoutineZones: () => void;
  onApplySavedView: (sv: SavedView) => void;
  onSaveCurrentView: () => void;
  onNavigateBreadcrumb: (taskId: string | null) => void;
  onChangeZoom: (nextPxPerHour: number) => void;
  onJumpToNow: () => void;
  onOpenQuickCapture: () => void;
  onCreateNew: () => void;
  onToggleInbox: () => void;
  onOpenCommandPalette: () => void;
  onToggleHideCompleted: () => void;
  onOpenImportModal: (defaultTab?: 'ticktick' | 'ics' | 'markdown' | 'json' | 'export') => void;
  onOpenStats: () => void;
  onOpenWeeklyReview: () => void;
  onOpenTemplates: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onToggleZenMode: () => void;
  onCycleTheme: () => void;
}

export function TopBar({
  activeView,
  onChangeView,
  pxPerHour,
  focusedPath,
  visiblePeriodLabel,
  hideCompleted,
  inboxCount,
  inboxOpen,
  dayTimeProgressPct,
  showTimeProgress,
  theme,
  syncUsername,
  kindFilter,
  spaceFilter,
  tagFilter,
  availableSpaces,
  availableTags,
  allLists,
  listCounts,
  hiddenLists,
  onToggleListVisibility,
  onSoloList,
  onShowAllLists,
  onCreateList,
  onDeleteList,
  groupBy,
  sortBy,
  compactMode,
  showRoutineZones,
  savedViews,
  activeSavedViewId,
  onChangeKindFilter,
  onChangeSpaceFilter,
  onChangeTagFilter,
  onChangeGroupBy,
  onChangeSortBy,
  onToggleCompact,
  onToggleRoutineZones,
  onApplySavedView,
  onSaveCurrentView,
  onNavigateBreadcrumb,
  onChangeZoom,
  onJumpToNow,
  onOpenQuickCapture,
  onCreateNew,
  onToggleInbox,
  onOpenCommandPalette,
  onToggleHideCompleted,
  onOpenImportModal,
  onOpenStats,
  onOpenWeeklyReview,
  onOpenTemplates,
  onOpenSettings,
  onOpenShortcuts,
  onToggleZenMode,
  onCycleTheme,
}: TopBarProps) {
  const headerRef = useRef<HTMLElement>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterAdvancedOpen, setFilterAdvancedOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAdvancedOpen, setMenuAdvancedOpen] = useState(false);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const syncHeight = () => {
      document.documentElement.style.setProperty('--topbar-height', `${el.offsetHeight}px`);
    };
    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen && !filterOpen && !viewMenuOpen && !listsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setFilterOpen(false);
        setViewMenuOpen(false);
        setListsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, filterOpen, viewMenuOpen, listsOpen]);

  const visibleLists = allLists.filter((l) => !hiddenLists.includes(l));
  const listsLabel =
    hiddenLists.length === 0
      ? 'Listas'
      : visibleLists.length === 1
      ? visibleLists[0].length > 14
        ? `${visibleLists[0].slice(0, 12)}…`
        : visibleLists[0]
      : `Listas (${visibleLists.length}/${allLists.length})`;

  const activePreset = ZOOM_PRESETS.reduce((closest, preset) => {
    const dCurr = Math.abs(Math.log(preset.pxPerHour) - Math.log(pxPerHour));
    const dBest = Math.abs(Math.log(closest.pxPerHour) - Math.log(pxPerHour));
    return dCurr < dBest ? preset : closest;
  }, ZOOM_PRESETS[0]);

  const activeViewMeta = VIEW_TABS.find((v) => v.id === activeView) ?? VIEW_TABS[0];
  const ActiveViewIcon = activeViewMeta.icon;
  const hasCustomFilters =
    kindFilter !== 'all' ||
    spaceFilter !== 'all' ||
    tagFilter !== 'all' ||
    groupBy !== 'kind' ||
    sortBy !== 'urgency' ||
    compactMode ||
    hideCompleted;

  return (
    <header ref={headerRef} className="topbar">
      {showTimeProgress && (
        <div
          className="topbar-day-progress"
          title={`${dayTimeProgressPct}% do dia decorrido`}
          aria-hidden="true"
        >
          <div className="topbar-day-progress-fill" style={{ width: `${dayTimeProgressPct}%` }} />
        </div>
      )}

      <div className="topbar-left">
        {focusedPath.length === 0 ? (
          <div className="topbar-brand-lockup">
            <span className="pulso-bars-glyph" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="topbar-brand">Pulso</span>

            <div className="topbar-view-wrap">
              <button
                type="button"
                className={`topbar-view-btn ${viewMenuOpen ? 'open' : ''}`}
                aria-expanded={viewMenuOpen}
                aria-label="Alternar visão"
                onClick={() => {
                  setFilterOpen(false);
                  setMenuOpen(false);
                  setListsOpen(false);
                  setViewMenuOpen((v) => !v);
                }}
              >
                <ActiveViewIcon size={12} />
                <span>{activeViewMeta.label}</span>
                <ChevronDown size={12} className="view-caret" />
              </button>

              {viewMenuOpen && (
                <>
                  <div className="popover-clickaway" onClick={() => setViewMenuOpen(false)} />
                  <div className="topbar-view-popover" role="menu" aria-label="Visões">
                    {VIEW_TABS.map((v) => {
                      const Icon = v.icon;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={activeView === v.id}
                          className={`topbar-menu-item ${activeView === v.id ? 'highlight' : ''}`}
                          onClick={() => {
                            onChangeView(v.id);
                            setViewMenuOpen(false);
                          }}
                        >
                          <Icon size={13} />
                          <span style={{ flex: 1 }}>{v.label}</span>
                          <kbd className="menu-kbd">{v.keyHint}</kbd>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {visiblePeriodLabel && (
              <>
                <span className="topbar-dot-sep" aria-hidden="true">·</span>
                <span className="topbar-month">{visiblePeriodLabel}</span>
              </>
            )}
          </div>
        ) : (
          <nav className="topbar-breadcrumbs" aria-label="Caminho da tarefa focada">
            <button
              type="button"
              className="breadcrumb-btn"
              onClick={() => onNavigateBreadcrumb(null)}
            >
              Pulso
            </button>
            {focusedPath.map((node, idx) => {
              const isLast = idx === focusedPath.length - 1;
              return (
                <span key={node.id} className="breadcrumb-seg">
                  <ChevronRight size={13} className="breadcrumb-sep" />
                  <button
                    type="button"
                    className={`breadcrumb-btn ${isLast ? 'current' : ''}`}
                    title={node.title}
                    onClick={() => onNavigateBreadcrumb(node.id)}
                  >
                    {node.title}
                  </button>
                </span>
              );
            })}
          </nav>
        )}
      </div>

      {activeView === 'timeline' && (
        <div className="topbar-center">
          {visiblePeriodLabel && (
            <span className="mobile-period-pill" aria-label="Período visível">
              {visiblePeriodLabel}
            </span>
          )}
          <div className="unified-zoom-pill calm" role="group" aria-label="Escala de zoom">
            <div className="zoom-pill-presets">
              {ZOOM_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-btn ${activePreset.id === preset.id ? 'active' : ''}`}
                  onClick={() => onChangeZoom(preset.pxPerHour)}
                  title={`Escala ${preset.label} (use + / - ou Alt+Scroll para zoom fino)`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="topbar-right">
        {activeView === 'timeline' && (
          <button
            type="button"
            className="topbar-today-btn"
            onClick={onJumpToNow}
            title="Centralizar em Agora (H)"
          >
            <span className="now-dot" />
            <span>Hoje</span>
          </button>
        )}

        <div className="topbar-menu-wrap">
          <button
            type="button"
            className={`topbar-icon-btn ${listsOpen ? 'open' : ''}`}
            onClick={() => {
              setViewMenuOpen(false);
              setFilterOpen(false);
              setMenuOpen(false);
              setListsOpen((v) => !v);
            }}
            aria-expanded={listsOpen}
            aria-label="Gerenciar listas"
            title="Filtrar e organizar listas na timeline"
          >
            <ListFilter size={13} />
            <span className="topbar-btn-label">{listsLabel}</span>
            {hiddenLists.length > 0 && <span className="topbar-filter-dot" aria-hidden="true" />}
          </button>

          {listsOpen && (
            <>
              <div className="popover-clickaway" onClick={() => setListsOpen(false)} />
              <div className="topbar-lists-popover" role="dialog" aria-label="Listas de tarefas">
                <div className="lists-pop-header">
                  <span className="filter-pop-label">Listas na Timeline</span>
                  {hiddenLists.length > 0 && (
                    <button
                      type="button"
                      className="lists-show-all-btn"
                      onClick={onShowAllLists}
                    >
                      Mostrar todas
                    </button>
                  )}
                </div>

                <div className="lists-pop-rows">
                  {allLists.map((name) => {
                    const isVisible = !hiddenLists.includes(name);
                    const isSolo = isVisible && visibleLists.length === 1;
                    const count = listCounts[name] ?? 0;
                    const isDefault = name === DEFAULT_LIST_NAME;
                    return (
                      <div key={name} className={`lists-pop-row ${!isVisible ? 'hidden-row' : ''}`}>
                        <button
                          type="button"
                          className={`lists-vis-btn ${isVisible ? 'visible' : ''}`}
                          onClick={() => onToggleListVisibility(name)}
                          title={isVisible ? `Ocultar "${name}"` : `Mostrar "${name}"`}
                          aria-label={isVisible ? `Ocultar ${name}` : `Mostrar ${name}`}
                        >
                          {isVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                        </button>

                        <button
                          type="button"
                          className={`lists-name-btn ${isSolo ? 'solo' : ''}`}
                          onClick={() => onSoloList(name)}
                          title={isSolo ? 'Voltar a mostrar todas' : `Ver apenas "${name}"`}
                        >
                          <span className="lists-name-text">{name}</span>
                          {isDefault && <span className="lists-default-tag">Padrão</span>}
                          <span className="lists-count-pill tabular-nums">{count}</span>
                        </button>

                        {!isDefault && (
                          <button
                            type="button"
                            className="lists-del-btn"
                            onClick={() => onDeleteList(name)}
                            title={`Excluir "${name}" (move itens para ${DEFAULT_LIST_NAME})`}
                            aria-label={`Excluir lista ${name}`}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <form
                  className="lists-create-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newListName.trim()) return;
                    onCreateList(newListName);
                    setNewListName('');
                  }}
                >
                  <input
                    type="text"
                    className="apple-small-input"
                    style={{ flex: 1, minWidth: 0 }}
                    placeholder="+ Nova lista (ex: Vontades)..."
                    value={newListName}
                    onChange={(e) => setNewListName(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="trello-add-sub-btn"
                    disabled={!newListName.trim()}
                  >
                    Criar
                  </button>
                </form>
              </div>
            </>
          )}
        </div>

        {activeView === 'timeline' && (
          <div className="topbar-menu-wrap">
            <button
              type="button"
              className={`topbar-icon-btn ${filterOpen ? 'open' : ''}`}
              onClick={() => {
                setViewMenuOpen(false);
                setListsOpen(false);
                setMenuOpen(false);
                setFilterOpen((v) => !v);
              }}
              aria-expanded={filterOpen}
              aria-label="Filtros e organização"
              title="Filtros, visões e ordenação"
            >
              <SlidersHorizontal size={13} />
              <span className="topbar-btn-label">Filtros</span>
              {hasCustomFilters && <span className="topbar-filter-dot" aria-hidden="true" />}
            </button>

            {filterOpen && (
              <>
                <div className="popover-clickaway" onClick={() => setFilterOpen(false)} />
                <div className="topbar-filter-popover" role="dialog" aria-label="Filtros da timeline">
                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Visões</span>
                    <div className="filter-pop-chips">
                      {savedViews.map((sv) => (
                        <button
                          key={sv.id}
                          type="button"
                          className={`saved-view-chip ${activeSavedViewId === sv.id ? 'active' : ''}`}
                          onClick={() => onApplySavedView(sv)}
                        >
                          {sv.name}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="saved-view-add"
                        onClick={onSaveCurrentView}
                        title="Salvar combinação atual"
                      >
                        <Plus size={11} /> Salvar
                      </button>
                    </div>
                  </div>

                  <div className="filter-pop-grid">
                    <label className="filter-pop-field">
                      <span>Natureza</span>
                      <select
                        className="subbar-select"
                        value={kindFilter}
                        onChange={(e) => onChangeKindFilter(e.target.value as TaskKind | 'all')}
                      >
                        <option value="all">Prazo + Contínuas</option>
                        <option value="continuous">Só Contínuas</option>
                        <option value="deadline">Só Prazo Único</option>
                      </select>
                    </label>

                    {availableSpaces.length > 0 && (
                      <label className="filter-pop-field">
                        <span>Espaço</span>
                        <select
                          className="subbar-select"
                          value={spaceFilter}
                          onChange={(e) => onChangeSpaceFilter(e.target.value)}
                        >
                          <option value="all">Todos espaços</option>
                          {availableSpaces.map((sp) => (
                            <option key={sp} value={sp}>{sp}</option>
                          ))}
                        </select>
                      </label>
                    )}

                    {availableTags.length > 0 && (
                      <label className="filter-pop-field">
                        <span>Tag</span>
                        <select
                          className="subbar-select"
                          value={tagFilter}
                          onChange={(e) => onChangeTagFilter(e.target.value)}
                        >
                          <option value="all">Todas tags</option>
                          {availableTags.map((t) => (
                            <option key={t} value={t}>#{t}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>

                  <button
                    type="button"
                    className="advanced-toggle-btn"
                    aria-expanded={filterAdvancedOpen}
                    onClick={() => setFilterAdvancedOpen((v) => !v)}
                  >
                    <span>Avançado (agrupar, ordenar, densidade)</span>
                    <ChevronRight
                      size={13}
                      className={`adv-chevron ${filterAdvancedOpen ? 'open' : ''}`}
                    />
                  </button>

                  {filterAdvancedOpen && (
                    <div className="advanced-section-body">
                      <label className="filter-pop-field">
                        <span>Agrupar</span>
                        <select
                          className="subbar-select"
                          value={groupBy}
                          onChange={(e) => onChangeGroupBy(e.target.value as GroupByMode)}
                        >
                          <option value="kind">Contínuas / Prazo</option>
                          <option value="horizon">Horizonte de Prioridade</option>
                          <option value="space">Espaço</option>
                          <option value="priority">Prioridade</option>
                          <option value="energy">Energia</option>
                          <option value="none">Sem agrupamento</option>
                        </select>
                      </label>

                      <label className="filter-pop-field">
                        <span>Ordenar</span>
                        <select
                          className="subbar-select"
                          value={sortBy}
                          onChange={(e) => onChangeSortBy(e.target.value as SortByMode)}
                        >
                          <option value="urgency">Urgência</option>
                          <option value="deadline">Prazo</option>
                          <option value="start">Início</option>
                          <option value="progress">Progresso</option>
                          <option value="manual">Manual</option>
                        </select>
                      </label>

                      <div className="filter-pop-toggles">
                        <button
                          type="button"
                          className={`subbar-compact-btn ${compactMode ? 'active' : ''}`}
                          onClick={onToggleCompact}
                        >
                          {compactMode ? 'Compacto ✓' : 'Modo compacto'}
                        </button>
                        <button
                          type="button"
                          className={`subbar-compact-btn ${hideCompleted ? 'active' : ''}`}
                          onClick={onToggleHideCompleted}
                        >
                          {hideCompleted ? 'Concluídas ocultas ✓' : 'Ocultar concluídas'}
                        </button>
                        <button
                          type="button"
                          className={`subbar-compact-btn ${showRoutineZones ? 'active' : ''}`}
                          onClick={onToggleRoutineZones}
                          title="Mostrar ou ocultar faixas sutis no fundo (Descanso, Foco Matinal e Noite) na escala de horas"
                        >
                          {showRoutineZones ? 'Faixas de rotina ✓' : 'Faixas de rotina'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          className="topbar-primary-btn"
          onClick={onCreateNew}
          title="Nova tarefa (N)"
        >
          <Plus size={14} strokeWidth={2.2} />
          <span>Nova</span>
        </button>

        <div className="topbar-menu-wrap">
          <button
            type="button"
            className={`topbar-icon-btn compact ${menuOpen || inboxOpen ? 'open' : ''}`}
            onClick={() => {
              setViewMenuOpen(false);
              setListsOpen(false);
              setFilterOpen(false);
              setMenuOpen((v) => !v);
            }}
            aria-expanded={menuOpen}
            aria-label="Mais ferramentas"
            title="Busca, Inbox, TickTick e opções avançadas"
          >
            <MoreHorizontal size={15} />
            {inboxCount > 0 && <span className="topbar-menu-dot" aria-hidden="true" />}
          </button>

          {menuOpen && (
            <>
              <div className="popover-clickaway" onClick={() => setMenuOpen(false)} />
              <div className="topbar-menu-popover" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="topbar-menu-item"
                  onClick={() => {
                    onOpenQuickCapture();
                    setMenuOpen(false);
                  }}
                >
                  <Sparkles size={14} />
                  <span style={{ flex: 1 }}>Captura rápida</span>
                  <kbd className="menu-kbd">Q</kbd>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="topbar-menu-item"
                  onClick={() => {
                    onOpenCommandPalette();
                    setMenuOpen(false);
                  }}
                >
                  <Search size={14} />
                  <span style={{ flex: 1 }}>Buscar &amp; comandos</span>
                  <kbd className="menu-kbd">⌘K</kbd>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="topbar-menu-item"
                  onClick={() => {
                    onToggleInbox();
                    setMenuOpen(false);
                  }}
                >
                  <Inbox size={14} />
                  <span style={{ flex: 1 }}>Inbox sem data</span>
                  {inboxCount > 0 && <span className="inbox-dot-count tabular-nums">{inboxCount}</span>}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="topbar-menu-item highlight"
                  onClick={() => {
                    onOpenImportModal('ticktick');
                    setMenuOpen(false);
                  }}
                >
                  <Upload size={14} />
                  <span>Importar TickTick / ICS / Notas</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="topbar-menu-item"
                  onClick={() => {
                    onOpenSettings();
                    setMenuOpen(false);
                  }}
                >
                  <Cloud size={14} style={syncUsername ? { color: 'var(--apple-green)' } : undefined} />
                  <span style={{ flex: 1 }}>
                    {syncUsername ? `Sincronização (@${syncUsername})` : 'Sincronizar conta GitHub'}
                  </span>
                </button>

                <div className="topbar-menu-divider" />

                <button
                  type="button"
                  className="advanced-toggle-btn in-menu"
                  aria-expanded={menuAdvancedOpen}
                  onClick={() => setMenuAdvancedOpen((v) => !v)}
                >
                  <span>Avançado</span>
                  <ChevronRight
                    size={13}
                    className={`adv-chevron ${menuAdvancedOpen ? 'open' : ''}`}
                  />
                </button>

                {menuAdvancedOpen && (
                  <div className="topbar-menu-advanced-group">
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onOpenStats();
                        setMenuOpen(false);
                      }}
                    >
                      <BarChart3 size={14} />
                      <span>Estatísticas &amp; Tempo Real</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onOpenWeeklyReview();
                        setMenuOpen(false);
                      }}
                    >
                      <Sparkles size={14} />
                      <span>Revisão Semanal</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onOpenTemplates();
                        setMenuOpen(false);
                      }}
                    >
                      <Bookmark size={14} />
                      <span>Templates reutilizáveis</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onOpenImportModal('export');
                        setMenuOpen(false);
                      }}
                    >
                      <Download size={14} />
                      <span>Exportar (CSV, ICS, MD, SVG)</span>
                    </button>

                    <div className="topbar-menu-divider" />

                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={hideCompleted}
                      className="topbar-menu-item"
                      onClick={() => {
                        onToggleHideCompleted();
                        setMenuOpen(false);
                      }}
                    >
                      {hideCompleted ? <Eye size={14} /> : <EyeOff size={14} />}
                      <span style={{ flex: 1 }}>Ocultar concluídas</span>
                      {hideCompleted && <Check size={13} style={{ color: 'var(--apple-blue)' }} />}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onCycleTheme();
                        setMenuOpen(false);
                      }}
                    >
                      <Palette size={14} />
                      <span style={{ flex: 1 }}>Tema: {theme}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onToggleZenMode();
                        setMenuOpen(false);
                      }}
                    >
                      <Maximize size={14} />
                      <span style={{ flex: 1 }}>Modo Zen</span>
                      <kbd className="menu-kbd">Z</kbd>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onOpenSettings();
                        setMenuOpen(false);
                      }}
                    >
                      <HelpCircle size={14} />
                      <span>Ajustes, Rotinas &amp; Snapshots</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-menu-item"
                      onClick={() => {
                        onOpenShortcuts();
                        setMenuOpen(false);
                      }}
                    >
                      <Keyboard size={14} />
                      <span style={{ flex: 1 }}>Atalhos</span>
                      <kbd className="menu-kbd">?</kbd>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
