"use client";

import { OverlayClose } from "@/components/ui/overlay-close";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { fold } from "@/search-schema";

export type SelectOption = { value: string; label: string };
export type SelectGroup = { title?: string; options: SelectOption[] };

const emptySubscribe = () => () => {};

function useIsClient() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

function Chevron({ open = false }: { open?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      aria-hidden="true"
      className={`shrink-0 text-muted transition-transform duration-150 ${open ? "rotate-180" : ""}`}
    >
      <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-muted"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-accent"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

type DesktopStyle = {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
};

function computeDesktopStyle(trigger: HTMLElement): DesktopStyle {
  const rect = trigger.getBoundingClientRect();
  const margin = 12;
  const gap = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(280, rect.width), vw - margin * 2);
  const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
  const spaceBelow = vh - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;

  if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
    return {
      top: rect.bottom + gap,
      left,
      width,
      maxHeight: Math.min(380, Math.max(180, spaceBelow)),
    };
  }
  return {
    bottom: vh - rect.top + gap,
    left,
    width,
    maxHeight: Math.min(380, Math.max(180, spaceAbove)),
  };
}

export function SearchableSelect({
  label,
  value,
  groups,
  onChange,
  searchable = false,
  searchPlaceholder = "Search…",
  emptyText = "No matching options",
  className = "finder-field finder-choice",
}: {
  label: string;
  value: string;
  groups: SelectGroup[];
  onChange: (value: string) => void;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
}) {
  const t = useTranslations("Overlay");
  const isClient = useIsClient();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [style, setStyle] = useState<DesktopStyle | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const allOptions = useMemo(() => groups.flatMap((group) => group.options), [groups]);
  const selectedLabel =
    allOptions.find((option) => option.value === value)?.label ?? allOptions[0]?.label ?? "";

  const normalizedQuery = fold(query);

  const filteredGroups = useMemo(() => {
    if (!searchable || !normalizedQuery) return groups;
    return groups
      .map((group) => ({
        title: group.title,
        options: group.options.filter((option) => fold(option.label).includes(normalizedQuery)),
      }))
      .filter((group) => group.options.length > 0);
  }, [groups, normalizedQuery, searchable]);

  const flatFiltered = useMemo(
    () => filteredGroups.flatMap((group) => group.options),
    [filteredGroups],
  );

  function closePopover(restoreFocus = false) {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }

  function openPopover() {
    const mobile = window.innerWidth < 640;
    setIsMobile(mobile);
    if (!mobile && triggerRef.current) {
      setStyle(computeDesktopStyle(triggerRef.current));
    } else {
      setStyle(null);
    }
    setQuery("");
    const currentIdx = allOptions.findIndex((option) => option.value === value);
    setActiveIndex(currentIdx >= 0 ? currentIdx : 0);
    setOpen(true);
  }

  function selectOption(nextValue: string) {
    onChange(nextValue);
    closePopover(true);
  }

  useEffect(() => {
    if (!open) return;

    if (searchable && !isMobile) {
      requestAnimationFrame(() => searchRef.current?.focus());
    } else if (!isMobile) {
      requestAnimationFrame(() => listRef.current?.focus());
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePopover(true);
      }
    }

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      closePopover(false);
    }

    function syncPosition() {
      const mobile = window.innerWidth < 640;
      setIsMobile(mobile);
      if (!mobile && triggerRef.current) {
        setStyle(computeDesktopStyle(triggerRef.current));
      } else {
        setStyle(null);
      }
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", syncPosition);
    window.addEventListener("scroll", syncPosition, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("scroll", syncPosition, true);
    };
  }, [open, searchable, isMobile]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, flatFiltered]);

  function handleNavKeys(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!flatFiltered.length) return;
      setActiveIndex((current) => (current + 1) % flatFiltered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!flatFiltered.length) return;
      setActiveIndex((current) => (current <= 0 ? flatFiltered.length - 1 : current - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      if (flatFiltered.length) setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      if (flatFiltered.length) setActiveIndex(flatFiltered.length - 1);
    } else if (event.key === "Enter") {
      if (activeIndex >= 0 && flatFiltered[activeIndex]) {
        event.preventDefault();
        selectOption(flatFiltered[activeIndex].value);
      }
    }
  }

  let runningIndex = -1;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        data-state={open ? "open" : "closed"}
        className={className}
        onClick={() => (open ? closePopover(false) : openPopover())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (!open) openPopover();
          }
        }}
      >
        <span className="finder-label">{label}</span>
        <span className="finder-value">
          <span>{selectedLabel}</span>
          <Chevron open={open} />
        </span>
      </button>

      {isClient &&
        open &&
        createPortal(
          <>
            {isMobile && (
              <div
                aria-hidden="true"
                className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[1px]"
                onClick={() => closePopover(true)}
              />
            )}
            <div
              ref={panelRef}
              className={
                isMobile
                  ? "ui-popover fixed inset-x-0 bottom-0 z-[70] flex max-h-[80dvh] flex-col rounded-t-3xl border-t border-rule bg-surface shadow-2xl"
                  : "ui-popover fixed z-[70] flex flex-col overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xl"
              }
              style={!isMobile && style ? style : undefined}
            >
              {isMobile && (
                <>
                  <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-rule" aria-hidden="true" />
                  <div className="flex items-center justify-between gap-3 px-4 pt-2 pb-1">
                    <span className="text-base font-bold tracking-tight">{label}</span>
                    <OverlayClose onClose={() => closePopover(true)} />
                  </div>
                </>
              )}

              {searchable && (
                <div className="border-b border-rule px-3 py-2.5">
                  <div className="ui-search-box flex items-center gap-2 rounded-xl border border-rule bg-paper px-3 transition-colors focus-within:border-accent">
                    <SearchIcon />
                    <input
                      ref={searchRef}
                      type="text"
                      value={query}
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder={searchPlaceholder}
                      aria-label={searchPlaceholder}
                      aria-controls={listboxId}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setActiveIndex(0);
                      }}
                      onKeyDown={handleNavKeys}
                      className="h-10 w-full min-w-0 bg-transparent text-base text-ink placeholder:text-muted focus:outline-none focus-visible:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label={t("clearSearch")}
                        onClick={() => {
                          setQuery("");
                          setActiveIndex(0);
                          searchRef.current?.focus();
                        }}
                        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted hover:bg-control hover:text-ink"
                      >
                        <CloseIcon />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div
                ref={listRef}
                id={listboxId}
                role="listbox"
                tabIndex={searchable ? -1 : 0}
                aria-label={label}
                onKeyDown={searchable ? undefined : handleNavKeys}
                className={`overflow-y-auto overscroll-contain p-1.5 ${
                  isMobile ? "pb-[max(1rem,env(safe-area-inset-bottom))]" : ""
                }`}
              >
                {filteredGroups.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-muted">{emptyText}</p>
                ) : (
                  filteredGroups.map(({ title, options }) => (
                    <div key={title ?? "options"} role="group" aria-label={title}>
                      {title && <div className="finder-heading">{title}</div>}
                      {options.map((option) => {
                        runningIndex += 1;
                        const index = runningIndex;
                        const isSelected = option.value === value;
                        const isHighlighted = index === activeIndex;
                        return (
                          <div
                            key={option.value}
                            role="option"
                            data-option-index={index}
                            aria-selected={isSelected}
                            data-state={isSelected ? "checked" : "unchecked"}
                            data-highlighted={isHighlighted || undefined}
                            onPointerEnter={() => setActiveIndex(index)}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectOption(option.value)}
                            className="finder-option"
                          >
                            <span className="min-w-0 truncate">{option.label}</span>
                            {isSelected && <CheckIcon />}
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
