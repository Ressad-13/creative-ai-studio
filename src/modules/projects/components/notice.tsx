"use client";

import type { ReactNode, Ref } from "react";
import { Alert } from "@/components/ui/alert";

export interface NoticeState {
  tone: "success" | "warning" | "danger" | "info";
  title: string;
  text?: ReactNode;
}

/**
 * Persistent live region holding the latest result message of a panel, so
 * screen readers announce results without moving the focus away from the
 * control the user is working with.
 */
export function Notice({ notice, ref }: { notice: NoticeState | null; ref?: Ref<HTMLDivElement> }) {
  return (
    <div aria-live="polite" aria-atomic="true" className={notice ? undefined : "sr-only"}>
      {notice && (
        <Alert ref={ref} tone={notice.tone} title={notice.title}>
          {notice.text}
        </Alert>
      )}
    </div>
  );
}

/**
 * Notice for full-screen editors: a result (success or info) is one quiet line
 * so the photo or the timeline keeps the space; problems stay full alerts.
 */
export function EditorNotice({ notice }: { notice: NoticeState | null }) {
  if (notice && (notice.tone === "success" || notice.tone === "info")) {
    return (
      <div aria-live="polite" aria-atomic="true">
        <p className="flex min-w-0 items-center gap-2 text-sm text-fg-muted" data-tone={notice.tone}>
          <span aria-hidden className={notice.tone === "success" ? "size-1.5 shrink-0 rounded-full bg-success" : "size-1.5 shrink-0 rounded-full bg-info"} />
          <span className="font-medium text-fg">{notice.title}</span>
          {notice.text && <span className="truncate">{notice.text}</span>}
        </p>
      </div>
    );
  }
  return <Notice notice={notice} />;
}
