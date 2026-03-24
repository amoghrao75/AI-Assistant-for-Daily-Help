import { BACKEND_API_URL } from "../backendConfig";

async function proxyReminderRequest(method, payload = null) {
  const response = await fetch(`${BACKEND_API_URL}/api/reminders`, {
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

export async function GET() {
  try {
    return await proxyReminderRequest("GET");
  } catch {
    return Response.json({ detail: "Failed to fetch reminders" }, { status: 502 });
  }
}

export async function POST(request) {
  try {
    const payload = await request.text();
    return await proxyReminderRequest("POST", payload);
  } catch {
    return Response.json({ detail: "Failed to create reminder" }, { status: 502 });
  }
}
