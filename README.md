# AI Personal Assistant (MVP)

Simple AI-powered personal assistant web app with:
- NextJS frontend (local run)
- FastAPI backend (Docker)
- SQLite persistence (Docker volume)
- OpenRouter for intent parsing

## Project Structure

- `frontend/`
- `backend/`
- `docs/`
- `PLAN.md` and `AGENTS.md` (mirrored with docs versions)

## Environment

1. Copy `.env.example` to `.env`
2. Set:
   - `OPENROUTER_API_KEY`

`.env` is ignored by git to prevent secret leaks.

## Current Status

Part 1 (Project Setup) is complete.
Part 2 (Docker + FastAPI + SQLite foundation) is complete.
Part 3 (data models + persistence helpers) is complete.
Part 4 (core CRUD APIs) is complete.
Part 5 (frontend UI foundation) is complete.
Part 6 (voice input UI flow) is implemented.
Part 7 (AI integration endpoint) is complete.
Part 8 (AI action execution + UI loop) is complete.
Part 9 (due reminder display on load) is complete.
Part 10 (stability + polish) is complete.

## Backend Run Commands (Current)

- Start backend in Docker:
  - `docker compose up --build -d`
- Health check:
  - `curl http://localhost:8001/api/health`

Default host port is `8001`. You can override it with `BACKEND_PORT`, for example:
- `BACKEND_PORT=8010 docker compose up --build -d`

## Frontend Run Commands (Current)

- Install dependencies:
  - `cd frontend && npm install`
- Start dev server:
  - `cd frontend && npm run dev -- --port 3000`
- Build check:
  - `cd frontend && npm run build`

## Voice Input Note

- Web Speech API voice flow is implemented in the frontend.
- Full transcription behavior must be validated manually in a supported browser
  with microphone permission.

## AI Chat Endpoint (Current)

- Endpoint:
  - `POST /api/ai/chat`
- Request shape:
  - `{"message":"Milk is gone"}`
- Response shape:
  - `response` (text)
  - `actions.add_grocery` (string array)
  - `actions.create_reminder` (`text`, `due_in_days`)
  - `db_actions.create_reminder` (`text`, `due_date` ISO timestamp)

OpenRouter is used when `OPENROUTER_API_KEY` is configured.
If the key is missing, a lightweight local fallback parser keeps the endpoint usable.

## Manual QA

- Run checklist: `docs/MANUAL_TEST_CHECKLIST.md`
