"use client";

import { createAuthClient } from "better-auth/react";

/** Browser-side auth client. It carries no server secrets. */
export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_APP_URL,
});
