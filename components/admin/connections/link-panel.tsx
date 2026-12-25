"use client";

import { CopyButton, InlinePanel, Muted } from "@/components/admin/access/ui";

/** The address of the booking page to copy, and where it goes. */
export function LinkPanel({ title, url, steps }: { title: string; url: string; steps: string }) {
  return (
    <InlinePanel title={title} className="mt-3">
      <Muted className="max-w-2xl">{steps}</Muted>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <code className="min-w-0 max-w-full select-all break-all rounded-[6px] bg-[var(--color-surface-container-lowest)] px-3 py-2 font-mono text-xs text-[var(--color-on-surface)]">
          {url}
        </code>
        <CopyButton value={url} label="Link kopieren" />
      </div>
    </InlinePanel>
  );
}
