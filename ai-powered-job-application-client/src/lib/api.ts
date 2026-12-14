import { NextResponse } from "next/server";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 500,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Uniform safe error shape: no stack traces, driver text or secrets. */
export function apiErrorResponse(error: unknown) {
  let code: string;
  let message: string;
  let status: number;
  let details: Record<string, unknown> | undefined;

  if (error instanceof ApiError) {
    code = error.code;
    message = error.message;
    status = error.status;
    details = error.details;
  } else {
    // Server-side AppErrors carry the same code/status/details shape.
    const candidate = error as {
      code?: string;
      message?: string;
      status?: number;
      details?: Record<string, unknown>;
    };
    if (candidate?.code && candidate.status && candidate.message) {
      code = candidate.code;
      message = candidate.message;
      status = candidate.status;
      details = candidate.details;
    } else {
      code = "INTERNAL_ERROR";
      message = "An unexpected error occurred.";
      status = 500;
    }
  }
  const body = details
    ? { error: { code, message, details } }
    : { error: { code, message } };
  return NextResponse.json(body, { status });
}

/** Error thrown by `apiFetch`, carrying the server's code and details. */
export class ApiRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as
    | T
    | {
        error?: {
          code?: string;
          message?: string;
          details?: Record<string, unknown>;
        };
      }
    | null;
  if (!response.ok) {
    const error =
      payload && typeof payload === "object" && "error" in payload
        ? payload.error
        : undefined;
    throw new ApiRequestError(
      error?.code ?? "INTERNAL_ERROR",
      error?.message ?? "Request failed. Please try again.",
      response.status,
      error?.details,
    );
  }
  return payload as T;
}
