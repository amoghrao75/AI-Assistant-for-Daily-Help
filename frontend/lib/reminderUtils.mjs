export function isReminderDue(reminder, nowTimestamp = Date.now()) {
  if (!reminder || reminder.completed) return false;

  const dueDateTimestamp = Date.parse(String(reminder.due_date || ""));
  if (Number.isNaN(dueDateTimestamp)) return false;

  return dueDateTimestamp <= nowTimestamp;
}

export function getDueReminders(reminders, nowTimestamp = Date.now()) {
  if (!Array.isArray(reminders)) return [];
  return reminders.filter((reminder) => isReminderDue(reminder, nowTimestamp));
}

function isSameLocalDay(leftDate, rightDate) {
  return (
    leftDate.getFullYear() === rightDate.getFullYear() &&
    leftDate.getMonth() === rightDate.getMonth() &&
    leftDate.getDate() === rightDate.getDate()
  );
}

export function isReminderForToday(reminder, nowDate = new Date()) {
  if (!reminder || reminder.completed) return false;

  const dueDate = new Date(String(reminder.due_date || ""));
  if (Number.isNaN(dueDate.getTime())) return false;

  const recurrenceRule = String(reminder.recurrence_rule || "none").toLowerCase();
  if (recurrenceRule === "yearly") {
    return dueDate.getMonth() === nowDate.getMonth() && dueDate.getDate() === nowDate.getDate();
  }

  return isSameLocalDay(dueDate, nowDate);
}

export function getTodayTodoReminders(reminders, nowDate = new Date()) {
  if (!Array.isArray(reminders)) return [];
  return reminders.filter((reminder) => isReminderForToday(reminder, nowDate));
}
