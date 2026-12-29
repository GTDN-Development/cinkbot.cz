// On phones the software keyboard can cover a fixed panel without changing 100dvh.
// Leave pinch zoom and native scrolling in control while the user is magnifying.
function observeViewport(node: HTMLElement, panel: boolean) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const fit = (event?: Event) => {
    const height = viewport.height;
    const top = viewport.offsetTop;
    const covered = window.innerHeight - height;
    const zoomed = viewport.scale !== 1;
    const keyboard = covered > 1 && !zoomed;
    node.style.setProperty("--available", (zoomed ? window.innerHeight : height) + "px");
    node.style.setProperty("--offset", (zoomed ? 0 : top) + "px");
    if (!panel) return;
    node.toggleAttribute("data-over-keyboard", keyboard);
    if (keyboard) {
      node.style.setProperty("--covered-bottom", Math.max(0, covered - top) + "px");
      if (event?.type === "scroll") return;
      node.querySelector<HTMLElement>("input:focus, textarea:focus")?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  };
  fit();
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  return () => {
    viewport.removeEventListener("resize", fit);
    viewport.removeEventListener("scroll", fit);
  };
}

export const fitDialog = (node: HTMLElement) => observeViewport(node, true);
export const fitPalette = (node: HTMLElement) => observeViewport(node, false);
