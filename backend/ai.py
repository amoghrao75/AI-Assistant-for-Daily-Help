import asyncio
import json
import os
import re
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from pydantic import BaseModel, Field


OPENROUTER_BASE_URL = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
OPENROUTER_MODEL = os.getenv("OPENROUTER_MODEL", "openai/gpt-4o-mini")
OPENROUTER_TIMEOUT_SECONDS = float(os.getenv("OPENROUTER_TIMEOUT_SECONDS", "30"))
OPENROUTER_MAX_RETRIES = int(os.getenv("OPENROUTER_MAX_RETRIES", "1"))
OPENROUTER_RETRY_BACKOFF_SECONDS = float(
    os.getenv("OPENROUTER_RETRY_BACKOFF_SECONDS", "0.5")
)
OPENROUTER_ENV_FILE_PATH = os.getenv("OPENROUTER_ENV_FILE_PATH", "")
ENABLE_LOCAL_AI_FALLBACK = os.getenv("ENABLE_LOCAL_AI_FALLBACK", "true").lower() == "true"
RETRIABLE_STATUS_CODES = {429, 500, 502, 503, 504}

_http_client: httpx.AsyncClient | None = None

SYSTEM_PROMPT = """
You are an assistant that converts user requests into structured JSON actions.

Return ONLY valid JSON matching this exact shape:
{
  "response": "text",
  "actions": {
    "add_grocery": ["milk"],
    "remove_grocery": ["milk"],
    "create_reminder": [
      {
        "text": "John's birthday",
        "due_in_days": 5,
        "recurrence": "none",
        "is_todo": false
      }
    ],
    "complete_reminder": ["water the plants"],
    "delete_reminder": ["old reminder text"]
  }
}

Rules:
- response: short user-facing response text.
- add_grocery: array of grocery item names; empty array if none.
- remove_grocery: array of grocery item names to remove; empty array if none.
- create_reminder: array of objects with:
  - text: reminder/task text
  - due_in_days: non-negative integer
  - recurrence: "none" or "yearly"
  - is_todo: true when it is an actionable task for today
- complete_reminder: array of reminder/task texts user says are done; empty array if none.
- delete_reminder: array of reminder/task texts user wants removed; empty array if none.
- Support broad reminder/task intents (chores, errands, habits, follow-ups).
- If user asks for a reminder without clear timing, use due_in_days = 0.
- If user says "every year", "yearly", or "annually", set recurrence = "yearly".
- If user says they already did a task or asks to remove from to-do list, use complete_reminder.
- If user says remove/delete from grocery list, use remove_grocery.
- Do not include extra keys.
""".strip()


class ReminderAction(BaseModel):
    text: str = Field(min_length=1)
    due_in_days: int = Field(ge=0)
    recurrence: str = Field(default="none")
    is_todo: bool = False


class ParsedActions(BaseModel):
    add_grocery: list[str] = Field(default_factory=list)
    remove_grocery: list[str] = Field(default_factory=list)
    create_reminder: list[ReminderAction] = Field(default_factory=list)
    complete_reminder: list[str] = Field(default_factory=list)
    delete_reminder: list[str] = Field(default_factory=list)


class ParsedAIResponse(BaseModel):
    response: str = Field(min_length=1)
    actions: ParsedActions


async def startup_ai_client() -> None:
    global _http_client
    if _http_client is None:
        _http_client = httpx.AsyncClient(timeout=OPENROUTER_TIMEOUT_SECONDS)


async def shutdown_ai_client() -> None:
    global _http_client
    if _http_client is not None:
        await _http_client.aclose()
        _http_client = None


async def _get_http_client() -> httpx.AsyncClient:
    if _http_client is None:
        await startup_ai_client()
    assert _http_client is not None
    return _http_client


def _extract_json_payload(content: str) -> Any:
    try:
        return json.loads(content)
    except json.JSONDecodeError:
        start = content.find("{")
        end = content.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(content[start : end + 1])
        raise


def _sanitize_response(parsed: ParsedAIResponse) -> ParsedAIResponse:
    groceries = [item.strip() for item in parsed.actions.add_grocery if item.strip()]
    removed_groceries = [item.strip() for item in parsed.actions.remove_grocery if item.strip()]
    reminders = []
    completed_reminders = [
        item.strip() for item in parsed.actions.complete_reminder if item.strip()
    ]
    deleted_reminders = [item.strip() for item in parsed.actions.delete_reminder if item.strip()]
    for reminder in parsed.actions.create_reminder:
        text = reminder.text.strip()
        if not text:
            continue
        recurrence = reminder.recurrence.strip().lower()
        if recurrence not in {"none", "yearly"}:
            recurrence = "none"
        reminders.append(
            ReminderAction(
                text=text,
                due_in_days=int(reminder.due_in_days),
                recurrence=recurrence,
                is_todo=bool(reminder.is_todo),
            )
        )

    response_text = parsed.response.strip()
    if not response_text:
        response_text = "Done."

    return ParsedAIResponse(
        response=response_text,
        actions=ParsedActions(
            add_grocery=groceries,
            remove_grocery=removed_groceries,
            create_reminder=reminders,
            complete_reminder=completed_reminders,
            delete_reminder=deleted_reminders,
        ),
    )


def _read_api_key_from_env_file(path: str) -> str:
    if not path:
        return ""

    try:
        with open(path, encoding="utf-8") as file:
            for raw_line in file:
                line = raw_line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("OPENROUTER_API_KEY="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    except FileNotFoundError:
        return ""

    return ""


def _resolve_api_key() -> str:
    key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if key:
        return key
    return _read_api_key_from_env_file(OPENROUTER_ENV_FILE_PATH)


def _extract_due_in_days(message: str) -> int:
    match = re.search(r"\bin\s+(\d+)\s+days?\b", message, flags=re.IGNORECASE)
    if not match:
        return 0
    return int(match.group(1))


def _extract_reminder_text(message: str) -> str:
    cleaned = message.strip()
    patterns = [
        r"^\s*remind me(?:\s+in\s+\d+\s+days?)?\s+to\s+(.+)$",
        r"^\s*remind me(?:\s+in\s+\d+\s+days?)?\s+(.+)$",
    ]
    for pattern in patterns:
        match = re.match(pattern, cleaned, flags=re.IGNORECASE)
        if match:
            value = match.group(1).strip(" .")
            if value:
                return value
    return cleaned.strip(" .")


def _extract_grocery_items(message: str) -> list[str]:
    lowered = message.lower().strip()

    match = re.match(r"^\s*(.+?)\s+(?:is|are)\s+(?:gone|finished|out)\s*$", lowered)
    if match:
        item = match.group(1).strip(" .")
        return [item] if item else []

    match = re.match(r"^\s*buy\s+(.+)$", lowered)
    if match:
        items = [entry.strip(" .") for entry in match.group(1).split(",")]
        return [item for item in items if item]

    return []


def _extract_remove_grocery_items(message: str) -> list[str]:
    cleaned = message.strip().lower()
    if "to-do" in cleaned or "todo" in cleaned or "reminder" in cleaned:
        return []
    patterns = [
        r"^\s*(?:remove|delete|take off|take out)\s+(.+?)\s+from\s+(?:my\s+)?grocery(?:\s+list)?\s*$",
        r"^\s*(?:remove|delete|take off|take out)\s+(.+?)\s*$",
    ]
    for pattern in patterns:
        match = re.match(pattern, cleaned, flags=re.IGNORECASE)
        if match:
            candidate = match.group(1).strip(" .")
            if candidate:
                return [candidate]
    return []


def _extract_complete_reminder_items(message: str) -> list[str]:
    cleaned = message.strip()
    patterns = [
        r"^\s*(?:i already did|i did|i finished|i completed|done with)\s+(.+?)\s*$",
        r"^\s*(?:mark|set)\s+(.+?)\s+(?:as\s+)?(?:done|completed)\s*$",
        r"^\s*(?:remove|delete)\s+(.+?)\s+from\s+(?:my\s+)?to-?do(?:\s+list)?\s*$",
    ]
    for pattern in patterns:
        match = re.match(pattern, cleaned, flags=re.IGNORECASE)
        if match:
            candidate = match.group(1).strip(" .")
            if candidate:
                return [candidate]
    return []


def _extract_delete_reminder_items(message: str) -> list[str]:
    cleaned = message.strip()
    patterns = [
        r"^\s*(?:delete|remove)\s+reminder\s+(?:for\s+)?(.+?)\s*$",
        r"^\s*(?:delete|remove)\s+(.+?)\s+reminder\s*$",
    ]
    for pattern in patterns:
        match = re.match(pattern, cleaned, flags=re.IGNORECASE)
        if match:
            candidate = match.group(1).strip(" .")
            if candidate:
                return [candidate]
    return []


def _fallback_structured_actions(user_message: str) -> ParsedAIResponse:
    message = user_message.strip()
    lower = message.lower()

    complete_items = _extract_complete_reminder_items(message)
    if complete_items:
        response_text = f"Marked {', '.join(complete_items)} as completed."
        return ParsedAIResponse(
            response=response_text,
            actions=ParsedActions(
                add_grocery=[],
                remove_grocery=[],
                create_reminder=[],
                complete_reminder=complete_items,
                delete_reminder=[],
            ),
        )

    remove_grocery_items = _extract_remove_grocery_items(message)
    if remove_grocery_items:
        response_text = f"Removed {', '.join(remove_grocery_items)} from your grocery list."
        return ParsedAIResponse(
            response=response_text,
            actions=ParsedActions(
                add_grocery=[],
                remove_grocery=remove_grocery_items,
                create_reminder=[],
                complete_reminder=[],
                delete_reminder=[],
            ),
        )

    delete_reminder_items = _extract_delete_reminder_items(message)
    if delete_reminder_items:
        response_text = f"Removed reminder {', '.join(delete_reminder_items)}."
        return ParsedAIResponse(
            response=response_text,
            actions=ParsedActions(
                add_grocery=[],
                remove_grocery=[],
                create_reminder=[],
                complete_reminder=[],
                delete_reminder=delete_reminder_items,
            ),
        )

    if "remind me" in lower:
        reminder_text = _extract_reminder_text(message)
        due_in_days = _extract_due_in_days(message)
        recurrence = "yearly" if any(token in lower for token in ["every year", "yearly", "annually"]) else "none"
        is_todo = recurrence == "none" and due_in_days == 0
        response_text = f"Okay, I will remind you to {reminder_text}."
        if due_in_days > 0:
            response_text = (
                f"Okay, I will remind you to {reminder_text} in {due_in_days} days."
            )
        if recurrence == "yearly":
            response_text = f"Okay, I will remind you every year about {reminder_text}."
        return ParsedAIResponse(
            response=response_text,
            actions=ParsedActions(
                add_grocery=[],
                remove_grocery=[],
                create_reminder=[
                    ReminderAction(
                        text=reminder_text,
                        due_in_days=due_in_days,
                        recurrence=recurrence,
                        is_todo=is_todo,
                    )
                ],
                complete_reminder=[],
                delete_reminder=[],
            ),
        )

    grocery_items = _extract_grocery_items(message)
    if grocery_items:
        response_text = f"Added {', '.join(grocery_items)} to your grocery list."
        return ParsedAIResponse(
            response=response_text,
            actions=ParsedActions(
                add_grocery=grocery_items,
                remove_grocery=[],
                create_reminder=[],
                complete_reminder=[],
                delete_reminder=[],
            ),
        )

    return ParsedAIResponse(
        response=(
            "I understood your request. AI provider is not configured yet, so I saved no "
            "actions."
        ),
        actions=ParsedActions(add_grocery=[], create_reminder=[]),
    )


async def request_structured_actions(user_message: str) -> ParsedAIResponse:
    api_key = _resolve_api_key()
    if not api_key:
        if ENABLE_LOCAL_AI_FALLBACK:
            return _fallback_structured_actions(user_message)
        raise RuntimeError("OPENROUTER_API_KEY is missing. Set it in .env as OPENROUTER_API_KEY=...")

    payload = {
        "model": OPENROUTER_MODEL,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    client = await _get_http_client()
    retries = max(OPENROUTER_MAX_RETRIES, 0)
    data: dict[str, Any] = {}
    for attempt in range(retries + 1):
        try:
            response = await client.post(
                f"{OPENROUTER_BASE_URL}/chat/completions",
                headers=headers,
                json=payload,
            )
            if response.status_code in RETRIABLE_STATUS_CODES and attempt < retries:
                await asyncio.sleep(OPENROUTER_RETRY_BACKOFF_SECONDS * (2**attempt))
                continue
            response.raise_for_status()
            data = response.json()
            break
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout):
            if attempt < retries:
                await asyncio.sleep(OPENROUTER_RETRY_BACKOFF_SECONDS * (2**attempt))
                continue
            raise

    content = data["choices"][0]["message"]["content"]
    if isinstance(content, str):
        parsed_json = _extract_json_payload(content)
    else:
        parsed_json = content

    parsed = ParsedAIResponse.model_validate(parsed_json)
    return _sanitize_response(parsed)


def to_db_actions(parsed: ParsedAIResponse, now_utc: datetime | None = None) -> dict[str, Any]:
    base_time = now_utc or datetime.now(UTC)
    reminder_actions: list[dict[str, Any]] = []
    for reminder in parsed.actions.create_reminder:
        due_date = base_time + timedelta(days=reminder.due_in_days)
        reminder_actions.append(
            {
                "text": reminder.text,
                "due_date": due_date.replace(microsecond=0).isoformat(),
                "recurrence_rule": reminder.recurrence,
                "is_todo": reminder.is_todo,
            }
        )

    return {
        "add_grocery": parsed.actions.add_grocery,
        "remove_grocery": parsed.actions.remove_grocery,
        "create_reminder": reminder_actions,
        "complete_reminder": parsed.actions.complete_reminder,
        "delete_reminder": parsed.actions.delete_reminder,
    }
