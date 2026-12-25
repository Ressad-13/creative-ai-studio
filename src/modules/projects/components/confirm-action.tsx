"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, buttonClasses } from "@/components/ui/button";

interface ConfirmActionProps {
  /** Label of the first button, e.g. "Supprimer définitivement". */
  label: ReactNode;
  /** Accessible name of the first button when the visible label is ambiguous in a list. */
  ariaLabel?: string;
  /** Question shown in the confirmation step. */
  question: string;
  confirmLabel: string;
  pendingLabel: string;
  pending: boolean;
  onConfirm: () => void;
  variant?: "dangerOutline" | "secondary";
}

/**
 * Two-step action for destructive or irreversible operations: the first
 * button reveals a question with Confirm and Cancel. Focus moves to Cancel,
 * the safe choice, and back to the first button on cancel.
 */
export function ConfirmAction({
  label,
  ariaLabel,
  question,
  confirmLabel,
  pendingLabel,
  pending,
  onConfirm,
  variant = "dangerOutline",
}: ConfirmActionProps) {
  const [asking, setAsking] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  useEffect(() => {
    if (asking) cancelRef.current?.focus();
    else if (wasAsking.current) triggerRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <button
        type="button"
        ref={triggerRef}
        className={buttonClasses({ variant })}
        aria-label={ariaLabel}
        onClick={() => setAsking(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={question} className="flex flex-wrap items-center gap-2">
      <p className="w-full text-sm text-fg sm:w-auto">{question}</p>
      <Button variant="danger" aria-disabled={pending || undefined} onClick={() => !pending && onConfirm()}>
        {pending ? pendingLabel : confirmLabel}
      </Button>
      <button
        type="button"
        ref={cancelRef}
        className={buttonClasses({ variant: "secondary" })}
        onClick={() => !pending && setAsking(false)}
      >
        Annuler
      </button>
    </div>
  );
}
