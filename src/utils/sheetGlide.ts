/** As `.sheet` in globals.css: windows are sheets on a phone only. */
export const SHEET = '(max-width: 639px)';

const GLIDE_MS = 300;
/** `--settle` in globals.css. */
const SETTLE = 'cubic-bezier(0.32, 0.72, 0, 1)';

/**
 * A sheet stands on the bottom of the screen, so when what is in it grows or
 * shrinks, its top jumps. This has it glide there instead, from wherever it
 * is, on top of sliding in or being dragged. Returns what stops it.
 */
export const glideOnResize = (sheet: HTMLElement): (() => void) => {
  let height = sheet.offsetHeight;
  let glide: Animation | undefined;
  // Called between layout and paint: the jump itself is never seen.
  const observer = new ResizeObserver(() => {
    const by = sheet.offsetHeight - height;
    height = sheet.offsetHeight;
    if (
      !by ||
      !window.matchMedia(SHEET).matches ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const [, y = '0'] = getComputedStyle(sheet).translate.split(' ');
    const from = by + (parseFloat(y) || 0);
    glide?.cancel();
    glide = sheet.animate(
      [{ translate: `0 ${from}px` }, { translate: '0 0' }],
      { duration: GLIDE_MS, easing: SETTLE }
    );
  });
  observer.observe(sheet);
  return () => {
    observer.disconnect();
    glide?.cancel();
  };
};
