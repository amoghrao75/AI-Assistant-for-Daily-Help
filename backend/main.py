from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
import re

import httpx
from fastapi import FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ai import request_structured_actions, shutdown_ai_client, startup_ai_client, to_db_actions
from db import (
    create_grocery_item,
    create_reminder,
    delete_grocery_item,
    delete_reminder,
    get_reminder,
    initialize_database,
    list_grocery_items,
    list_reminders,
    update_grocery_item,
    update_reminder,
)

PENDING_DUPLICATE_TTL_MINUTES = 10
_pending_duplicate_confirms: dict[str, dict] = {}


class GroceryCreateRequest(BaseModel):
    name: str = Field(min_length=1)
    completed: bool = False


class GroceryUpdateRequest(BaseModel):
    name: str = Field(min_length=1)
    completed: bool


class ReminderCreateRequest(BaseModel):
    text: str = Field(min_length=1)
    due_date: str = Field(min_length=1)
    completed: bool = False
    recurrence_rule: str = Field(default="none")
    is_todo: bool = False


class ReminderUpdateRequest(BaseModel):
    text: str = Field(min_length=1)
    due_date: str = Field(min_length=1)
    completed: bool
    recurrence_rule: str | None = None
    is_todo: bool | None = None


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1)
    session_id: str | None = None


def _normalize_name(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip().lower())


def _is_confirmation_message(message: str) -> bool:
    return bool(re.match(r"^(yes|yep|yeah|sure|confirm|do it|add it|add them)\b", message.strip().lower()))


def _is_recurrence_yearly(message: str) -> bool:
    lowered = message.lower()
    return "every year" in lowered or "yearly" in lowered or "annually" in lowered


def _is_probable_todo(message: str, due_date: str, recurrence_rule: str) -> bool:
    if recurrence_rule == "yearly":
        return False
    lowered = message.lower()
    if "today" in lowered or "to-do" in lowered or "todo" in lowered:
        return True
    try:
        due_dt = datetime.fromisoformat(due_date.replace("Z", "+00:00"))
    except ValueError:
        return False
    return due_dt.date() == datetime.now(UTC).date()


def _cleanup_pending_duplicate_confirms() -> None:
    now = datetime.now(UTC)
    expired = [
        session_key
        for session_key, payload in _pending_duplicate_confirms.items()
        if payload["expires_at"] <= now
    ]
    for session_key in expired:
        _pending_duplicate_confirms.pop(session_key, None)


def _set_pending_duplicate_confirm(session_id: str, duplicate_items: list[str]) -> None:
    _pending_duplicate_confirms[session_id] = {
        "duplicate_items": duplicate_items,
        "expires_at": datetime.now(UTC) + timedelta(minutes=PENDING_DUPLICATE_TTL_MINUTES),
    }


def _pop_pending_duplicate_confirm(session_id: str) -> list[str]:
    pending = _pending_duplicate_confirms.pop(session_id, None)
    if not pending:
        return []
    return pending.get("duplicate_items", [])


def _split_duplicate_grocery_names(candidates: list[str]) -> tuple[list[str], list[str]]:
    existing_names = {_normalize_name(item["name"]) for item in list_grocery_items()}
    unique: list[str] = []
    duplicates: list[str] = []
    seen_in_request: set[str] = set()

    for raw_name in candidates:
        cleaned = str(raw_name).strip()
        if not cleaned:
            continue
        normalized = _normalize_name(cleaned)
        if normalized in existing_names or normalized in seen_in_request:
            duplicates.append(cleaned)
            continue
        unique.append(cleaned)
        seen_in_request.add(normalized)

    return unique, duplicates


def _find_grocery_match(item_name: str) -> dict | None:
    target = _normalize_name(item_name)
    if not target:
        return None
    grocery_items = list_grocery_items()

    exact_match = next((item for item in grocery_items if _normalize_name(item["name"]) == target), None)
    if exact_match is not None:
        return exact_match

    contains_match = next(
        (item for item in grocery_items if target in _normalize_name(item["name"])),
        None,
    )
    return contains_match


def _find_reminder_match(reminder_text: str) -> dict | None:
    target = _normalize_name(reminder_text)
    if not target:
        return None
    reminders = [item for item in list_reminders() if not item.get("completed")]

    exact_match = next((item for item in reminders if _normalize_name(item["text"]) == target), None)
    if exact_match is not None:
        return exact_match

    contains_match = next(
        (item for item in reminders if target in _normalize_name(item["text"])),
        None,
    )
    return contains_match


def _augment_actions_with_direct_intent(message: str, db_actions: dict) -> dict:
    updated_actions = {
        "add_grocery": list(db_actions.get("add_grocery", [])),
        "remove_grocery": list(db_actions.get("remove_grocery", [])),
        "create_reminder": list(db_actions.get("create_reminder", [])),
        "complete_reminder": list(db_actions.get("complete_reminder", [])),
        "delete_reminder": list(db_actions.get("delete_reminder", [])),
    }

    lowered = message.lower().strip()

    if not updated_actions["remove_grocery"]:
        if "to-do" not in lowered and "todo" not in lowered and "reminder" not in lowered:
            grocery_match = re.match(
                r"^\s*(?:remove|delete|take off|take out)\s+(.+?)\s*(?:from\s+(?:my\s+)?grocery(?:\s+list)?)?$",
                lowered,
                flags=re.IGNORECASE,
            )
            if grocery_match:
                candidate = grocery_match.group(1).strip(" .")
                if candidate:
                    updated_actions["remove_grocery"].append(candidate)

    if not updated_actions["complete_reminder"]:
        complete_match = re.match(
            r"^\s*(?:i already did|i did|i finished|i completed|done with)\s+(.+?)\s*$",
            lowered,
            flags=re.IGNORECASE,
        )
        if complete_match:
            candidate = complete_match.group(1).strip(" .")
            if candidate:
                updated_actions["complete_reminder"].append(candidate)

    return updated_actions


def _apply_db_actions(db_actions: dict) -> dict:
    created_grocery: list[dict] = []
    removed_grocery: list[dict] = []
    created_reminders: list[dict] = []
    completed_reminders: list[dict] = []
    deleted_reminders: list[dict] = []

    for raw_name in db_actions.get("add_grocery", []):
        name = str(raw_name).strip()
        if not name:
            continue
        created_grocery.append(create_grocery_item(name=name, completed=False))

    for raw_name in db_actions.get("remove_grocery", []):
        name = str(raw_name).strip()
        if not name:
            continue
        matched_item = _find_grocery_match(name)
        if matched_item is None:
            continue
        if delete_grocery_item(int(matched_item["id"])):
            removed_grocery.append(matched_item)

    for reminder in db_actions.get("create_reminder", []):
        text = str(reminder.get("text", "")).strip()
        due_date = str(reminder.get("due_date", "")).strip()
        recurrence_rule = str(reminder.get("recurrence_rule", "none")).strip().lower() or "none"
        is_todo = bool(reminder.get("is_todo", False))
        if not text or not due_date:
            continue
        created_reminders.append(
            create_reminder(
                text=text,
                due_date=due_date,
                completed=False,
                recurrence_rule=recurrence_rule,
                is_todo=is_todo,
            )
        )

    for raw_text in db_actions.get("complete_reminder", []):
        text = str(raw_text).strip()
        if not text:
            continue
        matched_reminder = _find_reminder_match(text)
        if matched_reminder is None:
            continue
        updated = update_reminder(
            int(matched_reminder["id"]),
            text=str(matched_reminder["text"]),
            due_date=str(matched_reminder["due_date"]),
            completed=True,
            recurrence_rule=str(matched_reminder.get("recurrence_rule", "none")),
            is_todo=bool(matched_reminder.get("is_todo", False)),
        )
        if updated is not None:
            completed_reminders.append(updated)

    for raw_text in db_actions.get("delete_reminder", []):
        text = str(raw_text).strip()
        if not text:
            continue
        matched_reminder = _find_reminder_match(text)
        if matched_reminder is None:
            continue
        if delete_reminder(int(matched_reminder["id"])):
            deleted_reminders.append(matched_reminder)

    return {
        "created_grocery": created_grocery,
        "removed_grocery": removed_grocery,
        "created_reminders": created_reminders,
        "completed_reminders": completed_reminders,
        "deleted_reminders": deleted_reminders,
    }


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    await startup_ai_client()
    try:
        yield
    finally:
        await shutdown_ai_client()


app = FastAPI(lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/grocery")
def get_grocery_items() -> list[dict]:
    return list_grocery_items()


@app.post("/api/grocery", status_code=status.HTTP_201_CREATED)
def post_grocery_item(payload: GroceryCreateRequest) -> dict:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="name cannot be blank")
    return create_grocery_item(name=name, completed=payload.completed)


@app.put("/api/grocery/{item_id}")
def put_grocery_item(item_id: int, payload: GroceryUpdateRequest) -> dict:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="name cannot be blank")

    item = update_grocery_item(item_id, name=name, completed=payload.completed)
    if item is None:
        raise HTTPException(status_code=404, detail="grocery item not found")
    return item


@app.delete("/api/grocery/{item_id}")
def remove_grocery_item(item_id: int) -> dict[str, bool]:
    deleted = delete_grocery_item(item_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="grocery item not found")
    return {"deleted": True}


@app.get("/api/reminders")
def get_reminders() -> list[dict]:
    return list_reminders()


@app.post("/api/reminders", status_code=status.HTTP_201_CREATED)
def post_reminder(payload: ReminderCreateRequest) -> dict:
    text = payload.text.strip()
    due_date = payload.due_date.strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="text cannot be blank")
    if not due_date:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="due_date cannot be blank")
    recurrence_rule = payload.recurrence_rule.strip().lower()
    if recurrence_rule not in {"none", "yearly"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="recurrence_rule must be one of: none, yearly",
        )
    return create_reminder(
        text=text,
        due_date=due_date,
        completed=payload.completed,
        recurrence_rule=recurrence_rule,
        is_todo=payload.is_todo,
    )


@app.put("/api/reminders/{reminder_id}")
def put_reminder(reminder_id: int, payload: ReminderUpdateRequest) -> dict:
    text = payload.text.strip()
    due_date = payload.due_date.strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="text cannot be blank")
    if not due_date:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="due_date cannot be blank")

    existing_reminder = get_reminder(reminder_id)
    if existing_reminder is None:
        raise HTTPException(status_code=404, detail="reminder not found")

    recurrence_rule = payload.recurrence_rule
    if recurrence_rule is None:
        recurrence_rule = str(existing_reminder.get("recurrence_rule", "none"))
    recurrence_rule = recurrence_rule.strip().lower()
    if recurrence_rule not in {"none", "yearly"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="recurrence_rule must be one of: none, yearly",
        )
    is_todo = payload.is_todo
    if is_todo is None:
        is_todo = bool(existing_reminder.get("is_todo", False))

    reminder = update_reminder(
        reminder_id,
        text=text,
        due_date=due_date,
        completed=payload.completed,
        recurrence_rule=recurrence_rule,
        is_todo=is_todo,
    )
    return reminder


@app.delete("/api/reminders/{reminder_id}")
def remove_reminder(reminder_id: int) -> dict[str, bool]:
    deleted = delete_reminder(reminder_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="reminder not found")
    return {"deleted": True}


@app.post("/api/ai/chat")
async def ai_chat(payload: AIChatRequest) -> dict:
    message = payload.message.strip()
    if not message:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="message cannot be blank"
        )

    session_id = (payload.session_id or "default").strip() or "default"
    _cleanup_pending_duplicate_confirms()

    pending_items = _pop_pending_duplicate_confirm(session_id) if _is_confirmation_message(message) else []
    if pending_items:
        applied = _apply_db_actions({"add_grocery": pending_items, "create_reminder": []})
        response_text = (
            f"Added duplicate item{'s' if len(pending_items) > 1 else ''}: {', '.join(pending_items)}."
        )
        return {
            "response": response_text,
            "actions": {"add_grocery": pending_items, "create_reminder": []},
            "db_actions": {"add_grocery": pending_items, "create_reminder": []},
            "applied": applied,
            "confirmation_required": False,
            "state": {
                "grocery_items": list_grocery_items(),
                "reminders": list_reminders(),
            },
        }

    try:
        parsed = await request_structured_actions(message)
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except httpx.HTTPStatusError as error:
        detail = "AI provider request failed"
        if error.response.text:
            detail = f"{detail}: {error.response.text}"
        raise HTTPException(status_code=502, detail=detail) from error
    except (KeyError, IndexError, TypeError, ValueError) as error:
        raise HTTPException(status_code=502, detail=f"Invalid AI payload: {error}") from error

    db_actions = to_db_actions(parsed)
    db_actions = _augment_actions_with_direct_intent(message, db_actions)

    create_reminder_actions = []
    is_yearly = _is_recurrence_yearly(message)
    for reminder_action in db_actions.get("create_reminder", []):
        reminder_payload = dict(reminder_action)
        recurrence_rule = str(reminder_payload.get("recurrence_rule", "none")).strip().lower()
        if is_yearly:
            recurrence_rule = "yearly"
        if recurrence_rule not in {"none", "yearly"}:
            recurrence_rule = "none"
        reminder_payload["recurrence_rule"] = recurrence_rule
        reminder_payload["is_todo"] = _is_probable_todo(
            message, str(reminder_payload.get("due_date", "")), recurrence_rule
        )
        create_reminder_actions.append(reminder_payload)
    db_actions["create_reminder"] = create_reminder_actions

    add_grocery_candidates = list(db_actions.get("add_grocery", []))
    unique_items, duplicate_items = _split_duplicate_grocery_names(add_grocery_candidates)
    db_actions["add_grocery"] = unique_items

    applied = _apply_db_actions(db_actions)

    confirmation_required = False
    response_text = parsed.response
    if duplicate_items:
        _set_pending_duplicate_confirm(session_id, duplicate_items)
        confirmation_required = True
        duplicate_label = ", ".join(duplicate_items)
        duplicate_verb = "are" if len(duplicate_items) > 1 else "is"
        confirmation_text = (
            f"{duplicate_label} {duplicate_verb} already on your grocery list. "
            "Reply with 'yes' if you still want to add duplicate entries."
        )
        if unique_items:
            response_text = f"{parsed.response} {confirmation_text}".strip()
        else:
            response_text = confirmation_text

    return {
        "response": response_text,
        "actions": {
            "add_grocery": add_grocery_candidates,
            "remove_grocery": list(db_actions.get("remove_grocery", [])),
            "create_reminder": [
                {
                    "text": reminder.text,
                    "due_in_days": reminder.due_in_days,
                    "recurrence": reminder.recurrence,
                    "is_todo": reminder.is_todo,
                }
                for reminder in parsed.actions.create_reminder
            ],
            "complete_reminder": list(db_actions.get("complete_reminder", [])),
            "delete_reminder": list(db_actions.get("delete_reminder", [])),
        },
        "db_actions": db_actions,
        "applied": applied,
        "confirmation_required": confirmation_required,
        "pending_duplicates": duplicate_items,
        "state": {
            "grocery_items": list_grocery_items(),
            "reminders": list_reminders(),
        },
    }
