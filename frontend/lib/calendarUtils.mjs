export const CALENDAR_VIEWS = ["day", "month", "year", "multi-year"];

function toStartOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function toEndOfDay(date) {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

function isValidDate(date) {
  return date instanceof Date && !Number.isNaN(date.getTime());
}

export function toDateKey(date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addMonths(date, delta) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + delta);
  return next;
}

export function addYears(date, delta) {
  const next = new Date(date);
  next.setFullYear(next.getFullYear() + delta);
  return next;
}

export function addDays(date, delta) {
  const next = new Date(date);
  next.setDate(next.getDate() + delta);
  return next;
}

export function buildMonthGrid(anchorDate) {
  const monthStart = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
  const gridStart = new Date(monthStart);
  gridStart.setDate(monthStart.getDate() - monthStart.getDay());

  const days = [];
  for (let index = 0; index < 42; index += 1) {
    const cellDate = new Date(gridStart);
    cellDate.setDate(gridStart.getDate() + index);
    days.push(cellDate);
  }
  return days;
}

export function getCalendarRange(anchorDate, view) {
  if (view === "day") {
    return {
      start: toStartOfDay(anchorDate),
      end: toEndOfDay(anchorDate),
    };
  }

  if (view === "month") {
    const monthGrid = buildMonthGrid(anchorDate);
    return {
      start: toStartOfDay(monthGrid[0]),
      end: toEndOfDay(monthGrid[monthGrid.length - 1]),
    };
  }

  if (view === "year") {
    const year = anchorDate.getFullYear();
    return {
      start: new Date(year, 0, 1, 0, 0, 0, 0),
      end: new Date(year, 11, 31, 23, 59, 59, 999),
    };
  }

  const anchorYear = anchorDate.getFullYear();
  return {
    start: new Date(anchorYear - 5, 0, 1, 0, 0, 0, 0),
    end: new Date(anchorYear + 5, 11, 31, 23, 59, 59, 999),
  };
}

function createYearlyOccurrence(baseDate, year) {
  const monthIndex = baseDate.getMonth();
  const targetDay = baseDate.getDate();
  const monthLastDay = new Date(year, monthIndex + 1, 0).getDate();
  const safeDay = Math.min(targetDay, monthLastDay);
  return new Date(
    year,
    monthIndex,
    safeDay,
    baseDate.getHours(),
    baseDate.getMinutes(),
    baseDate.getSeconds()
  );
}

export function buildReminderOccurrences(reminders, rangeStart, rangeEnd) {
  if (!Array.isArray(reminders)) {
    return [];
  }

  const occurrences = [];
  const startYear = rangeStart.getFullYear();
  const endYear = rangeEnd.getFullYear();

  for (const reminder of reminders) {
    if (!reminder || reminder.completed) {
      continue;
    }
    const dueDate = new Date(String(reminder.due_date || ""));
    if (!isValidDate(dueDate)) {
      continue;
    }

    const recurrenceRule =
      String(reminder.recurrence_rule || "none").toLowerCase() === "yearly"
        ? "yearly"
        : "none";

    if (recurrenceRule === "yearly") {
      for (let year = startYear; year <= endYear; year += 1) {
        const occurrenceDate = createYearlyOccurrence(dueDate, year);
        if (occurrenceDate < rangeStart || occurrenceDate > rangeEnd) {
          continue;
        }
        occurrences.push({
          occurrence_id: `${reminder.id}-yearly-${year}`,
          reminder_id: reminder.id,
          text: reminder.text,
          date: occurrenceDate,
          recurrence_rule: recurrenceRule,
          is_todo: Boolean(reminder.is_todo),
        });
      }
      continue;
    }

    if (dueDate >= rangeStart && dueDate <= rangeEnd) {
      occurrences.push({
        occurrence_id: `${reminder.id}-single`,
        reminder_id: reminder.id,
        text: reminder.text,
        date: dueDate,
        recurrence_rule: recurrenceRule,
        is_todo: Boolean(reminder.is_todo),
      });
    }
  }

  occurrences.sort((left, right) => left.date.getTime() - right.date.getTime());
  return occurrences;
}

export function groupOccurrencesByDate(occurrences) {
  const grouped = new Map();
  for (const occurrence of occurrences) {
    const key = toDateKey(occurrence.date);
    const current = grouped.get(key) || [];
    current.push(occurrence);
    grouped.set(key, current);
  }
  return grouped;
}
