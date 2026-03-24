# AI Personal Assistant Web App (MVP) - Agent Instructions

This file defines project requirements and coding guardrails for AI agents.
It is mirrored in `AGENTS.md`.

---

## Product Goal

Build a simple AI-powered personal assistant web app where a user can:
- Type or speak commands.
- Add grocery items from natural language.
- Create reminders from natural language.
- Capture broad personal-assistant tasks (chores, errands, habits, calendar-like reminders).
- Keep persistent memory across reloads and restarts.

---

## Confirmed Scope Decisions

- Frontend: NextJS (run locally for now).
- Backend: FastAPI (Dockerized).
- Database: SQLite (inside backend container with persistent volume).
- Reminders: show due reminders when app loads (no push notification service in MVP).
- AI provider: OpenRouter using `OPENROUTER_API_KEY` from `.env`.
- If API key is missing locally, allow lightweight fallback parsing for development.

---

## Critical Functional Requirements

1. Persistent storage is mandatory.
2. Voice input is mandatory.
3. AI must return structured actions.
4. Backend executes actions; AI must never write to DB directly.

If user says "Milk is gone", the item must still exist after refresh/restart.
If user creates a reminder, it must persist and appear when due on app load.
Example intents are examples only, not limits. Reminder text can represent many task types.

---

## Voice Input Requirements

Use browser Web Speech API:
1. Click speak button.
2. Capture speech.
3. Convert speech to text.
4. Auto-send transcript to backend/AI flow.

Implementation rules:
- Keep it simple and browser-native.
- Handle unsupported browser and mic permission errors gracefully.

---

## Backend and Data Rules

### Canonical Data Models

GroceryItem:
- id
- name
- created_at
- completed

Reminder:
- id
- text
- due_date (absolute datetime)
- created_at
- completed

### AI Action Contract

Target response shape:

```json
{
  "response": "Added milk to your grocery list.",
  "actions": {
    "add_grocery": ["milk"],
    "create_reminder": [
      { "text": "John's birthday", "due_in_days": 5 }
    ]
  }
}
```

Rule:
- Backend converts `due_in_days` into `due_date` before writing to DB.
- `create_reminder` supports broad reminder/task text (e.g., "water plants", "take out trash").

---

## API Expectations (MVP)

- `GET /api/health`
- `GET /api/grocery`
- `POST /api/grocery`
- `PUT /api/grocery/{id}`
- `DELETE /api/grocery/{id}`
- `GET /api/reminders`
- `POST /api/reminders`
- `PUT /api/reminders/{id}`
- `DELETE /api/reminders/{id}`
- `POST /api/ai/chat`

---

## Simplicity Guardrails

Do:
- Keep architecture straightforward.
- Prefer explicit and readable code.
- Build incrementally and verify each step.

Do not:
- Add vector databases.
- Add complex agent frameworks.
- Add multi-user auth flows.
- Add premature abstractions.

---

## Documentation Rules

- Keep plan details in `docs/PLAN.md`.
- Keep agent guidance in `docs/AGENTS.md`.
- Keep root `PLAN.md` and `AGENTS.md` synchronized with docs copies.
- Keep README short and practical (no long, decorative docs).

---

## Working Sequence

Build in this order:
1. Docker + FastAPI + SQLite persistence.
2. CRUD APIs.
3. NextJS UI.
4. Voice input.
5. AI endpoint and action parsing.
6. End-to-end loop and polish.

---

## Definition of Done (MVP)

The MVP is done only if:
- Text input works.
- Speak button works end-to-end.
- AI structured actions are parsed safely.
- Grocery and reminders persist in SQLite.
- Due reminders display on app load.
- Data survives backend restarts.
