# Code Review — AI Personal Assistant MVP

**Reviewed:** 2026-03-24  
**Scope:** All backend, frontend, infrastructure, and documentation files.  
**Reviewer:** AI agent (full file-by-file read)

---

## 1. Overall Assessment

The MVP is well-structured and achieves its stated goals. The separation of concerns across `ai.py`, `db.py`, and `main.py` is clear. The frontend is clean React/Next.js with good state management patterns. Error handling is present at every layer. The AI fallback mechanism was a pragmatic decision that kept the project movable when the API key was misconfigured.

**Summary rating per area:**

| Area | Rating | Notes |
|---|---|---|
| Architecture | Good | Clean layering: UI → Next.js proxy → FastAPI → SQLite |
| Backend correctness | Good | Minor edge cases documented below |
| Frontend correctness | Good | A few missing UX details |
| Security | Acceptable for MVP | Key gaps documented below |
| Error handling | Good | Comprehensive at all layers |
| Code quality | Good | Consistent style, good type hints |
| Tests | Weak | Manual checklist only, no automated tests |
| Infrastructure | Good | Docker + volume persistence works correctly |
| Documentation | Good | PLAN.md and AGENTS.md are kept in sync |

---

## 2. Backend

### 2.1 `backend/db.py`

**Strengths:**
- Parameterised queries throughout — no risk of SQL injection.
- `row_factory = sqlite3.Row` gives clean dict-like access without manual column mapping.
- DB initialisation creates indexes on `reminders.due_date` and `reminders.completed`, which is forward-thinking for filter queries.
- The `os.makedirs(db_dir, exist_ok=True)` guard prevents crashes when the `/data` directory is missing.

**Issues:**

1. **New connection per call, but no connection pooling guard.**  
   Each CRUD function opens and closes its own connection. For SQLite under low concurrency this is fine, but the pattern means a burst of parallel requests will open many short-lived connections. For now this is acceptable; worth noting for when traffic grows.

2. **`update_grocery_item` / `update_reminder` commit even when row does not exist.**  
   The `UPDATE` runs, commits (a no-op), then the `SELECT` returns `None`, and the caller returns `None` → 404. The logic is correct but the commit is wasted work. A row-count check before commit would be slightly cleaner:
   ```python
   cursor = connection.execute("UPDATE grocery_items SET ... WHERE id = ?", ...)
   if cursor.rowcount == 0:
       return None
   ```

3. **Sort order inconsistency.**  
   `list_grocery_items` and `list_reminders` both order by `id DESC`, which shows newest items first. This is fine for groceries but for reminders it means the most urgent (soonest due) items are not surfaced first. Consider `ORDER BY due_date ASC` for reminders so the user sees upcoming items at the top.

4. **`app_meta` table is created but never used.**  
   The table is defined in `initialize_database()` but no code reads or writes it. Remove it or add a comment explaining its planned future use (e.g., schema version tracking).

5. **No `PRAGMA journal_mode=WAL`.**  
   SQLite defaults to DELETE journaling, which causes write locks to block all reads. Setting `WAL` mode after connecting (once, on first connection) would significantly improve concurrent read/write behaviour at zero cost.

---

### 2.2 `backend/ai.py`

**Strengths:**
- Pydantic models (`ReminderAction`, `ParsedActions`, `ParsedAIResponse`) catch malformed AI responses before they touch the database.
- `_extract_json_payload` gracefully strips markdown fences or prose that the model may wrap around the JSON.
- `_sanitize_response` ensures empty strings don't reach the database.
- `to_db_actions` correctly converts `due_in_days` to an absolute UTC ISO timestamp before the DB write.
- The local fallback is a smart development-time safety net.

**Issues:**

1. **A new `httpx.AsyncClient` is created for every request.**  
   `async with httpx.AsyncClient(...) as client:` inside `request_structured_actions` creates and tears down a TCP connection pool on each call. This adds latency and is wasteful. The client should be created once at module level or injected via FastAPI's lifespan:
   ```python
   # at module level
   _http_client: httpx.AsyncClient | None = None
   ```
   or passed via dependency injection.

2. **No retry logic for transient failures.**  
   OpenRouter can return transient 429 (rate limit) or 5xx errors. Without retry + exponential backoff, a single bad response surfaces as a user-facing error. Even one automatic retry would improve reliability.

3. **`_read_api_key_from_env_file` has a raw-key fallback that is ambiguous.**  
   Lines 100–102 treat any line without `=` as a raw key value. If the mounted `.env` file ever has a blank line or a comment that is accidentally not prefixed with `#`, it would be returned as the API key. The logic should be tightened to require the `OPENROUTER_API_KEY=` prefix only:
   ```python
   # Remove the "bare line" fallback — it is too permissive
   ```

4. **The local fallback only handles `"remind me"` and `"buy"` patterns.**  
   Any other phrasing (e.g., "Add eggs to the list", "I need to water plants") returns the generic "AI provider not configured" message with no actions. This is acceptable as a fallback but should be documented more clearly in the UI.

5. **`OPENROUTER_MODEL` default is `openai/gpt-4o-mini`.**  
   This is a sensible default, but it is hardcoded as a string constant in the same file that reads the env var. If someone sets `OPENROUTER_MODEL` in their environment, it will be picked up correctly. No bug here, just worth noting the override path works.

6. **No conversation history is sent to the AI.**  
   Every message is sent as a fresh single-turn conversation with only the system prompt. The AI has no memory of previous turns. This means commands like "actually, add two more" will not work. For MVP this is fine, but should be tracked as a known limitation.

7. **No context injection (current list state).**  
   The AI does not know what is already on the grocery list or which reminders exist. Commands like "remove milk" or "mark eggs as done" cannot be handled because the AI has no data context. This is a post-MVP capability gap.

---

### 2.3 `backend/main.py`

**Strengths:**
- `lifespan` context manager is the correct FastAPI pattern for startup logic.
- Pydantic request models with `Field(min_length=1)` give clean 422 validation before any business logic runs.
- The AI chat endpoint catches specific exception types (`RuntimeError`, `httpx.HTTPStatusError`, `ValueError`, etc.) and maps them to appropriate HTTP status codes (502, 503).
- `_apply_db_actions` strips and validates before inserting, adding a second layer of defence after Pydantic.

**Issues:**

1. **CORS is not configured.**  
   The FastAPI app has no `CORSMiddleware`. Currently all browser traffic goes through the Next.js proxy, so this is not a problem. However, if anyone tries to call the backend directly from a browser (e.g., for testing or a future mobile app), all requests will be blocked. Adding permissive CORS for development would be low-risk and useful:
   ```python
   from fastapi.middleware.cors import CORSMiddleware
   app.add_middleware(CORSMiddleware, allow_origins=["*"], ...)
   ```

2. **The AI chat endpoint returns full list state on every message.**  
   `list_grocery_items()` and `list_reminders()` are called after every `/api/ai/chat` request and returned in the response body. The frontend then ignores this in favour of its own `refreshLists()` call. This means two round trips to the DB and two fetches from the client per message. The state in the chat response is redundant and could be removed, or the frontend could use it directly instead of re-fetching.

3. **No rate limiting on the AI endpoint.**  
   A malicious or looping client can hammer `POST /api/ai/chat` indefinitely, incurring OpenRouter API costs. Even a simple in-memory token bucket would be worthwhile once the app is exposed beyond localhost.

4. **`GroceryUpdateRequest.completed` has no default value.**  
   This means the `PUT /api/grocery/{id}` endpoint requires `completed` to always be supplied. If the caller only wants to rename an item, they must also send the current `completed` state. A `PATCH` endpoint or an optional field would be more ergonomic.

5. **`status_code` for the blank-message check is hardcoded as `422`.**  
   Pydantic will already return 422 for a missing or short `message` field (due to `Field(min_length=1)`). The manual `.strip()` check on line 166 guards against a message that is all whitespace, which Pydantic's `min_length` does not catch. The code is correct, but the magic number `422` should ideally use `status.HTTP_422_UNPROCESSABLE_ENTITY` for consistency.

---

## 3. Infrastructure

### 3.1 `backend/Dockerfile`

**Strengths:**
- `python:3.11-slim` is a good base — minimal attack surface.
- `PYTHONDONTWRITEBYTECODE=1` and `PYTHONUNBUFFERED=1` are best-practice env vars.
- Dependency layer (`COPY requirements.txt` → `pip install`) is before the code layer, so Docker cache is reused on code-only changes.

**Issues:**

1. **No non-root user.**  
   The container runs as `root` by default. Best practice is to create a dedicated user:
   ```dockerfile
   RUN adduser --disabled-password --gecos "" appuser
   USER appuser
   ```

2. **No `HEALTHCHECK` directive.**  
   Docker does not know when the app is ready. Adding a health check allows Docker Compose and orchestration systems to route traffic only after the app is up:
   ```dockerfile
   HEALTHCHECK --interval=30s --timeout=5s CMD curl -f http://localhost:8000/api/health || exit 1
   ```

3. **`COPY . /app` copies everything not excluded by `.dockerignore`.**  
   The `.dockerignore` file only excludes Python build artifacts. It does not exclude `__pycache__`, local `.env` files if they exist in `backend/`, test files, or editor config. A more thorough `.dockerignore` would keep the image lean.

4. **Dependencies are unpinned in `requirements.txt`.**  
   `fastapi`, `uvicorn[standard]`, and `httpx` have no version pins. This means `docker compose up --build` on a different day or machine may install different versions, leading to unexpected behaviour. Pinning versions (e.g., via `pip freeze`) ensures reproducible builds.

---

### 3.2 `docker-compose.yml`

**Strengths:**
- `restart: unless-stopped` ensures the backend survives Docker daemon restarts.
- The `.env` file is mounted read-only (`:ro`) into the container — correct.
- Named volume `sqlite_data` ensures data outlives container recreation.

**Issues:**

1. **The `.env` is passed both via `env_file` and as a mounted volume file.**  
   This is intentional (the `_resolve_api_key()` function in `ai.py` reads from the mounted file as a fallback when the env var is not set), but the dual mechanism is non-obvious and caused a real debugging incident during development. A comment in the compose file explaining why both are present would prevent future confusion.

2. **No resource limits.**  
   There are no `mem_limit` or `cpus` constraints. For a local development machine this is fine, but if deployed to a shared server, an unconstrained AI request loop could exhaust resources.

3. **Port `8001` is hardcoded.**  
   The README notes that port 8000 was already in use on the development machine. This port choice should be a documented decision or made configurable via an env var (`${BACKEND_PORT:-8001}:8000`).

---

## 4. Frontend

### 4.1 `frontend/app/page.js`

**Strengths:**
- `useCallback` and `useMemo` are used correctly to avoid unnecessary re-renders.
- The `submitMessage` function shows optimistic UI (user message immediately added) and then handles errors gracefully.
- Voice `SpeechRecognition` setup in `useEffect` with a proper cleanup function (abort + nullify handlers) is well done.
- Loading states (`isSubmitting`, `loadingLists`, `isRefreshingLists`) are distinct, allowing fine-grained UI feedback.
- The `dueReminderIds` set gives O(1) lookup when rendering the reminder list.

**Issues:**

1. **Chat messages do not auto-scroll to the bottom.**  
   After a new message is added, the user must manually scroll down to see it. This is a significant UX gap for a chat interface. A `useEffect` with a `scrollIntoView()` or `scrollTop` update after `messages` changes would fix this:
   ```js
   const bottomRef = useRef(null);
   useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
   // Add <div ref={bottomRef} /> at the bottom of .chat-messages
   ```

2. **Message keys use array index.**  
   `key={`${message.role}-${index}`}` is not unique if the same role sends consecutive messages. Use a stable unique ID (e.g., `crypto.randomUUID()` assigned at message creation time) instead.

3. **Voice `useEffect` depends on `submitMessage`**, which changes when `refreshLists` changes (it never does after mount). In practice this is stable, but it means the `SpeechRecognition` object is recreated on every render where `submitMessage` changes identity. React Strict Mode (development) will trigger this twice. Using `useRef` for `submitMessage` inside the effect would be more robust.

4. **No `aria-label` on action buttons.**  
   The "Send", "Speak", and "Stop" buttons have no accessible labels or `aria-*` attributes. Screen reader users would get no meaningful description. Adding `aria-label` to each button addresses this at minimal cost.

5. **`voiceSupported` starts as `null`, not `false`.**  
   There is a brief flash between render and the `useEffect` where `voiceSupported` is `null`. The "Speak" button is disabled when `voiceSupported !== true`, so there is no functional bug, but the initial null state adds unnecessary complexity. Initialise to `false` and set to `true` only when the API is confirmed available.

6. **The "Due now" count is always visible, even when zero.**  
   The `due-banner` always renders regardless of whether any reminders are due. A count of zero with "Due now: 0" is confusing. The banner should only render when `dueReminders.length > 0`.

7. **No ability to mark items complete or delete from the UI.**  
   The backend supports `PUT` and `DELETE` for both groceries and reminders, but the frontend has no controls to use them. Users cannot mark a grocery item as bought or dismiss a reminder. This is a usability gap for any real-world use.

---

### 4.2 `frontend/lib/api.js`

**Strengths:**
- The `request()` wrapper centralises fetch logic cleanly.
- Error body parsing falls back gracefully if the response is not JSON.
- `cache: "no-store"` ensures list data is always fresh.

**Issues:**

1. **No request cancellation.**  
   If the user navigates away or submits a new message before the AI responds, the in-flight request is not cancelled. An `AbortController` passed into `fetch` would allow clean cancellation:
   ```js
   const controller = new AbortController();
   fetch(path, { signal: controller.signal, ... });
   ```

2. **No client-side timeout.**  
   The `fetch` call has no timeout. If the backend hangs, the browser will wait indefinitely. A timeout via `AbortController` + `setTimeout` should be added.

---

### 4.3 Next.js API Route files (`route.js`)

**Strengths:**
- The proxy pattern correctly keeps the backend URL out of the browser.
- Error responses are normalised to a consistent `{ detail, error }` shape.

**Issues:**

1. **`BACKEND_API_URL` is duplicated across all three route files.**  
   All three files independently declare `const BACKEND_API_URL = process.env.BACKEND_API_URL || "http://localhost:8001"`. This should be extracted to a shared module (e.g., `frontend/lib/config.js`) and imported. Any future change to the default URL must otherwise be applied in three places.

2. **The proxy routes only expose `GET` for grocery and reminders.**  
   The backend exposes `POST`, `PUT`, and `DELETE` for both grocery and reminder endpoints, but the Next.js proxy routes only forward `GET`. Adding the full method set is needed before the frontend can expose complete/delete controls.

3. **`error` field in the 502 response leaks internal error strings.**  
   The catch blocks return `{ detail: "...", error: String(error) }`. The `error` field may contain sensitive internal details (stack traces, hostnames, port numbers) that a production frontend should not expose to the browser.

---

### 4.4 `frontend/app/globals.css`

**Strengths:**
- CSS custom properties (`:root` variables) are used consistently for the colour palette.
- `clamp()` on the app title font size provides responsive typography without a media query.
- The typing indicator animation is smooth and correct.
- The responsive breakpoint at `780px` handles the most critical layout shift (column-stacking the chat row buttons).

**Issues:**

1. **No `resize: none` on the textarea.**  
   The `.chat-input` is a `<textarea>` that can be resized by the user. Dragging the resize handle will break the composer layout. Adding `resize: none` or `resize: vertical` (with a `max-height`) would prevent layout breakage.

2. **`.button-ghost` naming is misleading.**  
   In standard design terminology, a "ghost" button has a transparent background with a visible border. Here `.button-ghost` has a dark navy solid background. This is a minor naming inconsistency.

3. **No focus ring on tab buttons.**  
   `.tab-button` has no visible `:focus` or `:focus-visible` style. Keyboard users cannot tell which tab is focused. A `outline` or `box-shadow` focus ring on `:focus-visible` should be added.

4. **`font-family` is set on `:root` but not on `body`.**  
   `font-family` on `:root` sets the property on the root element, but the `body` element does not inherit it without explicit inheritance. Best practice is to set `font-family` on `body` directly (or use `inherit`).

---

### 4.5 `frontend/lib/reminderUtils.mjs`

**Strengths:**
- The functions are pure (accept `nowTimestamp` as a parameter) and therefore easily testable.
- `Date.parse` is used safely with a `NaN` guard.
- Correctly returns `false` for completed reminders.

No significant issues. This is the cleanest file in the project.

---

### 4.6 `frontend/package.json`

**Issue — Unpinned dependency versions.**  
All three dependencies use `"latest"`:
```json
"next": "latest",
"react": "latest",
"react-dom": "latest"
```
`npm install` on a different day will pull different versions. A breaking change in any of these packages will surface without warning. The versions installed when the project was first set up should be pinned (check `frontend/node_modules` or `package-lock.json` for the resolved versions, then update `package.json` accordingly).

---

## 5. Security

| Risk | Status | Notes |
|---|---|---|
| API key exposure to browser | Not exposed | Key is backend-only; Next.js proxies all requests |
| SQL injection | Not possible | All queries use parameterised placeholders |
| `.env` in version control | Protected | `.gitignore` correctly excludes `.env` and `.env.*` |
| CORS | Unset | OK for current proxy-only setup; risk if backend is ever exposed directly |
| No auth/authorisation | Intentional | Noted as out of MVP scope in AGENTS.md |
| OpenRouter key in container logs | Low risk | Key is read from env var / mounted file, not logged |
| Internal error details in 502 responses | Minor | `error: String(error)` in route.js catch blocks may leak internal details |
| No HTTPS | Local dev only | Acceptable for localhost; mandatory before any public deployment |

---

## 6. Testing

**Current state:** Manual checklist at `docs/MANUAL_TEST_CHECKLIST.md`. No automated tests.

**Gaps:**

- No unit tests for `db.py` CRUD functions (easy to write with an in-memory SQLite database).
- No unit tests for `ai.py` parsing functions (`_extract_json_payload`, `_fallback_structured_actions`, `to_db_actions`).
- No integration tests for the FastAPI endpoints.
- No frontend component tests.
- Voice input tests are explicitly unchecked in PLAN.md (expected — requires a real browser).

**Recommended first tests to add (high value, low effort):**

1. `test_db.py` — use `SQLITE_PATH=":memory:"` and test all CRUD helpers.
2. `test_ai.py` — test `_extract_json_payload` with various malformed inputs, and test `to_db_actions` with known inputs.
3. `test_main.py` — use FastAPI's `TestClient` to test the happy path and error paths of each endpoint.

---

## 7. Documentation

**Strengths:**
- `PLAN.md` and `AGENTS.md` are thorough and kept in sync with `docs/`.
- README is concise and practical.
- `.env.example` clearly documents required environment variables.

**Issues:**

1. **PLAN.md "Definition of MVP Complete" has unchecked items.**  
   The checklist at the bottom of `PLAN.md` still shows all MVP criteria as `[ ]` (unchecked) even though the preceding sections all show `[x]` completion. This should be updated to reflect actual status.

2. **README still notes the port 8001 workaround without suggesting a proper fix.**  
   The note "host port is 8001 right now because local port 8000 is already in use" is a developer-specific incident report, not documentation. The README should either document 8001 as the canonical port or explain how to change it.

3. **`AGENTS.md` lists `PUT /api/reminders/{id}` and `DELETE /api/reminders/{id}` as "Optional for MVP+"** even though they are already implemented in `main.py`. The docs should reflect reality.

---

## 8. Prioritised Fix List

Ordered by impact vs. effort:

### High impact, low effort
1. **Auto-scroll chat to bottom** — `useRef` + `scrollIntoView` in `page.js`.
2. **Extract `BACKEND_API_URL` constant** — one shared `lib/config.js` instead of three duplicates.
3. **Pin dependency versions** — update `package.json` and `requirements.txt`.
4. **Hide "Due now: 0" banner** — only render when `dueReminders.length > 0`.
5. **`resize: none` on textarea** — one CSS line prevents layout breakage.
6. **Add `:focus-visible` ring to tab buttons** — accessibility fix.
7. **Remove unused `app_meta` table** or comment its intended purpose.

### High impact, medium effort
8. **Add complete/delete controls to grocery and reminder lists** — requires expanding the proxy route.js files and adding UI buttons.
9. **Fix message key uniqueness** — use `crypto.randomUUID()` or a counter.
10. **Add CORS middleware** to FastAPI — one call to `app.add_middleware(...)`.
11. **Add `HEALTHCHECK` to Dockerfile** — one directive.
12. **Add `PRAGMA journal_mode=WAL`** in `db.py` — one `connection.execute` call after connecting.

### Medium impact, medium effort
13. **Share `httpx.AsyncClient`** across requests in `ai.py` — use FastAPI lifespan or a module-level singleton.
14. **Add unit tests for `db.py` and `ai.py`** — use `pytest` with in-memory SQLite.
15. **Add Docker non-root user** — three Dockerfile lines.
16. **Add request cancellation / timeout in `api.js`** — `AbortController` pattern.

### Low impact, low effort
17. **Fix `font-family` declaration** — move from `:root` to `body`.
18. **Fix `.button-ghost` naming** — rename to `.button-dark` or adjust styling.
19. **Update PLAN.md MVP completion checklist** — mark items as done.
20. **Update AGENTS.md** to reflect that PUT/DELETE reminders are already implemented.

---

## 9. What is Working Well

It would be unfair to focus only on gaps. The following aspects of this codebase are genuinely solid for an MVP:

- The three-layer AI pipeline (parse → validate → execute) in `main.py`/`ai.py` is correct and safe. The AI never touches the database directly.
- The local fallback in `ai.py` was the right engineering call — it kept development unblocked and is clearly labelled.
- The Pydantic validation models in `ai.py` mean a misbehaving AI model cannot cause a silent data corruption.
- The Docker + named volume setup for SQLite persistence is correctly implemented and battle-tested during development.
- The CSS design system (custom properties, consistent spacing, colour palette) scales well and looks professional.
- The `reminderUtils.mjs` pure functions are a textbook example of testable utility code.
- The Next.js proxy routes keep the backend URL and any future auth headers out of the browser entirely.
- Error handling is consistent and user-facing error messages are friendly without leaking technical details to the main UI.
