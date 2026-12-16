import { useState } from 'react';
import { Clock, Play, Repeat } from 'lucide-react';
import type { AnchorRect, TaskNode, TaskPriority } from '../../types';
import { COLOR_THEMES, getContinuousCycleUrgency, getTaskProgress } from '../../utils/models';
import { addDays, diffHours, formatShortDateTime } from '../../utils/time';

interface EisenhowerViewProps {
  tasks: TaskNode[];
  nowAt: string;
  onUpdateNode: (updated: TaskNode) => void;
  onOpenNode: (nodeId: string, rect: AnchorRect) => void;
  onStartPulse: (nodeId: string) => void;
}

type QuadrantId = 'do_now' | 'schedule' | 'delegate' | 'eliminate';

const QUADRANTS: Array<{
  id: QuadrantId;
  title: string;
  subtitle: string;
  accent: string;
}> = [
  { id: 'do_now', title: 'Fazer Agora', subtitle: 'Urgente + Importante (P1/P2 · ≤ 48h)', accent: '#FF453A' },
  { id: 'schedule', title: 'Agendar / Construir', subtitle: 'Importante, prazo maior (P1/P2 · > 48h)', accent: '#0A84FF' },
  { id: 'delegate', title: 'Minimizar / Rápidas', subtitle: 'Urgente, menor impacto (P3/P4 · ≤ 48h)', accent: '#FF9F0A' },
  { id: 'eliminate', title: 'Incubar / Baixa Prioridade', subtitle: 'Não urgente, baixa prioridade (P3/P4)', accent: '#71717A' },
];

function classifyQuadrant(node: TaskNode, nowAt: string): QuadrantId {
  const prio = node.priority ?? 3;
  const important = prio <= 2;
  const hoursToDue = diffHours(nowAt, node.endAt);
  const urgent =
    node.kind === 'continuous'
      ? (() => {
          const cu = getContinuousCycleUrgency(node, nowAt);
          return cu.state === 'pending_today' && (cu.urgency >= 0.45 || prio === 1);
        })()
      : hoursToDue <= 48;

  if (important && urgent) return 'do_now';
  if (important && !urgent) return 'schedule';
  if (!important && urgent) return 'delegate';
  return 'eliminate';
}

export function EisenhowerView({
  tasks,
  nowAt,
  onUpdateNode,
  onOpenNode,
  onStartPulse,
}: EisenhowerViewProps) {
  const [dragId, setDragId] = useState<string | null>(null);

  const visible = tasks.filter((t) => !t.archived && !t.inbox);

  const handleDropToQuadrant = (targetQ: QuadrantId) => {
    if (!dragId) return;
    const node = visible.find((t) => t.id === dragId);
    setDragId(null);
    if (!node) return;

    const nextPriority: TaskPriority = targetQ === 'do_now' || targetQ === 'schedule' ? 2 : 4;
    let nextEndAt = node.endAt;
    if ((targetQ === 'do_now' || targetQ === 'delegate') && diffHours(nowAt, node.endAt) > 48) {
      nextEndAt = addDays(nowAt, 1);
    } else if ((targetQ === 'schedule' || targetQ === 'eliminate') && diffHours(nowAt, node.endAt) <= 48) {
      nextEndAt = addDays(nowAt, 5);
    }

    onUpdateNode({
      ...node,
      priority: nextPriority,
      endAt: nextEndAt < node.startAt ? addDays(node.startAt, 2) : nextEndAt,
    });
  };

  return (
    <section className="alt-view-shell" aria-label="Matriz de Eisenhower">
      <div className="alt-view-header">
        <div>
          <h1 className="alt-view-title">Matriz de Eisenhower</h1>
          <p className="alt-view-sub">Arraste qualquer barra entre quadrantes para repriorizar prazo e importância</p>
        </div>
      </div>

      <div className="eisenhower-grid">
        {QUADRANTS.map((q) => {
          const items = visible.filter((n) => classifyQuadrant(n, nowAt) === q.id);
          return (
            <div
              key={q.id}
              className="eisenhower-quadrant"
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDropToQuadrant(q.id)}
            >
              <div className="quadrant-header">
                <span className="quadrant-dot" style={{ backgroundColor: q.accent }} />
                <div>
                  <div className="quadrant-title">{q.title}</div>
                  <div className="quadrant-sub">{q.subtitle}</div>
                </div>
                <span className="quadrant-count tabular-nums">{items.length}</span>
              </div>

              <div className="quadrant-cards">
                {items.length === 0 ? (
                  <div className="quadrant-empty">Solte uma tarefa aqui</div>
                ) : (
                  items.map((node) => {
                    const theme = COLOR_THEMES[node.color];
                    const prog = getTaskProgress(node, nowAt);
                    const continuousUrgency =
                      node.kind === 'continuous' ? getContinuousCycleUrgency(node, nowAt) : null;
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
                          <span className="alt-card-kind">
                            {node.kind === 'continuous' ? <Repeat size={10} /> : <Clock size={10} />}
                            {node.kind === 'continuous'
                              ? continuousUrgency?.state === 'paused' && continuousUrgency.pausedUntilDate
                                ? `Pausada até ${continuousUrgency.pausedUntilDate.slice(8, 10)}/${continuousUrgency.pausedUntilDate.slice(5, 7)}`
                                : 'Contínua'
                              : formatShortDateTime(node.endAt)}
                          </span>
                          <span>{prog}%</span>
                        </div>

                        <div className="alt-card-progress">
                          <div style={{ width: `${prog}%`, backgroundColor: theme.swatch }} />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
