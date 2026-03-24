import os
import sqlite3
from typing import Any


SQLITE_PATH = os.getenv("SQLITE_PATH", "/data/assistant.db")


def get_connection() -> sqlite3.Connection:
    connection = sqlite3.connect(SQLITE_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


def initialize_database() -> None:
    db_dir = os.path.dirname(SQLITE_PATH)
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)

    connection = get_connection()
    try:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS grocery_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                text TEXT NOT NULL,
                due_date TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
                recurrence_rule TEXT NOT NULL DEFAULT 'none' CHECK (recurrence_rule IN ('none', 'yearly')),
                is_todo INTEGER NOT NULL DEFAULT 0 CHECK (is_todo IN (0, 1))
            )
            """
        )
        _ensure_column(
            connection,
            "reminders",
            "recurrence_rule",
            "TEXT NOT NULL DEFAULT 'none' CHECK (recurrence_rule IN ('none', 'yearly'))",
        )
        _ensure_column(
            connection,
            "reminders",
            "is_todo",
            "INTEGER NOT NULL DEFAULT 0 CHECK (is_todo IN (0, 1))",
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_reminders_due_date ON reminders(due_date)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_reminders_completed ON reminders(completed)"
        )
        connection.commit()
    finally:
        connection.close()


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return dict(row)


def _ensure_column(
    connection: sqlite3.Connection, table_name: str, column_name: str, column_definition: str
) -> None:
    table_info = connection.execute(f"PRAGMA table_info({table_name})").fetchall()
    existing_columns = {row["name"] for row in table_info}
    if column_name not in existing_columns:
        connection.execute(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_definition}")


def list_grocery_items() -> list[dict[str, Any]]:
    connection = get_connection()
    try:
        rows = connection.execute(
            "SELECT id, name, created_at, completed FROM grocery_items ORDER BY id DESC"
        ).fetchall()
        items: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            item["completed"] = bool(item["completed"])
            items.append(item)
        return items
    finally:
        connection.close()


def create_grocery_item(name: str, completed: bool = False) -> dict[str, Any]:
    connection = get_connection()
    try:
        cursor = connection.execute(
            "INSERT INTO grocery_items(name, completed) VALUES (?, ?)",
            (name, int(completed)),
        )
        row = connection.execute(
            "SELECT id, name, created_at, completed FROM grocery_items WHERE id = ?",
            (cursor.lastrowid,),
        ).fetchone()
        connection.commit()
        item = _row_to_dict(row) or {}
        if "completed" in item:
            item["completed"] = bool(item["completed"])
        return item
    finally:
        connection.close()


def update_grocery_item(item_id: int, *, name: str, completed: bool) -> dict[str, Any] | None:
    connection = get_connection()
    try:
        result = connection.execute(
            "UPDATE grocery_items SET name = ?, completed = ? WHERE id = ?",
            (name, int(completed), item_id),
        )
        if result.rowcount == 0:
            return None
        row = connection.execute(
            "SELECT id, name, created_at, completed FROM grocery_items WHERE id = ?",
            (item_id,),
        ).fetchone()
        connection.commit()
        item = _row_to_dict(row)
        if item and "completed" in item:
            item["completed"] = bool(item["completed"])
        return item
    finally:
        connection.close()


def delete_grocery_item(item_id: int) -> bool:
    connection = get_connection()
    try:
        result = connection.execute("DELETE FROM grocery_items WHERE id = ?", (item_id,))
        connection.commit()
        return result.rowcount > 0
    finally:
        connection.close()


def list_reminders() -> list[dict[str, Any]]:
    connection = get_connection()
    try:
        rows = connection.execute(
            """
            SELECT id, text, due_date, created_at, completed, recurrence_rule, is_todo
            FROM reminders
            ORDER BY due_date ASC, id DESC
            """
        ).fetchall()
        reminders: list[dict[str, Any]] = []
        for row in rows:
            reminder = dict(row)
            reminder["completed"] = bool(reminder["completed"])
            reminder["is_todo"] = bool(reminder["is_todo"])
            reminders.append(reminder)
        return reminders
    finally:
        connection.close()


def get_reminder(reminder_id: int) -> dict[str, Any] | None:
    connection = get_connection()
    try:
        row = connection.execute(
            """
            SELECT id, text, due_date, created_at, completed, recurrence_rule, is_todo
            FROM reminders
            WHERE id = ?
            """,
            (reminder_id,),
        ).fetchone()
        reminder = _row_to_dict(row)
        if reminder is None:
            return None
        reminder["completed"] = bool(reminder["completed"])
        reminder["is_todo"] = bool(reminder["is_todo"])
        return reminder
    finally:
        connection.close()


def create_reminder(
    text: str,
    due_date: str,
    completed: bool = False,
    recurrence_rule: str = "none",
    is_todo: bool = False,
) -> dict[str, Any]:
    connection = get_connection()
    try:
        cursor = connection.execute(
            """
            INSERT INTO reminders(text, due_date, completed, recurrence_rule, is_todo)
            VALUES (?, ?, ?, ?, ?)
            """,
            (text, due_date, int(completed), recurrence_rule, int(is_todo)),
        )
        row = connection.execute(
            """
            SELECT id, text, due_date, created_at, completed, recurrence_rule, is_todo
            FROM reminders
            WHERE id = ?
            """,
            (cursor.lastrowid,),
        ).fetchone()
        connection.commit()
        reminder = _row_to_dict(row) or {}
        if "completed" in reminder:
            reminder["completed"] = bool(reminder["completed"])
        if "is_todo" in reminder:
            reminder["is_todo"] = bool(reminder["is_todo"])
        return reminder
    finally:
        connection.close()


def update_reminder(
    reminder_id: int,
    *,
    text: str,
    due_date: str,
    completed: bool,
    recurrence_rule: str = "none",
    is_todo: bool = False,
) -> dict[str, Any] | None:
    connection = get_connection()
    try:
        result = connection.execute(
            """
            UPDATE reminders
            SET text = ?, due_date = ?, completed = ?, recurrence_rule = ?, is_todo = ?
            WHERE id = ?
            """,
            (text, due_date, int(completed), recurrence_rule, int(is_todo), reminder_id),
        )
        if result.rowcount == 0:
            return None
        row = connection.execute(
            """
            SELECT id, text, due_date, created_at, completed, recurrence_rule, is_todo
            FROM reminders
            WHERE id = ?
            """,
            (reminder_id,),
        ).fetchone()
        connection.commit()
        reminder = _row_to_dict(row)
        if reminder and "completed" in reminder:
            reminder["completed"] = bool(reminder["completed"])
        if reminder and "is_todo" in reminder:
            reminder["is_todo"] = bool(reminder["is_todo"])
        return reminder
    finally:
        connection.close()


def delete_reminder(reminder_id: int) -> bool:
    connection = get_connection()
    try:
        result = connection.execute("DELETE FROM reminders WHERE id = ?", (reminder_id,))
        connection.commit()
        return result.rowcount > 0
    finally:
        connection.close()
