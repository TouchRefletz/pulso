import { CalendarClock, Check, Coffee, Flame, PauseCircle, Play, Plus, Repeat } from 'lucide-react';
import type { AnchorRect, TaskNode } from '../../types';
import { COLOR_THEMES } from '../../utils/models';
import {
  computeStreakStats,
  formatRecurrenceLabel,
  getContinuousCycleRange,
  getHabitCycleStrip,
  getNextScheduledDate,
  resumeRecurrenceNow,
  toggleCurrentCycleCheckin,
  toggleCurrentCycleRestDate,
  toggleCycleCheckin,
} from '../../utils/recurrence';

interface HabitsViewProps {
  tasks: TaskNode[];
  nowAt: string;
  onUpdateNode: (updated: TaskNode) => void;
  onOpenNode: (nodeId: string, rect: AnchorRect) => void;
  onCreateContinuous: () => void;
}

function formatShortDayMonth(dateIso: string): string {
  const [, m, d] = dateIso.slice(0, 10).split('-');
  return `${d}/${m}`;
}

export function HabitsView({
  tasks,
  nowAt,
  onUpdateNode,
  onOpenNode,
  onCreateContinuous,
}: HabitsViewProps) {
  const continuousTasks = tasks.filter(
    (t) => t.kind === 'continuous' && !t.archived && !t.inbox
  );

  return (
    <section className="alt-view-shell" aria-label="Tarefas Contínuas e Constância">
      <div className="alt-view-header">
        <div>
          <h1 className="alt-view-title">Contínuas &amp; Constância</h1>
          <p className="alt-view-sub">
            Cada rotina no seu próprio ritmo — diário, semanal ou mensal, sem culpa
          </p>
        </div>

        <button type="button" className="topbar-primary-btn" onClick={onCreateContinuous}>
          <Plus size={14} />
          <span>Nova Contínua</span>
        </button>
      </div>

      {continuousTasks.length === 0 ? (
        <div className="habits-empty-box">
          <Repeat size={22} style={{ color: 'var(--text-muted)' }} />
          <p>Você ainda não tem tarefas contínuas ativas. Crie uma rotina ou meta recorrente.</p>
          <button type="button" className="topbar-primary-btn" onClick={onCreateContinuous}>
            Criar primeira contínua
          </button>
        </div>
      ) : (
        <div className="habits-grid">
          {continuousTasks.map((node) => {
            const theme = COLOR_THEMES[node.color];
            const stats = computeStreakStats(node, nowAt);
            const todayState = getContinuousCycleRange(node, nowAt);
            const cycleStrip = getHabitCycleStrip(node, nowAt);
            const nextIso = getNextScheduledDate(node, nowAt);
            const unitShort =
              cycleStrip.unitLabel === 'dias'
                ? 'd'
                : cycleStrip.unitLabel === 'meses'
                ? stats.currentStreak === 1
                  ? ' mês'
                  : ' meses'
                : stats.currentStreak === 1
                ? ' ciclo'
                : ' ciclos';

            return (
              <article
                key={node.id}
                className="habit-card"
                style={{ borderColor: `rgba(${theme.highlightRgb.join(',')}, 0.26)` }}
              >
                <div className="habit-card-top">
                  <button
                    type="button"
                    className="habit-title-btn"
                    title={node.title}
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
                    <span className="popover-color-dot" style={{ backgroundColor: theme.swatch }} />
                    <span className="habit-title-text">{node.title}</span>
                  </button>

                  <div className="habit-actions-row">
                    {todayState.isPausedToday && todayState.activePause ? (
                      <>
                        <span
                          className="habit-paused-pill tabular-nums"
                          title={`Pausada até ${formatShortDayMonth(todayState.activePause.resumeDate)}${
                            todayState.activePause.reason ? ` · ${todayState.activePause.reason}` : ''
                          } (streak preservado)`}
                        >
                          <PauseCircle size={12} />
                          <span>Volta {formatShortDayMonth(todayState.activePause.resumeDate)}</span>
                        </span>
                        <button
                          type="button"
                          className="cycle-rest-btn"
                          onClick={() => onUpdateNode(resumeRecurrenceNow(node, nowAt))}
                          title="Retomar rotina agora"
                        >
                          <Play size={11} />
                        </button>
                      </>
                    ) : todayState.isDueToday || todayState.isDoneToday || todayState.isRestToday ? (
                      <>
                        <button
                          type="button"
                          className={`cycle-checkin-btn ${todayState.isDoneToday ? 'done' : ''}`}
                          style={
                            todayState.isDoneToday
                              ? { backgroundColor: theme.swatch, borderColor: theme.swatch, color: '#fff' }
                              : undefined
                          }
                          onClick={() => onUpdateNode(toggleCurrentCycleCheckin(node, nowAt))}
                        >
                          <Check size={12} />
                          <span>
                            {todayState.isDoneToday
                              ? todayState.isAdvancedCycle && todayState.isDoneForCycle
                                ? `Feito (${formatShortDayMonth(todayState.targetCycleDate)})`
                                : 'Feito hoje'
                              : 'Check-in'}
                          </span>
                        </button>

                        <button
                          type="button"
                          className={`cycle-rest-btn ${todayState.isRestToday ? 'active' : ''}`}
                          onClick={() => onUpdateNode(toggleCurrentCycleRestDate(node, nowAt))}
                          title="Dia de folga sem quebrar streak"
                        >
                          <Coffee size={11} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="cycle-upcoming-pill tabular-nums"
                        title={
                          todayState.isAdvancedCycle
                            ? `Não vence hoje. Clique para registrar o ciclo de ${formatShortDayMonth(
                                todayState.targetCycleDate
                              )} como concluído adiantado.`
                            : 'Não vence hoje. Clique para registrar adiantado se já concluiu.'
                        }
                        onClick={() => onUpdateNode(toggleCurrentCycleCheckin(node, nowAt))}
                      >
                        <CalendarClock size={12} />
                        <span>{nextIso ? `Próx: ${formatShortDayMonth(nextIso)}` : 'Em pausa'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="habit-metrics-row tabular-nums">
                  <span className="habit-cadence-badge">{formatRecurrenceLabel(node.recurrence)}</span>
                  <span className="streak-pill hot">
                    <Flame size={11} /> {stats.currentStreak}{unitShort}
                  </span>
                  <span>Recorde: {stats.bestStreak}{cycleStrip.unitLabel === 'dias' ? 'd' : ''}</span>
                  <span>
                    {stats.scheduled30dCount > 0
                      ? `${stats.consistency30d}% em 30d`
                      : stats.totalCheckins > 0
                      ? `${stats.totalCheckins} check-in${stats.totalCheckins > 1 ? 's' : ''}`
                      : nextIso
                      ? `Inicia em ${formatShortDayMonth(nextIso)}`
                      : 'Sem ciclos ainda'}
                  </span>
                </div>

                <div className="habit-grid-caption">{cycleStrip.caption}</div>

                {cycleStrip.kind === 'daily' ? (
                  <div className="habit-heatmap-grid" aria-label="Mapa de calor dos últimos 90 dias">
                    {stats.last90Days.map((cell) => {
                      const bg =
                        cell.state === 'done'
                          ? theme.swatch
                          : cell.state === 'paused'
                          ? 'rgba(100, 210, 255, 0.32)'
                          : cell.state === 'rest'
                          ? 'rgba(255, 159, 10, 0.35)'
                          : cell.state === 'missed'
                          ? 'rgba(255, 255, 255, 0.09)'
                          : 'rgba(255, 255, 255, 0.03)';
                      const stateLabel =
                        cell.state === 'done'
                          ? 'Concluído'
                          : cell.state === 'paused'
                          ? 'Pausado'
                          : cell.state === 'rest'
                          ? 'Folga'
                          : cell.state === 'missed'
                          ? 'Não feito'
                          : 'Sem ciclo';
                      return (
                        <button
                          key={cell.date}
                          type="button"
                          className="heatmap-cell"
                          style={{ backgroundColor: bg }}
                          title={`${cell.date} · ${stateLabel}`}
                          onClick={() => onUpdateNode(toggleCycleCheckin(node, cell.date))}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="habit-cycles-row" aria-label={cycleStrip.caption}>
                    {cycleStrip.cycles.map((c) => (
                      <button
                        key={c.date}
                        type="button"
                        className={`habit-cycle-chip state-${c.state} ${c.isCurrent ? 'is-current' : ''}`}
                        style={
                          c.state === 'done'
                            ? {
                                backgroundColor: `rgba(${theme.rgb.join(',')}, 0.28)`,
                                borderColor: theme.swatch,
                              }
                            : undefined
                        }
                        title={`${c.date} · Clique para alternar check-in`}
                        onClick={() => onUpdateNode(toggleCycleCheckin(node, c.date))}
                      >
                        <strong>{c.label}</strong>
                        {c.subLabel && <span>{c.subLabel}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
