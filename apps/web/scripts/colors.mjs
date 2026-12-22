/** @param {string} css */
export function parseColors(css) {
  /** @type {Record<string, string>} */
  const colors = {};
  const declarations = css.matchAll(/--([\w-]+):\s*([^;]+);/g);
  for (const [, token, value] of declarations) {
    colors[token] = value;
  }
  for (const [token, value] of Object.entries(colors)) {
    colors[token] = value.replace(/var\(--([\w-]+)\)/, (_, key) => colors[key]);
  }
  return colors;
}
