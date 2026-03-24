const DEFAULT_TIMEOUT_MS = 15000;

async function request(path, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(path, {
      headers: {
        "Content-Type": "application/json",
        ...(fetchOptions.headers || {}),
      },
      ...fetchOptions,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Request timed out. Please try again.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let detail = `Request failed: ${response.status}`;
    try {
      const errorBody = await response.json();
      if (typeof errorBody?.detail === "string" && errorBody.detail.trim()) {
        detail = errorBody.detail;
      }
    } catch {
      // Ignore parse errors and keep fallback detail.
    }
    throw new Error(detail);
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

export function fetchGroceryItems() {
  return request("/api/grocery");
}

export function createGroceryItem(payload) {
  return request("/api/grocery", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateGroceryItem(itemId, payload) {
  return request(`/api/grocery/${itemId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function deleteGroceryItem(itemId) {
  return request(`/api/grocery/${itemId}`, {
    method: "DELETE",
  });
}

export function fetchReminders() {
  return request("/api/reminders");
}

export function createReminder(payload) {
  return request("/api/reminders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateReminder(reminderId, payload) {
  return request(`/api/reminders/${reminderId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function deleteReminder(reminderId) {
  return request(`/api/reminders/${reminderId}`, {
    method: "DELETE",
  });
}

export function sendAIMessage(message, sessionId = "") {
  return request("/api/ai/chat", {
    method: "POST",
    body: JSON.stringify({ message, session_id: sessionId || undefined }),
  });
}
