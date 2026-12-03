import { useMemo } from 'react';
import { BarChart3, Clock, Flame, Target, X } from 'lucide-react';
import type { TaskNode } from '../types';
import {
  COLOR_THEMES,
  formatFocusedDuration,
  getTaskProgress,
} from '../utils/models';
import { computeStreakStats } from '../utils/recurrence';

interface StatsModalProps {
  tasks: TaskNode[];
  nowAt: string;
  onClose: () => void;
}

export function StatsModal({ tasks, nowAt, onClose }: StatsModalProps) {
  const stats = useMemo(() => {
    const all = tasks.filter((t) => !t.archived);
    const deadlines = all.filter((t) => t.kind === 'deadline');
    const continuous = all.filter((t) => t.kind === 'continuous');

    const completedDeadlines = deadlines.filter((t) => getTaskProgress(t, nowAt) === 100).length;
    const totalFocusedMins = all.reduce((s, t) => s + (t.focusedMinutes ?? 0), 0);
    const totalEstimatedMins = all.reduce((s, t) => s + (t.estimatedMinutes ?? 0), 0);

    const avgConsistency =
      continuous.length > 0
        ? Math.round(
            continuous.reduce((s, c) => s + computeStreakStats(c, nowAt).consistency30d, 0) /
              continuous.length
          )
        : 0;

    // Space breakdown
    const bySpace = new Map<string, { count: number; mins: number; color: string }>();
    for (const t of all) {
      const sp = t.space?.trim() || 'Geral';
      const curr = bySpace.get(sp) ?? { count: 0, mins: 0, color: COLOR_THEMES[t.color].swatch };
      curr.count++;
      curr.mins += t.focusedMinutes ?? 0;
      bySpace.set(sp, curr);
    }

    // Calibration pairs (where both estimate and focusedMinutes exist)
    const calibration = all
      .filter((t) => (t.estimatedMinutes ?? 0) > 0 && (t.focusedMinutes ?? 0) > 0)
      .slice(0, 6);

    return {
      totalTasks: all.length,
      deadlinesCount: deadlines.length,
      completedDeadlines,
      continuousCount: continuous.length,
      totalFocusedMins,
      totalEstimatedMins,
      avgConsistency,
      spaces: Array.from(bySpace.entries()),
      calibration,
    };
  }, [tasks, nowAt]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="studio-modal large"
        role="dialog"
        aria-modal="true"
        aria-label="Estatísticas e Tempo Real"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="studio-modal-header">
          <div>
            <h2 className="studio-modal-title">Estatísticas &amp; Calibração</h2>
            <p className="studio-modal-sub">
              Ritmo de entregas, consistência contínua e estimativa vs. tempo real focado
            </p>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>

        <div className="studio-modal-body">
          <div className="stats-kpi-grid">
            <div className="stats-kpi-card">
              <div className="kpi-label"><Clock size={13} /> Tempo Focado (Pulso)</div>
              <div className="kpi-val tabular-nums">{formatFocusedDuration(stats.totalFocusedMins)}</div>
              <div className="kpi-sub tabular-nums">
                Estimado: {formatFocusedDuration(stats.totalEstimatedMins)}
              </div>
            </div>

            <div className="stats-kpi-card">
              <div className="kpi-label"><Target size={13} /> Prazo Único</div>
              <div className="kpi-val tabular-nums">
                {stats.completedDeadlines}/{stats.deadlinesCount}
              </div>
              <div className="kpi-sub">Entregas concluídas</div>
            </div>

            <div className="stats-kpi-card">
              <div className="kpi-label"><Flame size={13} /> Consistência Contínuas</div>
              <div className="kpi-val tabular-nums">{stats.avgConsistency}%</div>
              <div className="kpi-sub">{stats.continuousCount} rotinas ativas</div>
            </div>

            <div className="stats-kpi-card">
              <div className="kpi-label"><BarChart3 size={13} /> Total de Linhas</div>
              <div className="kpi-val tabular-nums">{stats.totalTasks}</div>
              <div className="kpi-sub">{stats.spaces.length} espaços ativos</div>
            </div>
          </div>

          <div className="stats-two-col">
            <div className="stats-panel-box">
              <h3 className="stats-panel-title">Distribuição por Espaço</h3>
              <div className="stats-bars-list">
                {stats.spaces.map(([sp, info]) => {
                  const pct = Math.round((info.count / Math.max(1, stats.totalTasks)) * 100);
                  return (
                    <div key={sp} className="stats-bar-row">
                      <div className="stats-bar-head tabular-nums">
                        <span>{sp}</span>
                        <span>{info.count} linhas · {formatFocusedDuration(info.mins)}</span>
                      </div>
                      <div className="stats-bar-track">
                        <div style={{ width: `${pct}%`, backgroundColor: info.color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="stats-panel-box">
              <h3 className="stats-panel-title">Estimado vs. Real (Anti-Falácia)</h3>
              {stats.calibration.length === 0 ? (
                <div className="stats-empty">
                  Preencha <em>Est. (min)</em> em uma tarefa e registre sessões no Modo Pulso para calibrar seus prazos.
                </div>
              ) : (
                <div className="stats-bars-list">
                  {stats.calibration.map((t) => {
                    const est = t.estimatedMinutes ?? 1;
                    const real = t.focusedMinutes ?? 0;
                    const ratio = Math.round((real / est) * 100);
                    return (
                      <div key={t.id} className="stats-bar-row">
                        <div className="stats-bar-head tabular-nums">
                          <span>{t.title}</span>
                          <span>{real}m / {est}m ({ratio}%)</span>
                        </div>
                        <div className="stats-bar-track">
                          <div
                            style={{
                              width: `${Math.min(100, ratio)}%`,
                              backgroundColor: ratio > 110 ? '#FF9F0A' : '#30D158',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
