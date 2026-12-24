"use client";

import { ErrorScreen, type ErrorPageProps } from "@/components/error-screen";

export default function ShellErrorPage(props: ErrorPageProps) {
  return <ErrorScreen {...props} within="shell" support="/admin/support" />;
}
