"use client";

import Link from "next/link";
import { Icon, type IconName } from "@/components/ui/icon";
import { Sheet } from "@/components/ui/sheet";

/** What the (+) button of the tab bar offers, most used first. */
export const CREATE_OPTIONS: readonly { href: string; label: string; hint: string; icon: IconName }[] = [
  { href: "/photo-studio", label: "Retoucher une photo", hint: "Lumière, couleur, recadrage", icon: "photo" },
  { href: "/video-studio", label: "Monter une vidéo", hint: "Clips, titres, musique", icon: "video" },
  { href: "/audio-studio", label: "Travailler un son", hint: "Couper, mixer, nettoyer", icon: "audio" },
  { href: "/image-generation", label: "Générer une image", hint: "À partir d'une description", icon: "image" },
  { href: "/media-library", label: "Importer des fichiers", hint: "Depuis Photos ou Fichiers", icon: "upload" },
];

/** Bottom sheet opened by the (+) button: one plain list, no nested boxes. */
export function CreateSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Créer" side="bottom">
      <ul className="-mx-5 -my-4 flex flex-col" data-testid="create-sheet">
        {CREATE_OPTIONS.map((option, index) => (
          <li key={option.href} className={index > 0 ? "border-t border-line" : undefined}>
            <Link
              href={option.href}
              onClick={onClose}
              data-autofocus={index === 0 ? true : undefined}
              className="flex min-h-16 items-center gap-4 px-5 py-3 transition-colors duration-(--duration-fast) hover:bg-surface-hover"
            >
              <Icon name={option.icon} size={22} className="shrink-0 text-fg" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-base font-semibold text-fg">{option.label}</span>
                <span className="text-sm text-fg-subtle">{option.hint}</span>
              </span>
              <Icon name="chevronRight" size={18} className="shrink-0 text-fg-subtle" />
            </Link>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
