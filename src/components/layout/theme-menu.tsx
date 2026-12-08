"use client";

import { Icon, type IconName } from "@/components/ui/icon";
import { buttonClasses } from "@/components/ui/button";
import { Menu, MenuLabel, MenuRadioItem } from "@/components/ui/menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { ThemePreference } from "@/lib/theme";
import { useTheme } from "./theme-provider";

export const themeOptions: { value: ThemePreference; label: string; icon: IconName }[] = [
  { value: "system", label: "System", icon: "monitor" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
];

/** Top-bar theme switch: a menu button with System, Light and Dark. */
export function ThemeMenu() {
  const { preference, resolved, ready, setPreference } = useTheme();
  const icon: IconName = !ready ? "monitor" : resolved === "light" ? "sun" : "moon";
  const current = themeOptions.find((option) => option.value === preference)?.label ?? "System";
  return (
    <Menu
      label="Theme"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={ready ? `Theme: ${current}` : "Theme"}
          title="Theme"
          className={buttonClasses({ variant: "ghost", size: "icon" })}
        >
          <Icon name={icon} size={18} />
        </button>
      )}
    >
      <MenuLabel>Theme</MenuLabel>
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
      label="Theme"
      value={preference}
      options={themeOptions}
      onValueChange={setPreference}
      className={className}
    />
  );
}
