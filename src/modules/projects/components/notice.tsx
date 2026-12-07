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
