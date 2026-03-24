import { BACKEND_API_URL } from "../../backendConfig";

export async function POST(request) {
  try {
    const payload = await request.text();
    const response = await fetch(`${BACKEND_API_URL}/api/ai/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      cache: "no-store",
    });

    const body = await response.text();
    return new Response(body, {
      status: response.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return Response.json({ detail: "Failed to reach AI backend endpoint" }, { status: 502 });
  }
}
