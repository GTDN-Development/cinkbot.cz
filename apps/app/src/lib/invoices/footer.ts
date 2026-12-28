export const editorPanel =
  "grid gap-4 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-10 max-lg:max-h-[42dvh] max-lg:gap-2 max-lg:overflow-y-auto max-lg:border-t max-lg:bg-background max-lg:pt-3 max-lg:pb-[calc(env(safe-area-inset-bottom)+.75rem)]";

// The fixed action panel can grow when a payment, correction or warning
// appears. Reserve its actual height below both the form and the help links.
export function reserveFooter(panel: HTMLElement) {
  const shell = panel.closest<HTMLElement>("[data-app-shell]");
  if (!shell) return;
  // The viewport scrolls, so both scroll-padding and the shell need this value.
  const root = panel.ownerDocument.documentElement;
  function update() {
    if (getComputedStyle(panel).position !== "fixed") {
      root.style.removeProperty("--invoice-footer-height");
      return;
    }
    const rect = panel.getBoundingClientRect();
    root.style.setProperty("--invoice-footer-height", Math.ceil(rect.height) + "px");
    const focused = shell?.querySelector<HTMLElement>("[data-invoice-editor] :focus");
    const viewport = window.visualViewport;
    const bottom = viewport ? Math.min(rect.top, viewport.height + viewport.offsetTop) : rect.top;
    if (focused && !panel.contains(focused) && focused.getBoundingClientRect().bottom > bottom) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  const observer = new ResizeObserver(update);
  observer.observe(panel, { box: "border-box" });
  // A soft keyboard can shorten the viewport without resizing the panel.
  const viewport = window.visualViewport ?? window;
  viewport.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    viewport.removeEventListener("resize", update);
    root.style.removeProperty("--invoice-footer-height");
  };
}
