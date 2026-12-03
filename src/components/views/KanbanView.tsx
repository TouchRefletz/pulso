import { useMemo, useState } from 'react';
import { Play, Repeat } from 'lucide-react';
import type { AnchorRect, TaskNode, TaskPriority, TaskStatus } from '../../types';
import { COLOR_THEMES, PRIORITY_SPECS, STATUS_SPECS, getTaskProgress } from '../../utils/models';

interface KanbanViewProps {
  tasks: TaskNode[];
  nowAt: string;
  onUpdateNode: (updated: TaskNode) => void;
  onOpenNode: (nodeId: string, rect: AnchorRect) => void;
  onStartPulse: (nodeId: string) => void;
}

type KanbanGroup = 'status' | 'priority' | 'space';

export function KanbanView({
  tasks,
  nowAt,
  onUpdateNode,
  onOpenNode,
  onStartPulse,
}: KanbanViewProps) {
  const [groupMode, setGroupMode] = useState<KanbanGroup>('status');
  const [dragId, setDragId] = useState<string | null>(null);

  const activeTasks = useMemo(
    () => tasks.filter((t) => !t.archived && !t.inbox),
    [tasks]
  );

  const columns = useMemo(() => {
    if (groupMode === 'status') {
      return STATUS_SPECS.map((s) => ({
        id: s.id,
        title: s.label,
        color: s.color,
        items: activeTasks.filter((t) => (t.status ?? 'todo') === s.id),
      }));
    }
    if (groupMode === 'priority') {
      return PRIORITY_SPECS.map((p) => ({
        id: String(p.id),
        title: `${p.short} · ${p.label}`,
        color: p.color,
        items: activeTasks.filter((t) => (t.priority ?? 3) === p.id),
      }));
    }
    const spaces = Array.from(
      new Set(activeTasks.map((t) => t.space?.trim() || 'Geral'))
    );
    return spaces.map((sp) => ({
      id: sp,
      title: sp,
      color: '#0A84FF',
      items: activeTasks.filter((t) => (t.space?.trim() || 'Geral') === sp),
    }));
  }, [activeTasks, groupMode]);

  const handleDropToCol = (colId: string) => {
    if (!dragId) return;
    const node = activeTasks.find((t) => t.id === dragId);
    setDragId(null);
    if (!node) return;

    if (groupMode === 'status') {
      const nextStatus = colId as TaskStatus;
      onUpdateNode({
        ...node,
        status: nextStatus,
        done: nextStatus === 'done' ? true : node.done,
      });
    } else if (groupMode === 'priority') {
      onUpdateNode({ ...node, priority: Number(colId) as TaskPriority });
    } else {
      onUpdateNode({ ...node, space: colId === 'Geral' ? '' : colId });
    }
  };

  return (
    <section className="alt-view-shell" aria-label="Quadro Kanban">
      <div className="alt-view-header">
        <div>
          <h1 className="alt-view-title">Quadro Visual</h1>
          <p className="alt-view-sub">Arraste os cartões entre colunas para atualizar fluxo, prioridade ou espaço</p>
        </div>

        <div className="mode-mini-switch">
          <button type="button" className={groupMode === 'status' ? 'active' : ''} onClick={() => setGroupMode('status')}>
            Por Status
          </button>
          <button type="button" className={groupMode === 'priority' ? 'active' : ''} onClick={() => setGroupMode('priority')}>
            Por Prioridade
          </button>
          <button type="button" className={groupMode === 'space' ? 'active' : ''} onClick={() => setGroupMode('space')}>
            Por Espaço
          </button>
        </div>
      </div>

      <div className="kanban-board">
        {columns.map((col) => (
          <div
            key={col.id}
            className="kanban-column"
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDropToCol(col.id)}
          >
            <div className="kanban-col-header">
              <span className="quadrant-dot" style={{ backgroundColor: col.color }} />
              <span className="kanban-col-title">{col.title}</span>
              <span className="quadrant-count tabular-nums">{col.items.length}</span>
            </div>

            <div className="kanban-col-cards">
              {col.items.map((node) => {
                const theme = COLOR_THEMES[node.color];
                const prog = getTaskProgress(node, nowAt);
                return (
                  <div
                    key={node.id}
                    draggable
                    onDragStart={() => setDragId(node.id)}
                    className="alt-task-card"
                    style={{ borderLeftColor: theme.swatch }}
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
                  >
                    <div className="alt-card-top">
                      <span className="alt-card-title">{node.title}</span>
                      <button
                        type="button"
                        className="alt-card-pulse"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartPulse(node.id);
                        }}
                        title="Iniciar Modo Pulso"
                      >
                        <Play size={10} />
                      </button>
                    </div>

                    <div className="alt-card-meta tabular-nums">
                      <span>
                        {node.kind === 'continuous' && <Repeat size={10} style={{ marginRight: 4 }} />}
                        {node.space || (node.kind === 'continuous' ? 'Contínua' : 'Prazo único')}
                      </span>
                      <span>{prog}%</span>
                    </div>

                    {(node.tags ?? []).length > 0 && (
                      <div className="alt-card-tags">
                        {(node.tags ?? []).slice(0, 3).map((t) => (
                          <span key={t}>#{t}</span>
                        ))}
                      </div>
                    )}

                    <div className="alt-card-progress">
                      <div style={{ width: `${prog}%`, backgroundColor: theme.swatch }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
