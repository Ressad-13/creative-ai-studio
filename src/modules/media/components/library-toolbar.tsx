"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { inputClasses, Input } from "@/components/ui/input";
import { Label } from "@/components/ui/form-field";
import type { MediaListSort } from "@/types/media";
import { kindFilters, MAX_SEARCH_LENGTH, SEARCH_DEBOUNCE_MS, sortOptions, type LibraryQuery } from "../library-query";
import { statusFilters } from "../status";

interface LibraryToolbarProps {
  query: LibraryQuery;
  onChange: (changes: Partial<LibraryQuery>) => void;
}

/**
 * Search, type and status filters and sort order of the library. The search is
 * sent after a short pause in typing (or at once with Enter); every control
 * changes the page URL (use-library-query.ts) and reloads the list from the server.
 */
export function LibraryToolbar({ query, onChange }: LibraryToolbarProps) {
  const [draft, setDraft] = useState(query.q);
  const [shown, setShown] = useState(query.q);
  // The query changed from outside (clear filters, back button): show it.
  if (query.q !== shown) {
    setShown(query.q);
    setDraft(query.q);
  }

  useEffect(() => {
    if (draft.trim() === query.q.trim()) return;
    const timer = window.setTimeout(() => {
      setShown(draft);
      onChange({ q: draft });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [draft, query.q, onChange]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === query.q.trim()) return;
    setShown(draft);
    onChange({ q: draft });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-row items-end gap-2 sm:gap-3">
        <form role="search" aria-label="Chercher des fichiers" onSubmit={submit} className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Label htmlFor="library-search" className="max-sm:sr-only">Chercher par nom de fichier</Label>
          <Input
            id="library-search"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_SEARCH_LENGTH}
            placeholder="Chercher, ex. plage"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </form>
        <div className="flex w-32 shrink-0 flex-col gap-1.5 sm:w-52">
          <Label htmlFor="library-sort" className="max-sm:sr-only">Trier par</Label>
          <select
            id="library-sort"
            className={inputClasses}
            value={query.sort}
            onChange={(event) => onChange({ sort: event.target.value as MediaListSort })}
          >
            {sortOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Filtrer par type" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {kindFilters.map((option) => (
            <Button
              key={option.label}
              size="md"
              variant={query.kind === option.value ? "primary" : "secondary"}
              aria-pressed={query.kind === option.value}
              onClick={() => onChange({ kind: option.value })}
              className="shrink-0"
            >
              {option.label}
            </Button>
          ))}
        </div>
        <div role="group" aria-label="Filtrer par état" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {statusFilters.map((option) => {
            const value = option.value === "all" ? null : option.value;
            return (
              <Button
                key={option.value}
                size="md"
                variant={query.status === value ? "primary" : "secondary"}
                aria-pressed={query.status === value}
                onClick={() => onChange({ status: value })}
                className="shrink-0"
              >
                {option.label}
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
