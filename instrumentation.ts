import type { Instrumentation } from "next";

/**
 * Where Next tells the app about its server: once at the start, and for
 * every error a page or a route throws. Both go to lib/error-report.
 */
export async function register() {
  // Around the import, not a `return` before it: the dev server also builds
  // this file for the edge runtime and leaves only a block like this out.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { watchProcess } = await import("@/lib/error-report");
    watchProcess();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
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
  }
};
