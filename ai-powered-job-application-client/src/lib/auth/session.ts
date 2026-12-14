import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { verifySession } from "@careerpilot/server";
import { z } from "zod";
import type { AuthenticatedUser } from "@/types";
import { ApiError } from "@/lib/api";

const userDtoSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  name: z.string().min(1),
});

/** Server-side session resolution; authoritative check for every page/API. */
export const getSession = cache(async () => {
  return verifySession(await headers());
});

/** Redirects unauthenticated visitors; returns only a narrow client-safe DTO. */
export async function requireUser(): Promise<AuthenticatedUser> {
  const session = await getSession();
  if (!session?.user) redirect("/login");

  return userDtoSchema.parse({
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  });
}

/** API variant: throws a 401 instead of redirecting. */
export async function requireApiUser(): Promise<AuthenticatedUser> {
  const session = await getSession();
  if (!session?.user) {
    throw new ApiError("UNAUTHORIZED", "Authentication required.", 401);
  }
  return userDtoSchema.parse({
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  });
}
