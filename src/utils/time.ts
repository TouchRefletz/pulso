const WEEKDAYS_PT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const WEEKDAYS_FULL_PT = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];
export const MONTHS_SHORT_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTHS_FULL_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Parse local YYYY-MM-DDTHH:mm (or YYYY-MM-DD) safely without UTC shift. */
export function parseLocalDateTime(dt: string): Date {
  const [datePart, timePart = '00:00'] = dt.split('T');
  const [yStr, mStr, dStr] = datePart.split('-');
  const [hStr, minStr] = timePart.split(':');
  return new Date(
    Number(yStr) || 2026,
    (Number(mStr) || 1) - 1,
    Number(dStr) || 1,
    Number(hStr) || 0,
    Number(minStr) || 0,
    0,
    0
  );
}

export function toLocalDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`;
}

export function toLocalISODate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseLocalISODate(iso: string): Date {
  const [yStr, mStr, dStr] = iso.slice(0, 10).split('-');
  return new Date(
    Number(yStr) || 2026,
    (Number(mStr) || 1) - 1,
    Number(dStr) || 1,
    0,
    0,
    0,
    0
  );
}

export function nowLocalDateTime(): string {
  return toLocalDateTime(new Date());
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

export function addMinutes(dt: string, mins: number): string {
  const d = parseLocalDateTime(dt);
  d.setMinutes(d.getMinutes() + mins);
  return toLocalDateTime(d);
}

export function addHours(dt: string, hrs: number): string {
  return addMinutes(dt, Math.round(hrs * 60));
}

export function addDays(dt: string, days: number): string {
  const d = parseLocalDateTime(dt);
  d.setDate(d.getDate() + days);
  return toLocalDateTime(d);
}

export function diffMinutes(a: string, b: string): number {
  const da = parseLocalDateTime(a).getTime();
  const db = parseLocalDateTime(b).getTime();
  return Math.round((db - da) / 60000);
}

export function diffHours(a: string, b: string): number {
  return diffMinutes(a, b) / 60;
}

export function snapMinutes(totalMinutes: number, pxPerHour: number): number {
  let step = 15;
  if (pxPerHour < 3) step = 1440; // 1 day
  else if (pxPerHour < 8) step = 360; // 6 hours
  else if (pxPerHour < 24) step = 60; // 1 hour
  return Math.round(totalMinutes / step) * step;
}

export function formatHour(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDayHeader(date: Date): string {
  return `${WEEKDAYS_PT[date.getDay()]} · ${pad2(date.getDate())} ${MONTHS_SHORT_PT[date.getMonth()]}`;
}

export function formatDayNumber(date: Date): string {
  return `${pad2(date.getDate())}`;
}

export function formatWeekdayTiny(date: Date): string {
  return WEEKDAYS_PT[date.getDay()];
}

export function formatMonthYear(date: Date): string {
  return `${MONTHS_FULL_PT[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatMonthShort(date: Date): string {
  return MONTHS_SHORT_PT[date.getMonth()];
}

function capitalizeWord(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function formatVisibleMonthRange(startDate: Date, endDate: Date): string {
  const sy = startDate.getFullYear();
  const sm = startDate.getMonth();
  const ey = endDate.getFullYear();
  const em = endDate.getMonth();

  if (sy === ey && sm === em) {
    return formatMonthYear(startDate);
  }
  if (sy === ey) {
    return `${capitalizeWord(MONTHS_SHORT_PT[sm])} – ${capitalizeWord(MONTHS_SHORT_PT[em])} ${ey}`;
  }
  return `${capitalizeWord(MONTHS_SHORT_PT[sm])} ${sy} – ${capitalizeWord(MONTHS_SHORT_PT[em])} ${ey}`;
}

export function formatShortDateTime(dt: string): string {
  const d = parseLocalDateTime(dt);
  return `${pad2(d.getDate())} ${MONTHS_SHORT_PT[d.getMonth()]}, ${pad2(d.getHours())}:${pad2(
    d.getMinutes()
  )}`;
}

export function formatDurationHuman(startAt: string, endAt: string): string {
  const mins = Math.max(0, diffMinutes(startAt, endAt));
  if (mins < 60) return `${mins} min`;
  const hours = mins / 60;
  if (hours < 24) {
    const h = Math.floor(hours);
    const remM = mins % 60;
    return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
  }
  const days = Math.floor(hours / 24);
  const remH = Math.round(hours % 24);
  if (remH === 0) return `${days} ${days === 1 ? 'dia' : 'dias'}`;
  return `${days}d ${remH}h`;
}

export function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Format human-friendly countdown from nowAt to targetAt (e.g. "Em 2d 16h"). */
export function formatCountdownHuman(nowAt: string, targetAt: string): string {
  const mins = Math.max(0, diffMinutes(nowAt, targetAt));
  if (mins < 60) {
    return `Em ${Math.max(1, mins)} min`;
  }
  if (mins < 1440) {
    const h = Math.floor(mins / 60);
    const remM = mins % 60;
    return remM > 0 ? `Em ${h}h ${remM}m` : `Em ${h}h`;
  }
  const days = Math.floor(mins / 1440);
  if (mins < 14 * 1440) {
    const remH = Math.floor((mins % 1440) / 60);
    return remH > 0 ? `Em ${days}d ${remH}h` : `Em ${days}d`;
  }
  if (mins < 60 * 1440) {
    const weeks = Math.floor(days / 7);
    const remD = days % 7;
    return remD > 0 ? `Em ${weeks}sem ${remD}d` : `Em ${weeks} sem`;
  }
  const months = Math.max(2, Math.round(days / 30));
  return `Em ${months} meses`;
}

/** Format compact event start schedule (e.g. "qui 14:00" within 7d, else "18 dez · 14:00"). */
export function formatEventShortSchedule(targetAt: string, nowAt?: string): string {
  const d = parseLocalDateTime(targetAt);
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (nowAt && diffMinutes(nowAt, targetAt) < 7 * 1440) {
    return `${WEEKDAYS_PT[d.getDay()]} ${hhmm}`;
  }
  return `${pad2(d.getDate())} ${MONTHS_SHORT_PT[d.getMonth()]} · ${hhmm}`;
}

/** Format compact weekday + date (e.g. "qui, 10 dez"). */
export function formatDateWithWeekdayPt(isoDateOrDt: string): string {
  const d = parseLocalDateTime(isoDateOrDt);
  return `${WEEKDAYS_PT[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS_SHORT_PT[d.getMonth()]}`;
}

/** Format full localized date for tooltips (e.g. "quinta-feira, 10 de dezembro de 2026"). */
export function formatFullDatePt(date: Date): string {
  return `${WEEKDAYS_FULL_PT[date.getDay()]}, ${date.getDate()} de ${MONTHS_FULL_PT[
    date.getMonth()
  ].toLowerCase()} de ${date.getFullYear()}`;
}

/** Return local YYYY-MM-DD strictly after fromIso matching targetDow (0=Sun..6=Sat). */
export function getNextWeekdayDate(fromIso: string, targetDow: number): string {
  const base = startOfLocalDay(parseLocalDateTime(fromIso));
  const diff = (targetDow - base.getDay() + 7) % 7 || 7;
  base.setDate(base.getDate() + diff);
  return toLocalISODate(base);
}

/** Format signed minute delta for drag telemetry (e.g. "+2d 3h", "-45 min"). */
export function formatSignedDeltaHuman(deltaMins: number): string {
  if (deltaMins === 0) return '0m';
  const sign = deltaMins > 0 ? '+' : '−';
  const abs = Math.abs(deltaMins);
  if (abs < 60) return `${sign}${abs} min`;
  if (abs < 1440) {
    const h = Math.floor(abs / 60);
    const remM = abs % 60;
    return remM > 0 ? `${sign}${h}h ${remM}m` : `${sign}${h}h`;
  }
  const d = Math.floor(abs / 1440);
  const remH = Math.round((abs % 1440) / 60);
  return remH > 0 ? `${sign}${d}d ${remH}h` : `${sign}${d}d`;
}
