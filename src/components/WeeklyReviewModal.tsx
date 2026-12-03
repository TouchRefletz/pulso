import { useState } from 'react';
import { CalendarPlus, CheckCircle2, ChevronRight, Pin, Sparkles, X } from 'lucide-react';
import type { TaskNode } from '../types';
import { getTaskProgress, isTaskOverdue } from '../utils/models';

interface WeeklyReviewModalProps {
  tasks: TaskNode[];
  nowAt: string;
  onRescheduleNode: (nodeId: string, days: number) => void;
  onTogglePin: (nodeId: string) => void;
  onArchiveDone: () => void;
  onClose: () => void;
}

export function WeeklyReviewModal({
  tasks,
  nowAt,
  onRescheduleNode,
  onTogglePin,
  onArchiveDone,
  onClose,
}: WeeklyReviewModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const active = tasks.filter((t) => !t.archived && !t.inbox);
  const completed = active.filter((t) => t.kind === 'deadline' && getTaskProgress(t, nowAt) === 100);
  const overdue = active.filter((t) => isTaskOverdue(t, nowAt));
  const upcoming = active.filter((t) => t.kind === 'deadline' && getTaskProgress(t, nowAt) < 100);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="studio-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Revisão Semanal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="studio-modal-header">
          <div>
            <h2 className="studio-modal-title">Ritual de Revisão Semanal</h2>
            <p className="studio-modal-sub">Etapa {step} de 3 · Feche a semana com clareza</p>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>

        <div className="review-steps-dots">
          {[1, 2, 3].map((n) => (
            <button
              key={n}
              type="button"
              className={`review-step-pill ${step === n ? 'active' : ''}`}
              onClick={() => setStep(n as 1 | 2 | 3)}
            >
              {n === 1 ? '1. Entregas' : n === 2 ? '2. Triagem' : '3. Top 3 Focos'}
            </button>
          ))}
        </div>

        <div className="studio-modal-body">
          {step === 1 && (
            <div className="review-panel">
              <div className="review-hero-stat">
                <CheckCircle2 size={22} style={{ color: '#30D158' }} />
                <div>
                  <strong>{completed.length} entregas de prazo único concluídas</strong>
                  <span>Você pode arquivar as antigas para manter a timeline leve.</span>
                </div>
              </div>

              {completed.length > 0 && (
                <>
                  <div className="review-list">
                    {completed.map((t) => (
                      <div key={t.id} className="review-row">
                        <CheckCircle2 size={14} style={{ color: '#30D158' }} />
                        <span>{t.title}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="topbar-ghost-btn"
                    onClick={onArchiveDone}
                  >
                    Arquivar concluídas
                  </button>
                </>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="review-panel">
              <p className="review-desc">
                {overdue.length === 0
                  ? 'Nenhuma tarefa vencida pendente. Tudo em dia!'
                  : `${overdue.length} tarefa(s) passaram do prazo. Reajuste sem culpa:`}
              </p>

              <div className="review-list">
                {overdue.map((t) => (
                  <div key={t.id} className="review-row between">
                    <span>{t.title}</span>
                    <div className="overdue-rescue-actions">
                      <button type="button" className="overdue-chip-btn" onClick={() => onRescheduleNode(t.id, 2)}>
                        <CalendarPlus size={11} /> +2d
                      </button>
                      <button type="button" className="overdue-chip-btn" onClick={() => onRescheduleNode(t.id, 7)}>
                        +7d
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="review-panel">
              <p className="review-desc">
                Fixe até 3 prioridades principais para aparecerem no topo da sua semana:
              </p>
              <div className="review-list">
                {upcoming.slice(0, 8).map((t) => (
                  <div key={t.id} className="review-row between">
                    <span>{t.title}</span>
                    <button
                      type="button"
                      className={`cycle-checkin-btn ${t.pinned ? 'done' : ''}`}
                      onClick={() => onTogglePin(t.id)}
                    >
                      <Pin size={11} />
                      <span>{t.pinned ? 'Fixada' : 'Fixar'}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="card-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {step < 3 ? 'Avance para concluir' : 'Pronto para a próxima semana'}
          </span>
          {step < 3 ? (
            <button
              type="button"
              className="topbar-primary-btn"
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3)}
            >
              <span>Próximo</span>
              <ChevronRight size={14} />
            </button>
          ) : (
            <button type="button" className="topbar-primary-btn" onClick={onClose}>
              <Sparkles size={13} />
              <span>Concluir Revisão</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
