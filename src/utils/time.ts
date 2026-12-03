const WEEKDAYS_PT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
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
