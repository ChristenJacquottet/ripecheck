import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';

/**
 * Exactly where the scanner covers the whole screen: below Tailwind's `md` breakpoint
 * (48rem), the complement of CameraView's `md:` classes. Written without range syntax so
 * older iOS Safari versions parse it.
 */
export const FULLSCREEN_SCANNER_QUERY = 'not all and (min-width: 48rem)';

/** Live `matchMedia` result; false where matchMedia is unavailable (e.g. jsdom). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
      list?.addEventListener('change', onChange);
      return () => list?.removeEventListener('change', onChange);
    },
    () => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/**
 * Elements left interactive while a layer is modal: native dialogs manage their own
 * modality (the settings sheet opens above the scanner), and the hidden file input is the
 * target of the scanner's own Upload button.
 */
const KEEP = 'dialog, script, style, input[type="file"]';

/** Class on <html> while a full-screen layer is open; index.css stops the page behind it from scrolling. */
export const SCROLL_LOCK_CLASS = 'scanner-open';

/**
 * While `active`, makes the element in `ref` behave as a modal layer:
 * - everything outside it becomes `inert` (no focus, no clicks, hidden from screen readers);
 * - the page behind it stops scrolling;
 * - focus moves into it unless it already holds focus.
 * Only attributes and classes this hook added are removed again, so nested or pre-existing
 * `inert` state is left alone.
 */
export function useModalLayer(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const layer = ref.current;
    if (!active || !layer) return;
    const madeInert: Element[] = [];
    for (let node: Element = layer; node.parentElement && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling === node || sibling.matches(KEEP) || sibling.hasAttribute('inert')) continue;
        sibling.setAttribute('inert', '');
        madeInert.push(sibling);
      }
    }
    const root = document.documentElement;
    const lockedHere = !root.classList.contains(SCROLL_LOCK_CLASS);
    root.classList.add(SCROLL_LOCK_CLASS);
    if (!layer.contains(document.activeElement)) layer.focus({ preventScroll: true });
    return () => {
      for (const el of madeInert) el.removeAttribute('inert');
      if (lockedHere) root.classList.remove(SCROLL_LOCK_CLASS);
    };
  }, [ref, active]);
}

/**
 * After a step change, put focus on the new step's main control if the previous one took
 * focus with it (the focused button unmounted, leaving focus on <body>). Never moves focus
 * the user placed somewhere else, and does nothing on first render (a fresh page keeps
 * its natural start). The target is the element marked `data-step-focus`.
 */
export function useStepFocus(step: string): void {
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    // Focus on hidden content (the aria-hidden file input after a photo is chosen) is lost too.
    const active = document.activeElement;
    const lost = !active || active === document.body || !!active.closest('[aria-hidden="true"]');
    if (!lost) return;
    const target = document.querySelector<HTMLElement>('[data-step-focus]');
    target?.focus();
  }, [step]);
}
