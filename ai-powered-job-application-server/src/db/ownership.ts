/**
 * Every application-owned query must include the authenticated user id.
 * A caller-supplied `userId` can never override the session value because it
 * is applied last.
 */
export function ownedFilter(
  userId: string,
  filter: Record<string, unknown> = {},
): Record<string, unknown> {
  return { ...filter, userId };
}

export function ownedProjection<T extends Record<string, 0 | 1>>(
  projection: T,
): T & { userId: 1 } {
  return { ...projection, userId: 1 };
}
