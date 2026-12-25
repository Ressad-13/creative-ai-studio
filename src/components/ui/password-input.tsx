"use client";

import { useState, type InputHTMLAttributes, type Ref } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";
import { inputClasses } from "./input";
import { useHydrated } from "@/hooks/use-hydrated";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  id: string;
  ref?: Ref<HTMLInputElement>;
  /** autocomplete: "current-password" or "new-password". */
  autoComplete: "current-password" | "new-password";
};

/** Password input with a 44 px show/hide toggle. Hidden by default. */
export function PasswordInput({ className, ref, id, readOnly, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  // Read-only until hydrated: React would erase text typed before it takes over.
  const hydrated = useHydrated();
  return (
    <div className="relative">
      <input
        ref={ref}
        id={id}
        type={visible ? "text" : "password"}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        className={cn(inputClasses, "pr-12", className)}
        readOnly={readOnly || !hydrated}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        aria-controls={id}
        aria-pressed={visible}
        aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-md text-fg-subtle transition-colors duration-150 hover:text-fg"
      >
        <Icon name={visible ? "eyeOff" : "eye"} size={18} />
      </button>
    </div>
  );
}
