"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "./icon";

interface MenuContextValue {
  close: (restoreFocus?: boolean) => void;
}

const MenuContext = createContext<MenuContextValue | null>(null);

interface MenuProps {
  /** Renders the trigger; spread the props on a <button>. */
  trigger: (props: {
    ref: (element: HTMLButtonElement | null) => void;
    id: string;
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
    "aria-controls": string | undefined;
    onClick: () => void;
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  }) => ReactNode;
  /** Accessible name of the menu (defaults to the trigger's name). */
  label?: string;
  align?: "start" | "end";
  /** Opens upwards (e.g. at the bottom of the sidebar). */
  side?: "bottom" | "top";
  className?: string;
  children: ReactNode;
}

const ITEM_SELECTOR = '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not([aria-disabled="true"])';

/**
 * Menu button pattern (WAI-ARIA APG): Enter/Space/ArrowDown open on the first
 * item, ArrowUp on the last; arrows, Home/End and first-letter typeahead move
 * the focus (roving); Escape closes and returns focus to the trigger; Tab or a
 * click outside closes.
 */
export function Menu({ trigger, label, align = "end", side = "bottom", className, children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef<"first" | "last">("first");
  const triggerId = useId();
  const menuId = useId();

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])];

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const list = items();
    (focusOnOpen.current === "last" ? list.at(-1) : list[0])?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function openWith(focus: "first" | "last") {
    focusOnOpen.current = focus;
    setOpen(true);
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openWith(event.key === "ArrowUp" ? "last" : "first");
    }
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = list[(index + 1) % list.length];
        break;
      case "ArrowUp":
        next = list[(index - 1 + list.length) % list.length];
        break;
      case "Home":
        next = list[0];
        break;
      case "End":
        next = list.at(-1);
        break;
      case "Escape":
        event.preventDefault();
        close();
        return;
      case "Tab":
        setOpen(false);
        return;
      default:
        if (event.key.length === 1 && /\S/.test(event.key)) {
          const key = event.key.toLowerCase();
          const ordered = [...list.slice(index + 1), ...list.slice(0, index + 1)];
          next = ordered.find((item) => item.textContent?.trim().toLowerCase().startsWith(key));
        }
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <MenuContext value={{ close }}>
      <div className="relative">
        {trigger({
          ref: (element) => {
            triggerRef.current = element;
          },
          id: triggerId,
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": open ? menuId : undefined,
          onClick: () => (open ? close(false) : openWith("first")),
          onKeyDown: onTriggerKeyDown,
        })}
        {open && (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            aria-labelledby={label ? undefined : triggerId}
            onKeyDown={onMenuKeyDown}
            className={cn(
              "absolute z-50 flex min-w-52 animate-pop-in flex-col rounded-lg border border-line bg-surface p-1 text-sm shadow-overlay",
              align === "end" ? "right-0" : "left-0",
              side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5",
              className,
            )}
          >
            {children}
          </div>
        )}
      </div>
    </MenuContext>
  );
}

const itemClasses =
  "flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-fg outline-none pointer-coarse:min-h-11 " +
  "hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

interface MenuItemProps {
  icon?: IconName;
  children: ReactNode;
  /** Action item. */
  onSelect?: () => void;
  /** Link item (rendered as next/link). */
  href?: string;
  tone?: "default" | "danger";
  disabled?: boolean;
}

export function MenuItem({ icon, children, onSelect, href, tone = "default", disabled }: MenuItemProps) {
  const context = useContext(MenuContext);
  const className = cn(itemClasses, tone === "danger" && "text-danger");
  const content = (
    <>
      {icon && <Icon name={icon} size={16} className={tone === "danger" ? "text-danger" : "text-fg-subtle"} />}
      <span className="flex-1 truncate">{children}</span>
    </>
  );
  if (href && !disabled) {
    return (
      <Link href={href} role="menuitem" tabIndex={-1} className={className} onClick={() => context?.close(false)}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      className={className}
      onClick={() => {
        if (disabled) return;
        context?.close();
        onSelect?.();
      }}
    >
      {content}
    </button>
  );
}

/** Single-choice item (menuitemradio), e.g. the theme menu. */
export function MenuRadioItem({
  icon,
  checked,
  onSelect,
  children,
}: {
  icon?: IconName;
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const context = useContext(MenuContext);
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      tabIndex={-1}
      className={itemClasses}
      onClick={() => {
        onSelect();
        context?.close();
      }}
    >
      {icon && <Icon name={icon} size={16} className="text-fg-subtle" />}
      <span className="flex-1 truncate">{children}</span>
      <Icon name="check" size={16} className={cn("text-accent-fg", !checked && "invisible")} />
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-line" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div role="presentation" className="px-2.5 pt-2 pb-1 text-2xs font-semibold tracking-eyebrow text-fg-subtle uppercase">
      {children}
    </div>
  );
}
