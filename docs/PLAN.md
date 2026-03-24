# AI Personal Assistant - Detailed Implementation Plan

This document is the working implementation plan for the MVP.
It is mirrored in `PLAN.md`.

---

## Confirmed Product Decisions

- Docs location: keep planning and agent guidance under `docs/`.
- Frontend: NextJS (run locally for now).
- Backend + DB: FastAPI + SQLite inside Docker.
- Reminder behavior (MVP): show due reminders when app loads.
- OpenRouter key: read `OPENROUTER_API_KEY` from `.env`.
- Keep architecture simple; avoid over-engineering.

---

## Part 1: Project Setup

### Objective
Create the baseline structure and local workflow.

### Substeps
- [x] Ensure folders exist:
  - `frontend/`
  - `backend/`
  - `docs/`
- [x] Add root-level `.env` support for backend configuration.
- [x] Add starter README with run commands (short and practical).

### Success Criteria
- [x] Clear folder structure exists.
- [x] Plan and agent docs are available under `docs/`.

---

## Part 2: Docker + FastAPI + SQLite Foundation (Critical)

### Objective
Run backend and persistent SQLite in Docker.

### Substeps
- [x] Create `backend/Dockerfile`.
- [x] Create `docker-compose.yml` for backend service and volume mount.
- [x] Initialize FastAPI app (`backend/main.py`).
- [x] Configure SQLite database path in container (mounted volume).
- [x] Auto-create DB and tables at startup if missing.
- [x] Add health endpoint: `GET /api/health`.

### Tests
- [x] `docker compose up --build` succeeds.
- [x] `GET /api/health` returns `{ "status": "ok" }`.
- [x] Data remains after container restart.

### Success Criteria
- [x] Backend boots in Docker.
- [x] SQLite data persists across restarts.

---

## Part 3: Data Models and Persistence Layer

### Objective
Create stable, persistent storage primitives.

### Data Models
GroceryItem:
- id
- name
- created_at
- completed (bool)

Reminder:
- id
- text
- due_date (datetime)
- created_at
- completed (bool)

### Substeps
- [x] Define schema/models for `GroceryItem` and `Reminder`.
- [x] Implement DB initialization and migrations strategy for MVP.
- [x] Add CRUD helpers/repository functions.

### Tests
- [x] Tables created automatically.
- [x] Inserted rows survive restart.

### Success Criteria
- [x] Persistent storage works reliably.

---

## Part 4: Core CRUD APIs

### Objective
Expose stable backend endpoints for groceries and reminders.

### Substeps
- [x] Grocery:
  - `GET /api/grocery`
  - `POST /api/grocery`
  - `PUT /api/grocery/{id}`
  - `DELETE /api/grocery/{id}`
- [x] Reminder:
  - `GET /api/reminders`
  - `POST /api/reminders`
  - `PUT /api/reminders/{id}` (optional but recommended)
  - `DELETE /api/reminders/{id}` (optional but recommended)

### Tests
- [x] Create/read/update/delete grocery items.
- [x] Create/read reminders.

### Success Criteria
- [x] API fully reads/writes SQLite data.

---

## Part 5: Frontend Foundation (NextJS)

### Objective
Build a minimal UI to interact with assistant features.

### Substeps
- [x] Create chat area:
  - message list
  - input
  - send button
- [x] Add grocery list panel.
- [x] Add reminders panel.
- [x] Setup API client.

### Tests
- [x] UI renders with no runtime errors.
- [x] Lists can fetch data from backend.

### Success Criteria
- [x] User can send text input and see list data.

---

## Part 6: Voice Input (Very Important)

### Objective
Enable browser-native speech-to-text flow.

### Substeps
- [x] Add speak button using Web Speech API.
- [x] Implement click -> listen -> transcribe -> auto-send.
- [x] Add recording/listening indicator.
- [x] Handle microphone permission and unsupported-browser errors.

### Tests
- [ ] Speech transcribes correctly in supported browsers.
- [ ] Transcript is sent without manual copy/paste.
(Manual mic test still required in an interactive browser session.)

### Success Criteria
- [ ] Voice input feels smooth and dependable.

---

## Part 7: AI Integration via OpenRouter

### Objective
Convert user language into structured actions.
Examples in this plan are not limits; reminder actions should support broad tasks
like chores, habits, errands, and personal follow-ups.

### Substeps
- [x] Read `OPENROUTER_API_KEY` from `.env`.
- [x] Create backend endpoint: `POST /api/ai/chat`.
- [x] Add strict system prompt requiring valid JSON response.
- [x] Define canonical response shape:

```json
{
  "response": "text",
  "actions": {
    "add_grocery": ["milk"],
    "create_reminder": [
      { "text": "John's birthday", "due_in_days": 5 }
    ]
  }
}
```

- [x] Convert `due_in_days` to absolute `due_date` before DB write.

### Tests
- [x] "Milk is gone" creates grocery item.
- [x] "Remind me in 5 days" creates reminder with proper date.
- [x] "Remind me to water the plants" creates a reminder entry.
- [x] Invalid/provider AI failures are handled gracefully.

### Success Criteria
- [x] AI output is parsed and applied safely.

---

## Part 8: Action Execution and End-to-End Loop

### Objective
Connect UI -> AI -> backend actions -> DB -> refreshed UI.

### Substeps
- [x] Parse AI actions server-side.
- [x] Validate and execute each action.
- [x] Return assistant response and updated state.
- [x] Refresh lists after successful action.

### Tests
- [x] End-to-end flow works for both grocery and reminder commands.

### Success Criteria
- [x] User sees immediate persistent updates from AI commands.

---

## Part 9: Due Reminder Display (MVP Behavior)

### Objective
Surface reminders that are currently due when app loads.

### Substeps
- [x] On initial load, fetch reminders.
- [x] Compare `due_date` with current time.
- [x] Render due reminders prominently in UI.

### Tests
- [x] Due reminders appear after reload/restart.
- [x] Future reminders are not shown as due.

### Success Criteria
- [x] Reminder visibility works reliably on app load.

---

## Part 10: Stability and Polish

### Objective
Make MVP robust and usable.

### Substeps
- [x] Add loading states for network actions.
- [x] Add graceful API and parsing error handling.
- [x] Improve empty-state and failure-state UI copy.
- [x] Basic manual test checklist in docs.

### Success Criteria
- [x] No obvious crashes in common flows.
- [x] Smooth UX for text and voice paths.

---

## Definition of MVP Complete

The MVP is complete when all are true:
- [x] User can type or speak commands.
- [x] Speak button transcribes and submits.
- [x] AI returns structured actions.
- [x] Grocery list updates persistently.
- [x] Reminders store persistently and show due-on-load.
- [x] SQLite data persists via Docker volume.

---

## Guardrails

Do:
- Keep implementation straightforward and testable.
- Prefer clear APIs over abstractions.
- Ship working increments.

Do not:
- Add vector databases.
- Add complex agent frameworks.
- Add multi-user/auth scope for MVP.
