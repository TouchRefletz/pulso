import type {
  EnergyLevel,
  RecurrenceRule,
  TaskKind,
  TaskPriority,
} from '../types';
import { addDays, addMinutes, toLocalDateTime, toLocalISODate } from './time';

export interface ParsedNaturalTask {
  title: string;
  kind: TaskKind;
  recurrence?: RecurrenceRule;
  startAt: string;
  endAt: string;
  priority: TaskPriority;
  tags: string[];
  space?: string;
  energy?: EnergyLevel;
  isMilestone: boolean;
  durationMinutes: number;
  matchedTokens: string[];
}

const WEEKDAY_MAP: Record<string, number> = {
  domingo: 0,
  dom: 0,
  segunda: 1,
  seg: 1,
  terca: 2,
  ter: 2,
  quarta: 3,
  qua: 3,
  quinta: 4,
  qui: 4,
  sexta: 5,
  sex: 5,
  sabado: 6,
  sab: 6,
};

function stripAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function parsePtBrTaskInput(rawInput: string, now: Date = new Date()): ParsedNaturalTask {
  let working = rawInput.trim();
  const matchedTokens: string[] = [];

  const tags: string[] = [];
  let space: string | undefined;
  let priority: TaskPriority = 3;
  let energy: EnergyLevel | undefined;
  let kind: TaskKind = 'deadline';
  let recurrence: RecurrenceRule | undefined;
  let isMilestone = false;

  // 1. Tags (#estudos, #saude)
  working = working.replace(/#([\p{L}\p{N}_-]+)/gu, (full, tag) => {
    tags.push(tag.toLowerCase());
    matchedTokens.push(full);
    return ' ';
  });

  // 2. Space (@trabalho, @estudos)
  working = working.replace(/@([\p{L}\p{N}_-]+)/gu, (full, sp) => {
    space = sp.charAt(0).toUpperCase() + sp.slice(1).toLowerCase();
    matchedTokens.push(full);
    return ' ';
  });

  // 3. Priority (!critica, !alta, !media, !baixa, p1..p4)
  working = working.replace(
    /(?:^|\s)(!(?:critica|crítica|urgente|alta|media|média|baixa)|p[1-4])(?=\s|$)/gi,
    (_full, tok) => {
      const norm = stripAccents(tok.toLowerCase());
      if (norm === '!critica' || norm === '!urgente' || norm === 'p1') priority = 1;
      else if (norm === '!alta' || norm === 'p2') priority = 2;
      else if (norm === '!media' || norm === 'p3') priority = 3;
      else if (norm === '!baixa' || norm === 'p4') priority = 4;
      matchedTokens.push(tok);
      return ' ';
    }
  );

  // 4. Energy & Milestone keywords
  working = working.replace(/(?:^|\s)(\+alta|\+media|\+média|\+leve|marco|milestone)(?=\s|$)/gi, (_full, tok) => {
    const norm = stripAccents(tok.toLowerCase());
    if (norm === '+alta') energy = 'high';
    else if (norm === '+media') energy = 'medium';
    else if (norm === '+leve') energy = 'low';
    else if (norm === 'marco' || norm === 'milestone') isMilestone = true;
    matchedTokens.push(tok);
    return ' ';
  });

  // 5. Recurrence detection -> switches kind to 'continuous'
  const normWorking = stripAccents(working.toLowerCase());
  if (/\b(todo dia|todos os dias|diario|diaria|diariamente)\b/.test(normWorking)) {
    kind = 'continuous';
    recurrence = { freq: 'daily' };
    working = working.replace(/\b(todo dia|todos os dias|di[áa]ri[oa]|diariamente)\b/gi, (m) => {
      matchedTokens.push(m);
      return ' ';
    });
  } else if (/\b(dias uteis|dia util|seg a sex)\b/.test(normWorking)) {
    kind = 'continuous';
    recurrence = { freq: 'weekdays' };
    working = working.replace(/\b(dias [úu]teis|dia [úu]til|seg a sex)\b/gi, (m) => {
      matchedTokens.push(m);
      return ' ';
    });
  } else {
    const xPerWeekMatch = working.match(/\b(\d+)x\s*(?:por|na)?\s*semana\b/i);
    if (xPerWeekMatch) {
      kind = 'continuous';
      recurrence = { freq: 'times_per_week', timesPerWeek: Math.max(1, Math.min(7, Number(xPerWeekMatch[1]))) };
      matchedTokens.push(xPerWeekMatch[0]);
      working = working.replace(xPerWeekMatch[0], ' ');
    } else {
      const everyNDaysMatch = working.match(/\ba cada (\d+) dias?\b/i);
      if (everyNDaysMatch) {
        kind = 'continuous';
        recurrence = { freq: 'interval', interval: Math.max(1, Number(everyNDaysMatch[1])) };
        matchedTokens.push(everyNDaysMatch[0]);
        working = working.replace(everyNDaysMatch[0], ' ');
      }
    }
  }

  // Detect multiple weekdays like "seg qua sex" -> continuous weekly_days
  const weekdayMatches: number[] = [];
  const weekdayRegex = /\b(domingo|dom|segunda|seg|ter[çc]a|ter|quarta|qua|quinta|qui|sexta|sex|s[áa]bado|sab)(?:-feira)?\b/gi;
  let m: RegExpExecArray | null;
  const foundDayTokens: string[] = [];
  while ((m = weekdayRegex.exec(working)) !== null) {
    const key = stripAccents(m[1].toLowerCase());
    if (key in WEEKDAY_MAP) {
      weekdayMatches.push(WEEKDAY_MAP[key]);
      foundDayTokens.push(m[0]);
    }
  }

  let targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  let hasExplicitDate = false;

  if (weekdayMatches.length >= 2) {
    kind = 'continuous';
    recurrence = {
      freq: 'weekly_days',
      daysOfWeek: Array.from(new Set(weekdayMatches)).sort(),
    };
    for (const tok of foundDayTokens) {
      matchedTokens.push(tok);
      working = working.replace(tok, ' ');
    }
  } else if (weekdayMatches.length === 1 && !recurrence) {
    const targetDow = weekdayMatches[0];
    const diff = (targetDow - now.getDay() + 7) % 7 || 7;
    targetDate.setDate(targetDate.getDate() + diff);
    hasExplicitDate = true;
    matchedTokens.push(foundDayTokens[0]);
    working = working.replace(foundDayTokens[0], ' ');
  }

  // Relative dates: hoje, amanha, depois de amanha, daqui X dias, dd/mm
  if (!hasExplicitDate) {
    if (/\bdepois de amanh[ãa]\b/i.test(working)) {
      targetDate.setDate(targetDate.getDate() + 2);
      hasExplicitDate = true;
      working = working.replace(/\bdepois de amanh[ãa]\b/gi, (tok) => {
        matchedTokens.push(tok);
        return ' ';
      });
    } else if (/\bamanh[ãa]\b/i.test(working)) {
      targetDate.setDate(targetDate.getDate() + 1);
      hasExplicitDate = true;
      working = working.replace(/\bamanh[ãa]\b/gi, (tok) => {
        matchedTokens.push(tok);
        return ' ';
      });
    } else if (/\bhoje\b/i.test(working)) {
      hasExplicitDate = true;
      working = working.replace(/\bhoje\b/gi, (tok) => {
        matchedTokens.push(tok);
        return ' ';
      });
    } else {
      const ddmm = working.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
      if (ddmm) {
        const dd = Number(ddmm[1]);
        const mm = Number(ddmm[2]) - 1;
        const yy = ddmm[3]
          ? ddmm[3].length === 2
            ? 2000 + Number(ddmm[3])
            : Number(ddmm[3])
          : now.getFullYear();
        if (dd >= 1 && dd <= 31 && mm >= 0 && mm <= 11) {
          targetDate = new Date(yy, mm, dd, 0, 0, 0, 0);
          hasExplicitDate = true;
          matchedTokens.push(ddmm[0]);
          working = working.replace(ddmm[0], ' ');
        }
      }
    }
  }

  // 6. Time extraction ("19h", "14:30", "às 9h", "9h30")
  let startHour = now.getHours();
  let startMin = 0;
  let hasExplicitTime = false;
  const timeMatch = working.match(/(?:^|\s)(?:[àa]s\s+)?(\d{1,2})(?:h(\d{2})?|:(\d{2}))(?=\s|$)/i);
  if (timeMatch) {
    const h = Number(timeMatch[1]);
    const min = Number(timeMatch[2] || timeMatch[3] || 0);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      startHour = h;
      startMin = min;
      hasExplicitTime = true;
      matchedTokens.push(timeMatch[0].trim());
      working = working.replace(timeMatch[0], ' ');
    }
  }

  // 7. Duration extraction ("por 2h", "3d", "45m")
  let durationMinutes = kind === 'continuous' ? 21 * 24 * 60 : hasExplicitTime ? 120 : 24 * 60;
  const durMatch = working.match(/(?:^|\s)(?:por\s+)?(\d+)\s*(m|min|h|hr|hrs|d|dias?)(?=\s|$)/i);
  if (durMatch) {
    const val = Math.max(1, Number(durMatch[1]));
    const unit = durMatch[2].toLowerCase();
    if (unit.startsWith('m')) durationMinutes = val;
    else if (unit.startsWith('h')) durationMinutes = val * 60;
    else if (unit.startsWith('d')) durationMinutes = val * 24 * 60;
    matchedTokens.push(durMatch[0].trim());
    working = working.replace(durMatch[0], ' ');
  }

  const startDate = new Date(
    targetDate.getFullYear(),
    targetDate.getMonth(),
    targetDate.getDate(),
    hasExplicitTime ? startHour : 9,
    hasExplicitTime ? startMin : 0,
    0,
    0
  );

  let startAt = toLocalDateTime(startDate);
  let endAt: string;

  if (kind === 'continuous') {
    // Continuous spans 21 days by default from start date unless duration is in days
    const spanDays = durationMinutes >= 24 * 60 ? Math.round(durationMinutes / 1440) : 21;
    startAt = `${toLocalISODate(targetDate)}T${String(hasExplicitTime ? startHour : 8).padStart(2, '0')}:${String(
      hasExplicitTime ? startMin : 0
    ).padStart(2, '0')}`;
    endAt = addDays(`${toLocalISODate(targetDate)}T22:00`, spanDays);
  } else if (isMilestone) {
    endAt = addMinutes(startAt, 60);
  } else if (hasExplicitDate && !hasExplicitTime && durationMinutes >= 1440) {
    // Deadline date-only -> spans from today 09:00 up to deadline 18:00
    const todayStart = `${toLocalISODate(now)}T09:00`;
    const dueEnd = `${toLocalISODate(targetDate)}T18:00`;
    if (dueEnd > todayStart) {
      startAt = todayStart;
      endAt = dueEnd;
    } else {
      endAt = addMinutes(startAt, durationMinutes);
    }
  } else {
    endAt = addMinutes(startAt, Math.max(30, durationMinutes));
  }

  const cleanTitle = working.replace(/\s+/g, ' ').trim();

  return {
    title: cleanTitle || rawInput.trim(),
    kind,
    recurrence,
    startAt,
    endAt,
    priority,
    tags,
    space,
    energy,
    isMilestone,
    durationMinutes,
    matchedTokens,
  };
}
