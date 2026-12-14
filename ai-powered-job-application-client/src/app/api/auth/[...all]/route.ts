import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@careerpilot/server";

const authHandler = {
  handler: async (request: Request) => (await getAuth()).handler(request),
};

const handlers = toNextJsHandler(authHandler);

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const PUT = handlers.PUT;
export const DELETE = handlers.DELETE;
