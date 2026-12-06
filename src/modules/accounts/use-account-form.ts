"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { describeAccountError, type AccountFormContext } from "./error-messages";
import type { FieldErrors } from "./validation";

interface Options<Field extends string> {
  /** Prefix of the element ids: fields are `${formId}-${field}`, the alert `${formId}-alert`. */
  formId: string;
  /** Fields in visual order: the first one with an error receives focus. */
  fields: readonly Field[];
  context: AccountFormContext;
}

/**
 * State shared by the account forms: field errors, form-level error,
 * pending flag and focus management (first invalid field, otherwise the
 * error alert), so that keyboard and screen-reader users land on the problem.
 */
export function useAccountForm<Field extends string>({ formId, fields, context }: Options<Field>) {
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ id: string; serial: number } | null>(null);
  const pendingRef = useRef(false);

  useEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.id)?.focus();
  }, [focusRequest]);

  const fieldId = useCallback((field: Field) => `${formId}-${field}`, [formId]);
  const alertId = `${formId}-alert`;

  const focus = useCallback((id: string) => {
    setFocusRequest((previous) => ({ id, serial: (previous?.serial ?? 0) + 1 }));
  }, []);

  /** Shows client-side validation errors; returns true when the form is valid. */
  const validate = useCallback(
    (errors: FieldErrors<Field>): boolean => {
      setFieldErrors(errors);
      setFormError(null);
      setErrorCode(undefined);
      const first = fields.find((field) => errors[field]);
      if (first) focus(fieldId(first));
      return first === undefined;
    },
    [fields, fieldId, focus],
  );

  /** Runs the API call with a pending state; maps a failure to messages and focus. */
  const submit = useCallback(
    async (action: () => Promise<void>): Promise<boolean> => {
      if (pendingRef.current) return false; // Ignore double submissions.
      pendingRef.current = true;
      setPending(true);
      setFormError(null);
      setErrorCode(undefined);
      try {
        await action();
        return true;
      } catch (error) {
        const described = describeAccountError(error, context);
        const errors: FieldErrors<Field> = {};
        for (const field of fields) {
          const message = described.fieldErrors[field];
          if (message) errors[field] = message;
        }
        setFieldErrors(errors);
        setFormError(described.message);
        setErrorCode(described.code);
        const first = fields.find((field) => errors[field]);
        focus(first ? fieldId(first) : alertId);
        return false;
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [alertId, context, fieldId, fields, focus],
  );

  const clearFieldError = useCallback((field: Field) => {
    setFieldErrors((errors) => (errors[field] ? { ...errors, [field]: undefined } : errors));
  }, []);

  const reset = useCallback(() => {
    setFieldErrors({});
    setFormError(null);
    setErrorCode(undefined);
  }, []);

  return { fieldErrors, formError, errorCode, pending, fieldId, alertId, validate, submit, clearFieldError, reset, focus };
}

/**
 * Next.js keeps hidden routes mounted (Activity) to preserve their state.
 * Passwords must not survive a navigation: `clear` runs when the component
 * is hidden or unmounted.
 */
export function useClearOnHide(clear: () => void) {
  const clearRef = useRef(clear);
  useLayoutEffect(() => {
    clearRef.current = clear;
  });
  useLayoutEffect(() => () => clearRef.current(), []);
}
