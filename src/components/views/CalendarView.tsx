import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AnchorRect, TaskNode } from '../../types';
import { COLOR_THEMES } from '../../utils/models';
import { isDatePaused } from '../../utils/recurrence';
import { formatMonthYear, isSameLocalDay, toLocalISODate } from '../../utils/time';

interface CalendarViewProps {
  tasks: TaskNode[];
  nowAt: string;
  onJumpToDayInHours: (dateIso: string) => void;
  onOpenNode: (nodeId: string, rect: AnchorRect) => void;
}

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function CalendarView({
  tasks,
  nowAt,
  onJumpToDayInHours,
  onOpenNode,
}: CalendarViewProps) {
  const today = useMemo(() => new Date(nowAt.slice(0, 10) + 'T00:00:00'), [nowAt]);
  const [cursorMonth, setCursorMonth] = useState<Date>(
    () => new Date(today.getFullYear(), today.getMonth(), 1)
  );

  const visibleTasks = useMemo(
    () => tasks.filter((t) => !t.archived && !t.inbox),
    [tasks]
  );

  const cells = useMemo(() => {
    const year = cursorMonth.getFullYear();
    const month = cursorMonth.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = first.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);

    const list: Array<{ date: Date; iso: string; inMonth: boolean; isToday: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(d.getDate() + i);
      list.push({
        date: d,
        iso: toLocalISODate(d),
        inMonth: d.getMonth() === month,
        isToday: isSameLocalDay(d, today),
      });
    }
    return list;
  }, [cursorMonth, today]);

  return (
    <section className="alt-view-shell" aria-label="Calendário Mensal">
      <div className="alt-view-header">
        <div>
          <h1 className="alt-view-title">{formatMonthYear(cursorMonth)}</h1>
          <p className="alt-view-sub">Clique em um dia para abrir a escala em Horas na Timeline</p>
        </div>

        <div className="cal-nav-group">
          <button
            type="button"
            className="topbar-icon-btn compact"
            onClick={() =>
              setCursorMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
            }
            aria-label="Mês anterior"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="topbar-today-btn"
            onClick={() => setCursorMonth(new Date(today.getFullYear(), today.getMonth(), 1))}
          >
            Mês atual
          </button>
          <button
            type="button"
            className="topbar-icon-btn compact"
            onClick={() =>
              setCursorMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
            }
            aria-label="Próximo mês"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      <div className="cal-grid-wrap">
        <div className="cal-weekdays-row">
          {WEEKDAYS.map((w) => (
            <div key={w} className="cal-weekday-head">{w}</div>
          ))}
        </div>

        <div className="cal-days-grid">
          {cells.map((cell) => {
            const dayTasks = visibleTasks.filter((t) => {
              if (t.startAt.slice(0, 10) > cell.iso) return false;
              if (t.kind === 'continuous') {
                if (!t.indefinite && t.endAt.slice(0, 10) < cell.iso) return false;
                return !isDatePaused(t, cell.iso);
              }
              return t.endAt.slice(0, 10) >= cell.iso;
            });
            return (
              <div
                key={cell.iso}
                className={`cal-day-cell ${cell.inMonth ? '' : 'muted'} ${cell.isToday ? 'today' : ''}`}
                onClick={() => onJumpToDayInHours(cell.iso)}
              >
                <div className="cal-day-num-row">
                  <span className="cal-day-num tabular-nums">{cell.date.getDate()}</span>
                </div>

                <div className="cal-day-bars">
                  {dayTasks.slice(0, 3).map((t) => {
                    const theme = COLOR_THEMES[t.color];
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`cal-bar-pill ${t.kind}`}
                        style={{
                          backgroundColor: `rgba(${theme.rgb.join(',')}, 0.28)`,
                          borderLeftColor: theme.swatch,
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          onOpenNode(t.id, {
                            left: r.left,
                            right: r.right,
                            top: r.top,
                            bottom: r.bottom,
                            clickX: e.clientX,
                          });
                        }}
                      >
                        {t.title}
                      </button>
                    );
                  })}
                  {dayTasks.length > 3 && (
                    <span className="cal-more-count tabular-nums">+{dayTasks.length - 3}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
