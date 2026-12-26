export type User = { id: string; name: string; email: string };
export type Room = {
  id: string;
  label: string;
  created_at: number;
  expires_at: number;
  ended_at: number | null;
  notes: string;
  outcome: string;
};
export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  options?: { signal?: AbortSignal; keepalive?: boolean },
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    method,
    credentials: "same-origin",
    headers:
      data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = (await response.json()) as T & { error?: string; code?: string };
  if (!response.ok)
    throw new ApiError(result.error || "The request could not be completed.", response.status, result.code);
  return result;
}
