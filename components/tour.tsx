"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "tintora";
import { finishTour } from "@/app/tour-actions";
import type { TourScreen } from "@/lib/domain/tour";
import "./tour.scss";

/**
 * One step of a screen's tour. `key` names its copy (`tour.<screen>.<key>Title` and `Body`). It points at the first of its
 * `targets` (CSS selectors) that is on screen: a nav link from a tablet up, the burger below it (the links are in its drawer),
 * and no spot at all (a card in the middle) where there is none, as on an empty Painel.
 */
export interface TourStep {
  key: string;
  targets: string[];
}

const PAD = 8; // the spot's room around its target
const GAP = 12; // between the spot and the card

const find = (targets: readonly string[]) => {
  for (const selector of targets) {
    const el = document.querySelector<HTMLElement>(selector);
    if (el && el.getClientRects().length > 0) return el;
  }
  return null;
};

/**
 * A screen's tour (T127, T137): a spot on each of its steps and a card that says what each is. Next, Back and Skip on every step;
 * Esc and Skip save it as seen; a click outside only hides it for now, so a stray click does not lose the tour. Focus moves into the card and goes back to where it was; the card traps Tab.
 * Finishing or skipping saves that screen as seen for the person, so it never comes back on any device. The screen renders it
 * only while its tour is unseen, so a screen's tour never starts another's.
 */
export function Tour({ screen, steps }: { screen: TourScreen; steps: TourStep[] }) {
  const t = useTranslations("tour");
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(0);
  const [spot, setSpot] = useState<DOMRect | null>(null);
  const [cardHeight, setCardHeight] = useState(220); // measured below; the first guess only places the first frame
  const [moving, setMoving] = useState(false); // the spot glides between steps, but follows a scroll without lag
  const [, save] = useTransition();
  const card = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(null);
  const title = useId();
  const step = steps[index];
  const last = index === steps.length - 1;

  const close = useCallback((saved = true) => {
    setOpen(false);
    if (saved) save(() => finishTour(screen));
    (before.current as HTMLElement | null)?.focus?.();
  }, [screen]);

  // An alert or a streamed section above the target can move it without resizing it.
  useEffect(() => {
    if (!open) return;
    let target: HTMLElement | null = null;
    const resize = new ResizeObserver(place);

    function place() {
      const next = find(step.targets);
      if (next !== target) {
        target = next;
        resize.disconnect();
        for (let element = target; element; element = element.parentElement) {
          resize.observe(element);
        }
        if (target) {
          // A target cut by an edge goes to the middle: flush against it, its spot (and a phone's corner button) would be over
          // it. Only one short enough to leave the card room there: a taller one stays flush, with the room on its other side.
          const box = target.getBoundingClientRect();
          const cut = box.top < PAD || box.bottom > window.innerHeight - PAD;
          const short = window.innerHeight - box.height >= 2 * (PAD + GAP + 220);
          target.scrollIntoView({ block: cut && short ? "center" : "nearest", inline: "nearest" });
        }
      }

      const rect = target?.getBoundingClientRect() ?? null;
      setSpot((previous) => (
        previous?.x === rect?.x && previous?.y === rect?.y &&
        previous?.width === rect?.width && previous?.height === rect?.height
          ? previous : rect
      ));
    }

    const mutation = new MutationObserver(place);
    mutation.observe(card.current?.closest(".page") ?? document.body, { childList: true, subtree: true });
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      resize.disconnect();
      mutation.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, step]);

  // The card's real height, whatever the language or text size, decides if it fits below or above the spot.
  useEffect(() => {
    if (!open || !card.current) return;
    const observer = new ResizeObserver(() => setCardHeight(card.current?.offsetHeight ?? 220));
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [open]);

  // A step change moves the spot with a transition; a scroll or resize does not.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setMoving(true);
    const timeout = setTimeout(() => setMoving(false), 300);
    return () => clearTimeout(timeout);
  }, [index]);

  // Focus goes to the card's main button on every step; the first time, where it was is kept.
  useEffect(() => {
    if (!open) return;
    before.current ??= document.activeElement;
    card.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
  }, [open, index]);

  useEffect(() => {
    if (!open) return;
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") return close();
      if (event.key !== "Tab" || !card.current) return;
      const buttons = [...card.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const first = buttons[0];
      const end = buttons[buttons.length - 1];
      const go = (to: HTMLElement) => {
        event.preventDefault();
        to.focus();
      };
      if (event.shiftKey && document.activeElement === first) go(end);
      else if (!event.shiftKey && document.activeElement === end) go(first);
      else if (!card.current.contains(document.activeElement)) go(first);
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [open, close]);

  if (!open) return null;

  // Below the spot if there is room for the card, above it if there is room there, over the spot's lower edge when it fills the
  // screen (a month table on a phone); with no spot, in the middle.
  const CARD = cardHeight;
  const below = spot && spot.bottom + PAD + GAP + CARD <= window.innerHeight;
  const above = spot && spot.top - PAD - GAP - CARD >= 0;
  const place: React.CSSProperties = spot
    ? {
        left: Math.max(16, Math.min(spot.left, window.innerWidth - 340 - 16)),
        ...(below ? { top: spot.bottom + PAD + GAP } : above ? { bottom: window.innerHeight - spot.top + PAD + GAP } : { bottom: 16 }),
      }
    : { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };

  return (
    <div className="tour">
      <div className="tour__backdrop" onClick={() => close(false)} data-dim={spot ? undefined : ""} />
      {spot && <div className="tour__spot" data-moving={moving || undefined} style={{ top: spot.top - PAD, left: spot.left - PAD, width: spot.width + 2 * PAD, height: spot.height + 2 * PAD }} />}
      <div ref={card} className="tour__card" role="dialog" aria-modal="true" aria-labelledby={title} style={place}>
        <p className="tour__step">{t("step", { current: index + 1, total: steps.length })}</p>
        <h2 id={title} className="tour__title">
          {t(`${screen}.${step.key}Title`)}
        </h2>
        <p className="tour__body">{t(`${screen}.${step.key}Body`)}</p>
        <div className="tour__actions">
          <Button variant="ghost" size="small" onClick={() => close()}>
            {t("skip")}
          </Button>
          <span className="tour__moves">
            <Button variant="secondary" size="small" disabled={index === 0} onClick={() => setIndex(index - 1)}>
              {t("back")}
            </Button>
            <Button variant="primary" size="small" data-primary="" onClick={() => (last ? close() : setIndex(index + 1))}>
              {last ? t("finish") : t("next")}
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}
