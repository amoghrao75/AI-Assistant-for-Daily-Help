# Manual Test Checklist (MVP)

Use this checklist before calling the MVP stable.

## Setup

- [ ] `docker compose up --build -d` starts backend successfully.
- [ ] `curl http://localhost:8001/api/health` returns `{"status":"ok"}`.
- [ ] `cd frontend && npm run build` succeeds.
- [ ] `cd frontend && npm run dev -- --port 3000` starts frontend.

## Core Chat + AI Loop

- [ ] Send: `Milk is gone` from chat UI.
- [ ] Confirm assistant response appears in chat.
- [ ] Confirm grocery list updates without refresh.
- [ ] Reload page and confirm grocery item still exists.

- [ ] Send: `Remind me in 2 days to take out the trash`.
- [ ] Confirm assistant response appears in chat.
- [ ] Confirm reminders list updates without refresh.
- [ ] Reload page and confirm reminder still exists.

## Due Reminder Behavior

- [ ] Create one reminder due in the past.
- [ ] Create one reminder due in the future.
- [ ] Reload page.
- [ ] Confirm only past reminder appears in `Due Now`.
- [ ] Confirm future reminder does not show in `Due Now`.

## Voice Input (Supported Browser)

- [ ] Click `Speak` and allow microphone permission.
- [ ] Speak: `Remind me to water the plants`.
- [ ] Confirm transcript auto-sends.
- [ ] Confirm assistant response appears.
- [ ] Confirm reminder is added.
- [ ] Confirm `Stop` state and listening indicator behave correctly.

## Error Handling

- [ ] Stop backend container and send a chat message.
- [ ] Confirm UI shows a clear error and no crash.
- [ ] Restart backend and retry.
- [ ] Confirm app recovers and works again.
