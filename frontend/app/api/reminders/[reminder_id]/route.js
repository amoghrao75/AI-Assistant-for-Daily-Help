import { BACKEND_API_URL } from "../../backendConfig";

async function proxyReminderItemRequest(method, reminderId, payload = null) {
  const response = await fetch(`${BACKEND_API_URL}/api/reminders/${reminderId}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: payload,
    cache: "no-store",
  });
  const body = await response.text();
  return new Response(body, {
    status: response.status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function PUT(request, { params }) {
  try {
    const { reminder_id: reminderId } = await params;
    const payload = await request.text();
    return await proxyReminderItemRequest("PUT", reminderId, payload);
  } catch {
    return Response.json({ detail: "Failed to update reminder" }, { status: 502 });
  }
}

export async function DELETE(_, { params }) {
  try {
    const { reminder_id: reminderId } = await params;
    return await proxyReminderItemRequest("DELETE", reminderId);
  } catch {
    return Response.json({ detail: "Failed to delete reminder" }, { status: 502 });
  }
}
