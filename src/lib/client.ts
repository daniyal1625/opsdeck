export interface FieldErrors {
  [field: string]: string;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly fieldErrors: FieldErrors = {},
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export async function readApiError(response: Response): Promise<{ message: string; fieldErrors: FieldErrors }> {
  const fallback = `Request failed (${response.status}). Please try again.`;
  try {
    const payload = (await response.json()) as {
      error?: { message?: string; details?: Array<{ path?: string; message?: string }> };
    };
    const message = payload.error?.message || fallback;
    const fieldErrors: FieldErrors = {};
    if (Array.isArray(payload.error?.details)) {
      for (const detail of payload.error.details) {
        if (detail?.path && detail?.message && !fieldErrors[detail.path]) {
          fieldErrors[detail.path] = detail.message;
        }
      }
    }
    return { message, fieldErrors };
  } catch {
    return { message: fallback, fieldErrors: {} };
  }
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      ...init,
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiClientError("Network error. Check your connection and try again.", 0);
  }

  if (!response.ok) {
    const { message, fieldErrors } = await readApiError(response);
    if (response.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth/")) {
      window.location.assign("/login");
    }
    throw new ApiClientError(message, response.status, fieldErrors);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  return apiFetch<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
