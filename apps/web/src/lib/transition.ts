import { flushSync } from "react-dom";

/**
 * Makes a change of screen one movement: elements with the same `view-transition-name` before and
 * after glide from one place to the other. Where the browser cannot, or motion is reduced, the
 * screen simply changes.
 */
export function glide(change: () => void): void {
  const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (isStill || typeof document.startViewTransition !== "function") {
    change();
    return;
  }
  const movement = document.startViewTransition(() => flushSync(change));
  // Turning a phone in the middle of it stops the movement. The change itself has been made.
  movement.ready.catch(() => {});
  movement.finished.catch(() => {});
}
