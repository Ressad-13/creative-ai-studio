"use client";

import { Icon, type IconName } from "@/components/ui/icon";
import { buttonClasses } from "@/components/ui/button";
import { Menu, MenuLabel, MenuRadioItem } from "@/components/ui/menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { ThemePreference } from "@/lib/theme";
import { useTheme } from "./theme-provider";

export const themeOptions: { value: ThemePreference; label: string; icon: IconName }[] = [
  { value: "system", label: "Système", icon: "monitor" },
  { value: "light", label: "Clair", icon: "sun" },
  { value: "dark", label: "Sombre", icon: "moon" },
];

/** Top-bar theme switch: a menu button with System, Light and Dark. */
export function ThemeMenu() {
  const { preference, resolved, ready, setPreference } = useTheme();
  const icon: IconName = !ready ? "monitor" : resolved === "light" ? "sun" : "moon";
  const current = themeOptions.find((option) => option.value === preference)?.label ?? "Système";
  return (
    <Menu
      label="Thème"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={ready ? `Thème : ${current}` : "Thème"}
          title="Thème"
          className={buttonClasses({ variant: "ghost", size: "icon" })}
        >
          <Icon name={icon} size={18} />
        </button>
      )}
    >
      <MenuLabel>Thème</MenuLabel>
      {themeOptions.map((option) => (
        <MenuRadioItem
          key={option.value}
          icon={option.icon}
          checked={ready && preference === option.value}
          onSelect={() => setPreference(option.value)}
        >
          {option.label}
        </MenuRadioItem>
      ))}
    </Menu>
  );
}

/** Inline theme switch (segmented control), for settings pages and the /design showcase. */
export function ThemeSegmented({ className }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  return (
    <SegmentedControl
      label="Thème"
      value={preference}
      options={themeOptions}
      onValueChange={setPreference}
      className={className}
    />
  );
}
