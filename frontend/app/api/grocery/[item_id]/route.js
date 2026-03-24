import { BACKEND_API_URL } from "../../backendConfig";

async function proxyGroceryItemRequest(method, itemId, payload = null) {
  const response = await fetch(`${BACKEND_API_URL}/api/grocery/${itemId}`, {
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
    const { item_id: itemId } = await params;
    const payload = await request.text();
    return await proxyGroceryItemRequest("PUT", itemId, payload);
  } catch {
    return Response.json({ detail: "Failed to update grocery item" }, { status: 502 });
  }
}

export async function DELETE(_, { params }) {
  try {
    const { item_id: itemId } = await params;
    return await proxyGroceryItemRequest("DELETE", itemId);
  } catch {
    return Response.json({ detail: "Failed to delete grocery item" }, { status: 502 });
  }
}
