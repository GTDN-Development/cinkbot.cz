export const editorPanel =
  "grid gap-4 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-10 max-lg:max-h-[42dvh] max-lg:gap-2 max-lg:overflow-y-auto max-lg:border-t max-lg:bg-background max-lg:pt-3 max-lg:pb-[calc(env(safe-area-inset-bottom)+.75rem)]";

// The fixed action panel can grow when a payment, correction or warning
// appears. Reserve its actual height below both the form and the help links.
export function reserveFooter(panel: HTMLElement) {
  const shell = panel.closest<HTMLElement>("[data-app-shell]");
  if (!shell) return;
  const observer = new ResizeObserver(() => {
    if (getComputedStyle(panel).position !== "fixed") {
      shell.style.removeProperty("--invoice-footer-height");
      return;
    }
    const rect = panel.getBoundingClientRect();
    shell.style.setProperty("--invoice-footer-height", Math.ceil(rect.height) + "px");
    const focused = shell.querySelector<HTMLElement>("[data-invoice-editor] :focus");
    if (focused && !panel.contains(focused) && focused.getBoundingClientRect().bottom > rect.top) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
  observer.observe(panel, { box: "border-box" });
  return () => {
    observer.disconnect();
    shell.style.removeProperty("--invoice-footer-height");
  };
}
