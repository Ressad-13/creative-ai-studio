import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, Ref } from "react";
import { cn } from "@/lib/cn";
import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger" | "dangerOutline" | "outline" | "subtle";
export type ButtonSize = "md" | "sm" | "lg" | "icon" | "iconSm";

const base =
  "relative inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap select-none " +
  "transition-[background-color,color,border-color,box-shadow,transform] duration-(--duration-fast) ease-standard " +
  "active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-progress aria-disabled:opacity-70";

const variants: Record<ButtonVariant, string> = {
  // Ink pill (v3 design): the accent colour is kept for the one main action of a screen ("accent").
  primary: "bg-fg text-canvas hover:bg-fg/85",
  accent: "bg-accent text-accent-contrast hover:bg-accent-hover",
  secondary: "bg-surface-raised text-fg hover:bg-surface-hover",
  outline: "border border-line-strong text-fg hover:bg-surface-hover",
  subtle: "bg-accent-soft text-accent-fg hover:bg-accent-soft/80 hover:text-fg",
  ghost: "text-fg-muted hover:text-fg hover:bg-surface-hover",
  danger: "bg-danger text-accent-contrast hover:bg-danger/85",
  dangerOutline: "border border-danger/40 text-danger hover:border-danger hover:bg-danger/10",
};

/*
 * md, lg and icon are 44 px everywhere. sm and iconSm are compact (36 px) for
 * dense desktop panels and grow to 44 px on touch devices (pointer: coarse).
 */
const sizes: Record<ButtonSize, string> = {
  lg: "h-12 px-5 text-[15px]",
  md: "h-11 px-4 text-sm",
  sm: "h-9 px-3 text-sm pointer-coarse:h-11",
  icon: "h-11 w-11",
  iconSm: "h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11",
};

interface StyleProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function buttonClasses({ variant = "primary", size = "md" }: StyleProps = {}, className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  StyleProps & {
    ref?: Ref<HTMLButtonElement>;
    /**
     * Shows a spinner, marks the button aria-busy and ignores clicks while
     * keeping it focusable (aria-disabled), so focus is not lost mid-action.
     */
    loading?: boolean;
  };

export function Button({ variant, size, className, type = "button", loading = false, children, onClick, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size }, className)}
      aria-busy={loading || undefined}
      aria-disabled={loading || props["aria-disabled"] || undefined}
      onClick={loading ? (event) => event.preventDefault() : onClick}
      {...props}
    >
      {loading && <Spinner size={16} className="shrink-0" />}
      {children}
    </button>
  );
}

export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & StyleProps) {
  return <Link className={buttonClasses({ variant, size }, className)} {...props} />;
}

/**
 * Icon-only button: the label is required and becomes the accessible name
 * (and the native tooltip unless `title` is given).
 */
export function IconButton({
  label,
  variant = "ghost",
  size = "icon",
  title,
  ...props
}: Omit<ButtonProps, "aria-label"> & { label: string }) {
  return <Button variant={variant} size={size} aria-label={label} title={title ?? label} {...props} />;
}
