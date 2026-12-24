import type { Instrumentation } from "next";

/**
 * Where Next tells the app about its server: once at the start, and for
 * every error a page or a route throws. Both go to lib/error-report.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { watchProcess } = await import("@/lib/error-report");
  watchProcess();
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("@/lib/error-report");
  const { selectedRestaurant } = await import("@/lib/error-report/request");
  const digest = (error as { digest?: unknown } | null)?.digest;
  reportError(error, {
    source: "request",
    route: context.routePath,
    method: request.method,
    restaurantId: selectedRestaurant(request.headers.cookie),
    reference: typeof digest === "string" ? digest : null,
  });
};
