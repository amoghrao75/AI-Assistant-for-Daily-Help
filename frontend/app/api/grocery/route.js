import { BACKEND_API_URL } from "../backendConfig";

async function proxyGroceryRequest(method, payload = null) {
  const response = await fetch(`${BACKEND_API_URL}/api/grocery`, {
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
    return await proxyGroceryRequest("GET");
  } catch {
    return Response.json({ detail: "Failed to fetch grocery items" }, { status: 502 });
  }
}

export async function POST(request) {
  try {
    const payload = await request.text();
    return await proxyGroceryRequest("POST", payload);
  } catch {
    return Response.json({ detail: "Failed to create grocery item" }, { status: 502 });
  }
}
