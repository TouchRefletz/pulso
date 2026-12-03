import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  Calendar,
  Eye,
  EyeOff,
  Feather,
  Flame,
  Grid2x2,
  Kanban,
  Maximize,
  Palette,
  Play,
  Plus,
  Search,
  Sparkles,
  Upload,
  Zap,
} from 'lucide-react';
import type { AppView, TaskNode } from '../types';
import { COLOR_THEMES, getTaskProgress, isTaskOverdue } from '../utils/models';
import { flattenTreeWithPath } from '../utils/tree';

interface CommandPaletteProps {
  tasks: TaskNode[];
  nowAt: string;
  hideCompleted: boolean;
  onJumpToNode: (nodeId: string) => void;
  onStartPulse: (nodeId: string) => void;
  onCreateNew: () => void;
  onOpenQuickCapture: () => void;
  onJumpToNow: () => void;
  onChangeView: (view: AppView) => void;
  onToggleHideCompleted: () => void;
  onOpenImportTickTick: () => void;
  onOpenStats: () => void;
  onOpenWeeklyReview: () => void;
  onOpenTemplates: () => void;
  onToggleZen: () => void;
  onCycleTheme: () => void;
  onClose: () => void;
}

type PaletteItem =
  | {
      kind: 'task';
      id: string;
      node: TaskNode;
      trail: string;
      progress: number;
    }
  | {
      kind: 'action';
      id: string;
      label: string;
      hint: string;
      icon: React.ReactNode;
      run: () => void;
    };

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function matchesOperators(node: TaskNode, rawQuery: string, nowAt: string): boolean {
  const parts = rawQuery.trim().split(/\s+/).filter(Boolean);
  const textTerms: string[] = [];

  for (const part of parts) {
    const low = normalizeText(part);
    if (low.startsWith('tipo:')) {
      const val = low.slice(5);
      if (val.startsWith('cont') && node.kind !== 'continuous') return false;
      if ((val.startsWith('unic') || val.startsWith('prazo')) && node.kind !== 'deadline') return false;
      continue;
    }
    if (low.startsWith('tag:')) {
      const t = low.slice(4);
      if (!(node.tags ?? []).some((x) => normalizeText(x).includes(t))) return false;
      continue;
    }
    if (low.startsWith('p:')) {
      const p = Number(low.slice(2));
      if ((node.priority ?? 3) !== p) return false;
      continue;
    }
    if (low.startsWith('energia:')) {
      const e = low.slice(8);
      const mapped = e.startsWith('alt') || e.startsWith('prof') ? 'high' : e.startsWith('lev') || e.startsWith('baix') ? 'low' : 'medium';
      if ((node.energy ?? 'medium') !== mapped) return false;
      continue;
    }
    if (low.startsWith('status:')) {
      const st = low.slice(7);
      if (!normalizeText(node.status ?? 'todo').includes(st)) return false;
      continue;
    }
    if (low === 'atrasada' || low === 'vencida') {
      if (!isTaskOverdue(node, nowAt)) return false;
      continue;
    }
    textTerms.push(low);
  }

  if (textTerms.length === 0) return true;
  const hay = normalizeText(
    `${node.title} ${node.notes || ''} ${node.trigger || ''} ${node.space || ''} ${(node.tags ?? []).join(' ')}`
  );
  return textTerms.every((term) => hay.includes(term));
}

export function CommandPalette({
  tasks,
  nowAt,
  hideCompleted,
  onJumpToNode,
  onStartPulse,
  onCreateNew,
  onOpenQuickCapture,
  onJumpToNow,
  onChangeView,
  onToggleHideCompleted,
  onOpenImportTickTick,
  onOpenStats,
  onOpenWeeklyReview,
  onOpenTemplates,
  onToggleZen,
  onCycleTheme,
  onClose,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const flatNodes = useMemo(() => flattenTreeWithPath(tasks), [tasks]);

  const items: PaletteItem[] = useMemo(() => {
    const q = normalizeText(query.trim());

    const actions: PaletteItem[] = [
      {
        kind: 'action',
        id: 'act-quick',
        label: 'Captura rápida em Português',
        hint: 'Q',
        icon: <Sparkles size={14} />,
        run: () => {
          onClose();
          onOpenQuickCapture();
        },
      },
      {
        kind: 'action',
        id: 'act-new',
        label: 'Nova tarefa na timeline',
        hint: 'N',
        icon: <Plus size={14} />,
        run: () => {
          onClose();
          onCreateNew();
        },
      },
      {
        kind: 'action',
        id: 'act-ticktick',
        label: 'Importar do TickTick (.csv) / .ics / Notion',
        hint: 'Importar',
        icon: <Upload size={14} />,
        run: () => {
          onClose();
          onOpenImportTickTick();
        },
      },
      {
        kind: 'action',
        id: 'act-now',
        label: 'Ir para Agora',
        hint: 'H',
        icon: <Calendar size={14} />,
        run: () => {
          onClose();
          onJumpToNow();
        },
      },
      {
        kind: 'action',
        id: 'act-v-timeline',
        label: 'Visão: Timeline',
        hint: '1',
        icon: <Calendar size={14} />,
        run: () => {
          onChangeView('timeline');
          onClose();
        },
      },
      {
        kind: 'action',
        id: 'act-v-eisenhower',
        label: 'Visão: Matriz de Eisenhower',
        hint: '2',
        icon: <Grid2x2 size={14} />,
        run: () => {
          onChangeView('eisenhower');
          onClose();
        },
      },
      {
        kind: 'action',
        id: 'act-v-kanban',
        label: 'Visão: Quadro Kanban',
        hint: '3',
        icon: <Kanban size={14} />,
        run: () => {
          onChangeView('kanban');
          onClose();
        },
      },
      {
        kind: 'action',
        id: 'act-v-habits',
        label: 'Visão: Contínuas & Heatmap 90d',
        hint: '5',
        icon: <Flame size={14} />,
        run: () => {
          onChangeView('habits');
          onClose();
        },
      },
      {
        kind: 'action',
        id: 'act-stats',
        label: 'Abrir Estatísticas & Tempo Real',
        hint: 'Stats',
        icon: <BarChart3 size={14} />,
        run: () => {
          onClose();
          onOpenStats();
        },
      },
      {
        kind: 'action',
        id: 'act-review',
        label: 'Iniciar Revisão Semanal',
        hint: 'Ritual',
        icon: <Sparkles size={14} />,
        run: () => {
          onClose();
          onOpenWeeklyReview();
        },
      },
      {
        kind: 'action',
        id: 'act-templates',
        label: 'Templates reutilizáveis',
        hint: 'Notion',
        icon: <Bookmark size={14} />,
        run: () => {
          onClose();
          onOpenTemplates();
        },
      },
      {
        kind: 'action',
        id: 'act-zen',
        label: 'Alternar Modo Zen',
        hint: 'Z',
        icon: <Maximize size={14} />,
        run: () => {
          onToggleZen();
          onClose();
        },
      },
      {
        kind: 'action',
        id: 'act-theme',
        label: 'Trocar Tema (Obsidian / Graphite / OLED / Claro)',
        hint: 'Tema',
        icon: <Palette size={14} />,
        run: () => {
          onCycleTheme();
          onClose();
        },
      },
      {
        kind: 'action',
        id: 'act-hide-completed',
        label: hideCompleted ? 'Mostrar tarefas concluídas' : 'Ocultar tarefas concluídas',
        hint: 'Filtro',
        icon: hideCompleted ? <Eye size={14} /> : <EyeOff size={14} />,
        run: () => {
          onToggleHideCompleted();
          onClose();
        },
      },
    ];

    const matchingTasks: PaletteItem[] = flatNodes
      .filter(({ node }) => !node.archived && matchesOperators(node, query, nowAt))
      .slice(0, q ? 14 : 6)
      .map(({ node, path }) => ({
        kind: 'task',
        id: `task-${node.id}`,
        node,
        trail:
          path.length > 1
            ? path
                .slice(0, -1)
                .map((p) => p.title)
                .join(' › ')
            : '',
        progress: getTaskProgress(node, nowAt),
      }));

    const matchingActions = q
      ? actions.filter((a) => a.kind === 'action' && normalizeText(a.label).includes(q))
      : actions;

    return [...matchingTasks, ...matchingActions];
  }, [
    query,
    flatNodes,
    nowAt,
    hideCompleted,
    onClose,
    onCreateNew,
    onOpenQuickCapture,
    onJumpToNow,
    onChangeView,
    onToggleHideCompleted,
    onOpenImportTickTick,
    onOpenStats,
    onOpenWeeklyReview,
    onOpenTemplates,
    onToggleZen,
    onCycleTheme,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.kind === 'task') {
      onJumpToNode(item.node.id);
    } else {
      item.run();
    }
  };

  return (
    <div className="cmd-palette-backdrop" onClick={onClose}>
      <div
        className="cmd-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Buscar tarefas e comandos"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSelectedIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSelectedIndex((prev) =>
              items.length ? (prev - 1 + items.length) % items.length : 0
            );
          } else if (e.key === 'Enter') {
            e.preventDefault();
            executeItem(items[selectedIndex]);
          }
        }}
      >
        <div className="cmd-search-row">
          <Search size={15} className="cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-search-input"
            placeholder="Buscar ou usar operadores: tipo:continua, p:1, tag:estudos, atrasada..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="cmd-esc-kbd">ESC</kbd>
        </div>

        <div className="cmd-results-list">
          {items.length === 0 ? (
            <div className="cmd-empty">Nenhum resultado encontrado para "{query}".</div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              if (item.kind === 'task') {
                const theme = COLOR_THEMES[item.node.color];
                return (
                  <div
                    key={item.id}
                    className={`cmd-item ${isSelected ? 'selected' : ''}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => onJumpToNode(item.node.id)}
                  >
                    <span
                      className="popover-color-dot"
                      style={{ backgroundColor: theme.swatch }}
                    />
                    <div className="cmd-item-text">
                      <div className="cmd-item-title-row">
                        <span className="cmd-item-title">{item.node.title}</span>
                        <span className={`cmd-kind-badge ${item.node.kind}`}>
                          {item.node.kind === 'continuous' ? 'Contínua' : 'Prazo'}
                        </span>
                        {item.node.energy === 'high' && (
                          <span className="cmd-energy-tag high">
                            <Zap size={10} /> Profundo
                          </span>
                        )}
                        {item.node.energy === 'low' && (
                          <span className="cmd-energy-tag low">
                            <Feather size={10} /> Leve
                          </span>
                        )}
                      </div>
                      {item.trail && <div className="cmd-item-trail">{item.trail}</div>}
                    </div>
                    <span className="cmd-item-pct tabular-nums">{item.progress}%</span>
                    <button
                      type="button"
                      className="cmd-pulse-btn"
                      title="Iniciar Modo Pulso nesta tarefa"
                      aria-label={`Iniciar Modo Pulso em ${item.node.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose();
                        onStartPulse(item.node.id);
                      }}
                    >
                      <Play size={11} />
                    </button>
                  </div>
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  className={`cmd-item action ${isSelected ? 'selected' : ''}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={item.run}
                >
                  <span className="cmd-action-icon">{item.icon}</span>
                  <span className="cmd-item-title">{item.label}</span>
                  <kbd className="cmd-action-hint">{item.hint}</kbd>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
