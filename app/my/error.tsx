"use client";

import { ErrorScreen, type ErrorPageProps } from "@/components/error-screen";

export default function GuestErrorPage(props: ErrorPageProps) {
  return <ErrorScreen {...props} guest />;
}
