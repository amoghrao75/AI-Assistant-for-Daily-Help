"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  deleteGroceryItem,
  deleteReminder,
  fetchGroceryItems,
  fetchReminders,
  sendAIMessage,
  updateGroceryItem,
  updateReminder,
} from "../lib/api";
import {
  CALENDAR_VIEWS,
  addDays,
  addMonths,
  addYears,
  buildMonthGrid,
  buildReminderOccurrences,
  getCalendarRange,
  groupOccurrencesByDate,
  toDateKey,
} from "../lib/calendarUtils.mjs";
import { getDueReminders, getTodayTodoReminders } from "../lib/reminderUtils.mjs";

let nextMessageId = 0;

function createMessage(role, text) {
  nextMessageId += 1;
  return { id: `msg-${nextMessageId}`, role, text };
}

const CALENDAR_VIEW_LABELS = {
  day: "Day",
  month: "Month",
  year: "Year",
  "multi-year": "Multi-year",
};

const SCREEN_META = {
  assistant: {
    title: "AI Assistant",
    subtitle: "Chat with your assistant for groceries, reminders, and everyday tasks.",
  },
  groceries: {
    title: "Groceries",
    subtitle: "Manage your grocery list with more room and cleaner focus.",
  },
  reminders: {
    title: "Reminders",
    subtitle: "View events and reminders in calendar mode.",
  },
  todos: {
    title: "To-do's",
    subtitle: "See everything happening today in one focused task list.",
  },
};

export default function HomePage() {
  const recognitionRef = useRef(null);
  const submitMessageRef = useRef(null);
  const chatEndRef = useRef(null);
  const [activeScreen, setActiveScreen] = useState("assistant");
  const [calendarView, setCalendarView] = useState("month");
  const [calendarAnchorDate, setCalendarAnchorDate] = useState(() => new Date());
  const [chatSessionId, setChatSessionId] = useState("");
  const [messages, setMessages] = useState(() => [
    createMessage(
      "assistant",
      "Welcome! I can help with groceries, reminders, chores, errands, and more."
    ),
  ]);
  const [inputText, setInputText] = useState("");
  const [loadingLists, setLoadingLists] = useState(true);
  const [isRefreshingLists, setIsRefreshingLists] = useState(false);
  const [isMutatingList, setIsMutatingList] = useState(false);
  const [listError, setListError] = useState("");
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [groceryItems, setGroceryItems] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [chatError, setChatError] = useState("");
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [voiceSupportChecked, setVoiceSupportChecked] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");

  const dueReminders = useMemo(() => getDueReminders(reminders), [reminders]);
  const dueReminderIds = useMemo(
    () => new Set(dueReminders.map((reminder) => reminder.id)),
    [dueReminders]
  );
  const todoReminders = useMemo(
    () => getTodayTodoReminders(reminders),
    [reminders]
  );

  const calendarRange = useMemo(
    () => getCalendarRange(calendarAnchorDate, calendarView),
    [calendarAnchorDate, calendarView]
  );
  const calendarOccurrences = useMemo(
    () => buildReminderOccurrences(reminders, calendarRange.start, calendarRange.end),
    [reminders, calendarRange]
  );
  const occurrencesByDate = useMemo(
    () => groupOccurrencesByDate(calendarOccurrences),
    [calendarOccurrences]
  );
  const selectedDayKey = useMemo(() => toDateKey(calendarAnchorDate), [calendarAnchorDate]);
  const selectedDayOccurrences = useMemo(
    () => occurrencesByDate.get(selectedDayKey) || [],
    [occurrencesByDate, selectedDayKey]
  );
  const monthGridDays = useMemo(
    () => (calendarView === "month" ? buildMonthGrid(calendarAnchorDate) : []),
    [calendarAnchorDate, calendarView]
  );
  const yearMonthBuckets = useMemo(() => {
    if (calendarView !== "year") {
      return [];
    }
    const activeYear = calendarAnchorDate.getFullYear();
    return Array.from({ length: 12 }, (_, monthIndex) => {
      const monthDate = new Date(activeYear, monthIndex, 1);
      const monthOccurrences = calendarOccurrences.filter(
        (occurrence) =>
          occurrence.date.getFullYear() === activeYear &&
          occurrence.date.getMonth() === monthIndex
      );
      return {
        monthIndex,
        monthLabel: monthDate.toLocaleDateString(undefined, { month: "long" }),
        occurrences: monthOccurrences,
      };
    });
  }, [calendarView, calendarAnchorDate, calendarOccurrences]);
  const multiYearBuckets = useMemo(() => {
    if (calendarView !== "multi-year") {
      return [];
    }
    const startYear = calendarAnchorDate.getFullYear() - 5;
    const years = [];
    for (let year = startYear; year <= startYear + 10; year += 1) {
      years.push({
        year,
        occurrences: calendarOccurrences.filter(
          (occurrence) => occurrence.date.getFullYear() === year
        ),
      });
    }
    return years;
  }, [calendarView, calendarAnchorDate, calendarOccurrences]);
  const calendarTitle = useMemo(() => {
    if (calendarView === "day") {
      return calendarAnchorDate.toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      });
    }
    if (calendarView === "month") {
      return calendarAnchorDate.toLocaleDateString(undefined, {
        month: "long",
        year: "numeric",
      });
    }
    if (calendarView === "year") {
      return `${calendarAnchorDate.getFullYear()}`;
    }
    const startYear = calendarAnchorDate.getFullYear() - 5;
    const endYear = calendarAnchorDate.getFullYear() + 5;
    return `${startYear} - ${endYear}`;
  }, [calendarAnchorDate, calendarView]);

  const refreshLists = useCallback(async ({ showLoading = true } = {}) => {
    if (showLoading) {
      setLoadingLists(true);
    }
    setIsRefreshingLists(true);
    setListError("");

    try {
      const [groceryData, reminderData] = await Promise.all([
        fetchGroceryItems(),
        fetchReminders(),
      ]);
      setGroceryItems(groceryData);
      setReminders(reminderData);
      setLastSyncedAt(Date.now());
    } catch (error) {
      const detail =
        error instanceof Error && error.message
          ? error.message
          : "Could not load list data from backend.";
      setListError(detail);
    } finally {
      if (showLoading) {
        setLoadingLists(false);
      }
      setIsRefreshingLists(false);
    }
  }, []);

  const submitMessage = useCallback(
    async (text) => {
      const value = text.trim();
      if (!value) return;

      setMessages((current) => [...current, createMessage("user", value)]);
      setInputText("");
      setChatError("");
      setIsSubmitting(true);

      try {
        const result = await sendAIMessage(value, chatSessionId);
        const assistantText =
          typeof result?.response === "string" && result.response.trim()
            ? result.response
            : "Done.";

        setMessages((current) => [...current, createMessage("assistant", assistantText)]);
        if (
          Array.isArray(result?.state?.grocery_items) &&
          Array.isArray(result?.state?.reminders)
        ) {
          setGroceryItems(result.state.grocery_items);
          setReminders(result.state.reminders);
          setLastSyncedAt(Date.now());
        } else {
          await refreshLists({ showLoading: false });
        }
      } catch (error) {
        const detail =
          error instanceof Error && error.message
            ? error.message
            : "Unable to process the request right now.";
        setMessages((current) => [
          ...current,
          createMessage("assistant", "I could not process that right now. Please try again."),
        ]);
        setChatError(detail);
      } finally {
        setIsSubmitting(false);
      }
    },
    [chatSessionId, refreshLists]
  );

  useEffect(() => {
    void refreshLists({ showLoading: true });
  }, [refreshLists]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    let sessionId = window.localStorage.getItem("assistant-session-id");
    if (!sessionId) {
      sessionId =
        typeof window.crypto?.randomUUID === "function"
          ? window.crypto.randomUUID()
          : `session-${Date.now()}`;
      window.localStorage.setItem("assistant-session-id", sessionId);
    }
    setChatSessionId(sessionId);
  }, []);

  useEffect(() => {
    submitMessageRef.current = submitMessage;
  }, [submitMessage]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isSubmitting]);

  useEffect(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceSupported(false);
      setVoiceSupportChecked(true);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = "en-US";

    recognition.onstart = () => {
      setIsListening(true);
      setVoiceError("");
    };

    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();

      if (transcript) {
        setInputText(transcript);
        void submitMessageRef.current?.(transcript);
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setVoiceError("Microphone permission denied.");
      } else if (event.error === "no-speech") {
        setVoiceError("No speech detected. Try again.");
      } else {
        setVoiceError("Voice input failed. Please try again.");
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = recognition;
    setVoiceSupported(true);
    setVoiceSupportChecked(true);

    return () => {
      recognitionRef.current = null;
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
    };
  }, []);

  function handleSend() {
    void submitMessage(inputText);
  }

  const runListMutation = useCallback(
    async (mutationCallback, fallbackMessage) => {
      setListError("");
      setIsMutatingList(true);
      try {
        await mutationCallback();
        await refreshLists({ showLoading: false });
      } catch (error) {
        const detail =
          error instanceof Error && error.message ? error.message : fallbackMessage;
        setListError(detail);
      } finally {
        setIsMutatingList(false);
      }
    },
    [refreshLists]
  );

  function handleToggleGrocery(item) {
    void runListMutation(
      async () => {
        await updateGroceryItem(item.id, {
          name: item.name,
          completed: !item.completed,
        });
      },
      "Could not update grocery item."
    );
  }

  function handleDeleteGrocery(itemId) {
    void runListMutation(
      async () => {
        await deleteGroceryItem(itemId);
      },
      "Could not delete grocery item."
    );
  }

  function handleToggleReminder(reminder) {
    void runListMutation(
      async () => {
        await updateReminder(reminder.id, {
          text: reminder.text,
          due_date: reminder.due_date,
          completed: !reminder.completed,
          recurrence_rule: reminder.recurrence_rule || "none",
          is_todo: Boolean(reminder.is_todo),
        });
      },
      "Could not update reminder."
    );
  }

  function handleDeleteReminder(reminderId) {
    void runListMutation(
      async () => {
        await deleteReminder(reminderId);
      },
      "Could not delete reminder."
    );
  }

  function handleRetryLists() {
    void refreshLists({ showLoading: true });
  }

  function handleCalendarStep(direction) {
    setCalendarAnchorDate((current) => {
      if (calendarView === "day") {
        return addDays(current, direction);
      }
      if (calendarView === "month") {
        return addMonths(current, direction);
      }
      if (calendarView === "year") {
        return addYears(current, direction);
      }
      return addYears(current, direction * 6);
    });
  }

  function handleCalendarZoomIn() {
    setCalendarView((current) => {
      const currentIndex = CALENDAR_VIEWS.indexOf(current);
      return CALENDAR_VIEWS[Math.max(0, currentIndex - 1)];
    });
  }

  function handleCalendarZoomOut() {
    setCalendarView((current) => {
      const currentIndex = CALENDAR_VIEWS.indexOf(current);
      return CALENDAR_VIEWS[Math.min(CALENDAR_VIEWS.length - 1, currentIndex + 1)];
    });
  }

  function handleOpenDay(date) {
    setCalendarAnchorDate(new Date(date));
    setCalendarView("day");
  }

  function toggleVoiceInput() {
    if (voiceSupported !== true || !recognitionRef.current) {
      setVoiceError("Voice input is not supported in this browser.");
      return;
    }

    setVoiceError("");
    if (isListening) {
      recognitionRef.current.stop();
      return;
    }

    try {
      recognitionRef.current.start();
    } catch (error) {
      setVoiceError("Could not start voice input. Try again.");
    }
  }

  function onInputKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  }

  const currentScreenMeta = SCREEN_META[activeScreen];

  return (
    <main className="app-shell app-shell-tabs">
      <header className="hero hero-screen">
        <div className="section-heading">
          <h1 className="app-title">{currentScreenMeta.title}</h1>
          <span className="sync-badge">
            {isRefreshingLists
              ? "Syncing..."
              : lastSyncedAt
                ? `Synced ${new Date(lastSyncedAt).toLocaleTimeString()}`
                : "Not synced yet"}
          </span>
        </div>
        <p className="hero-text">{currentScreenMeta.subtitle}</p>
      </header>

      <div className="screen-content">
        {activeScreen === "assistant" ? (
          <section className="card screen-card chat-card">
            <p className="supporting-text">
              Try: "buy milk", "remind me in 2 days to call mom", or "remind me to take out
              the trash".
            </p>

            <div className="chat-surface">
              <div className="chat-messages">
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`message-row ${
                      message.role === "user" ? "message-row-user" : "message-row-assistant"
                    }`}
                  >
                    <div
                      className={`message-bubble ${
                        message.role === "user" ? "message-bubble-user" : "message-bubble-assistant"
                      }`}
                    >
                      <span className="message-role">
                        {message.role === "user" ? "You" : "Assistant"}
                      </span>
                      <p className="message-text">{message.text}</p>
                    </div>
                  </div>
                ))}
                {isSubmitting ? (
                  <div className="message-row message-row-assistant">
                    <div className="typing-bubble">
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                    </div>
                  </div>
                ) : null}
                <div ref={chatEndRef} />
              </div>

              <div className="composer-wrap">
                <div className="chat-row">
                  <textarea
                    className="chat-input"
                    value={inputText}
                    onChange={(event) => setInputText(event.target.value)}
                    onKeyDown={onInputKeyDown}
                    placeholder="Message your assistant..."
                  />
                  <button
                    className="button button-primary"
                    onClick={handleSend}
                    disabled={!inputText.trim() || isSubmitting}
                    aria-label="Send message"
                  >
                    Send
                  </button>
                  <button
                    className={`button ${isListening ? "button-listening" : "button-secondary"}`}
                    onClick={toggleVoiceInput}
                    disabled={voiceSupported !== true || isSubmitting}
                    aria-label={isListening ? "Stop voice input" : "Start voice input"}
                  >
                    {isListening ? "Stop" : "Speak"}
                  </button>
                </div>
              </div>
            </div>

            {isSubmitting ? <p className="supporting-text">Processing your request...</p> : null}
            {chatError ? <p className="chat-error">{chatError}</p> : null}
            {isListening ? <p className="voice-status">Listening... speak now.</p> : null}
            {voiceError ? <p className="voice-error">{voiceError}</p> : null}
            {voiceSupportChecked && voiceSupported === false ? (
              <p className="supporting-text">
                Voice input is not available in this browser. Please use text input.
              </p>
            ) : null}
          </section>
        ) : null}

        {activeScreen === "groceries" ? (
          <section className="card screen-card">
            {loadingLists ? (
              <p className="supporting-text">Loading grocery data...</p>
            ) : listError ? (
              <div className="error-row">
                <p className="supporting-text">Could not refresh data: {listError}</p>
                <button className="button button-ghost" onClick={handleRetryLists}>
                  Retry
                </button>
              </div>
            ) : groceryItems.length === 0 ? (
              <p className="supporting-text">No grocery items yet.</p>
            ) : (
              <ul className="list">
                {groceryItems.map((item) => (
                  <li className="list-item" key={item.id}>
                    <div className="list-item-main">
                      <span>{item.name}</span>
                      {item.completed ? <span className="pill-complete">Completed</span> : null}
                    </div>
                    <div className="item-actions">
                      <button
                        className="button button-inline"
                        onClick={() => handleToggleGrocery(item)}
                        disabled={isRefreshingLists || isMutatingList}
                      >
                        {item.completed ? "Undo" : "Complete"}
                      </button>
                      <button
                        className="button button-inline button-inline-danger"
                        onClick={() => handleDeleteGrocery(item.id)}
                        disabled={isRefreshingLists || isMutatingList}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {activeScreen === "reminders" ? (
          <section className="card screen-card">
            {loadingLists ? (
              <p className="supporting-text">Loading reminder data...</p>
            ) : listError ? (
              <div className="error-row">
                <p className="supporting-text">Could not refresh data: {listError}</p>
                <button className="button button-ghost" onClick={handleRetryLists}>
                  Retry
                </button>
              </div>
            ) : (
              <div className="reminders-pane">
                {dueReminders.length > 0 ? (
                  <div className="due-banner">
                    <strong>Due now:</strong> {dueReminders.length}
                  </div>
                ) : null}
                <div className="calendar-shell">
                  <div className="calendar-toolbar">
                    <div className="calendar-nav">
                      <button
                        className="button button-inline"
                        onClick={() => handleCalendarStep(-1)}
                        aria-label="Go to previous calendar range"
                      >
                        Prev
                      </button>
                      <div className="calendar-title-wrap">
                        <strong>{calendarTitle}</strong>
                        <small className="supporting-text calendar-view-label">
                          {CALENDAR_VIEW_LABELS[calendarView]}
                        </small>
                      </div>
                      <button
                        className="button button-inline"
                        onClick={() => handleCalendarStep(1)}
                        aria-label="Go to next calendar range"
                      >
                        Next
                      </button>
                    </div>
                    <div className="calendar-zoom">
                      <button
                        className="button button-inline"
                        onClick={handleCalendarZoomIn}
                        disabled={calendarView === "day"}
                      >
                        Zoom In
                      </button>
                      <button
                        className="button button-inline"
                        onClick={handleCalendarZoomOut}
                        disabled={calendarView === "multi-year"}
                      >
                        Zoom Out
                      </button>
                    </div>
                  </div>

                  {calendarView === "day" ? (
                    <div className="day-calendar">
                      <div className="day-calendar-header">
                        <strong>
                          {calendarAnchorDate.toLocaleDateString(undefined, {
                            weekday: "long",
                          })}
                        </strong>
                        <small className="supporting-text">
                          {selectedDayOccurrences.length} event
                          {selectedDayOccurrences.length === 1 ? "" : "s"}
                        </small>
                      </div>
                      {selectedDayOccurrences.length === 0 ? (
                        <p className="supporting-text">No events for this day.</p>
                      ) : (
                        <ul className="day-events-list">
                          {selectedDayOccurrences.map((occurrence) => (
                            <li className="day-event-item" key={occurrence.occurrence_id}>
                              <div className="day-event-text">
                                <strong>{occurrence.text}</strong>
                                <small className="supporting-text">
                                  {occurrence.date.toLocaleTimeString(undefined, {
                                    hour: "numeric",
                                    minute: "2-digit",
                                  })}
                                  {occurrence.recurrence_rule === "yearly"
                                    ? " - repeats yearly"
                                    : ""}
                                </small>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}

                  {calendarView === "month" ? (
                    <div className="month-calendar">
                      <div className="calendar-weekdays">
                        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
                          <span key={day}>{day}</span>
                        ))}
                      </div>
                      <div className="calendar-grid">
                        {monthGridDays.map((day) => {
                          const dayKey = toDateKey(day);
                          const dayOccurrences = occurrencesByDate.get(dayKey) || [];
                          const isCurrentMonth = day.getMonth() === calendarAnchorDate.getMonth();
                          const isSelectedDay = dayKey === selectedDayKey;
                          return (
                            <div
                              role="button"
                              tabIndex={0}
                              className={`calendar-day ${isCurrentMonth ? "" : "calendar-day-muted"} ${
                                isSelectedDay ? "calendar-day-selected" : ""
                              }`}
                              key={dayKey}
                              onClick={() => handleOpenDay(day)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  handleOpenDay(day);
                                }
                              }}
                            >
                              <span className="calendar-day-number">{day.getDate()}</span>
                              <div className="calendar-day-events">
                                {dayOccurrences.slice(0, 2).map((occurrence) => (
                                  <div
                                    className="calendar-event-chip"
                                    key={occurrence.occurrence_id}
                                  >
                                    {occurrence.text}
                                  </div>
                                ))}
                                {dayOccurrences.length > 2 ? (
                                  <span className="calendar-more-events">
                                    +{dayOccurrences.length - 2} more
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {calendarView === "year" ? (
                    <div className="year-calendar">
                      {yearMonthBuckets.map((monthBucket) => (
                        <div className="year-month-card" key={monthBucket.monthIndex}>
                          <div className="year-month-header">
                            <strong>{monthBucket.monthLabel}</strong>
                            <span className="tab-count">{monthBucket.occurrences.length}</span>
                          </div>
                          {monthBucket.occurrences.length === 0 ? (
                            <p className="supporting-text">No events</p>
                          ) : (
                            <ul className="calendar-summary-list">
                              {monthBucket.occurrences.slice(0, 3).map((occurrence) => (
                                <li key={occurrence.occurrence_id}>
                                  <button
                                    type="button"
                                    className="calendar-link-button"
                                    onClick={() => handleOpenDay(occurrence.date)}
                                  >
                                    {occurrence.date.toLocaleDateString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                    })}{" "}
                                    - {occurrence.text}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {calendarView === "multi-year" ? (
                    <div className="multi-year-calendar">
                      {multiYearBuckets.map((yearBucket) => (
                        <div className="multi-year-row" key={yearBucket.year}>
                          <div className="multi-year-label">
                            <strong>{yearBucket.year}</strong>
                            <span className="tab-count">{yearBucket.occurrences.length}</span>
                          </div>
                          {yearBucket.occurrences.length === 0 ? (
                            <p className="supporting-text">No events</p>
                          ) : (
                            <ul className="calendar-summary-list">
                              {yearBucket.occurrences.slice(0, 4).map((occurrence) => (
                                <li key={occurrence.occurrence_id}>
                                  <button
                                    type="button"
                                    className="calendar-link-button"
                                    onClick={() => handleOpenDay(occurrence.date)}
                                  >
                                    {occurrence.date.toLocaleDateString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                    })}{" "}
                                    - {occurrence.text}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </section>
        ) : null}

        {activeScreen === "todos" ? (
          <section className="card screen-card">
            {loadingLists ? (
              <p className="supporting-text">Loading to-do data...</p>
            ) : listError ? (
              <div className="error-row">
                <p className="supporting-text">Could not refresh data: {listError}</p>
                <button className="button button-ghost" onClick={handleRetryLists}>
                  Retry
                </button>
              </div>
            ) : todoReminders.length === 0 ? (
              <p className="supporting-text">No to-do items for today.</p>
            ) : (
              <ul className="list">
                {todoReminders.map((todo) => (
                  <li className="list-item" key={todo.id}>
                    <div className="list-item-main">
                      <div>{todo.text}</div>
                      <small className="supporting-text">
                        Due: {todo.due_date}
                        {dueReminderIds.has(todo.id) ? " (due now)" : ""}
                        {todo.completed ? " (completed)" : ""}
                      </small>
                    </div>
                    <div className="item-actions">
                      <button
                        className="button button-inline"
                        onClick={() =>
                          handleToggleReminder({
                            ...todo,
                            recurrence_rule: todo.recurrence_rule || "none",
                            is_todo: true,
                          })
                        }
                        disabled={isRefreshingLists || isMutatingList}
                      >
                        {todo.completed ? "Undo" : "Complete"}
                      </button>
                      <button
                        className="button button-inline button-inline-danger"
                        onClick={() => handleDeleteReminder(todo.id)}
                        disabled={isRefreshingLists || isMutatingList}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>

      <nav className="bottom-tabbar" aria-label="Main navigation">
        <button
          type="button"
          className={`bottom-tabbar-button ${
            activeScreen === "assistant" ? "bottom-tabbar-button-active" : ""
          }`}
          onClick={() => setActiveScreen("assistant")}
        >
          AI Assistant
        </button>
        <button
          type="button"
          className={`bottom-tabbar-button ${
            activeScreen === "groceries" ? "bottom-tabbar-button-active" : ""
          }`}
          onClick={() => setActiveScreen("groceries")}
        >
          Groceries
        </button>
        <button
          type="button"
          className={`bottom-tabbar-button ${
            activeScreen === "reminders" ? "bottom-tabbar-button-active" : ""
          }`}
          onClick={() => setActiveScreen("reminders")}
        >
          Reminders
        </button>
        <button
          type="button"
          className={`bottom-tabbar-button ${
            activeScreen === "todos" ? "bottom-tabbar-button-active" : ""
          }`}
          onClick={() => setActiveScreen("todos")}
        >
          To-do's
        </button>
      </nav>
    </main>
  );
}
