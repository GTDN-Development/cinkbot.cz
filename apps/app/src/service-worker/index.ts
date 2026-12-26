import { self } from "$app/service-worker";
import icon from "@cinkbot/ui/brand/app-icon.svg?raw";
import { isAppPage, offlineMessage } from "../lib/pwa.ts";

// Never cache account data or replay writes. Keep HTTP errors and redirects intact.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate" || request.destination !== "document")
    return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !isAppPage(url.pathname)) return;
  event.respondWith(fetch(request).catch(offline));
});

function offline() {
  return new Response(html, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

// The worker contains everything the retry screen needs, including the bell.
const html = `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#2a1832">
  <title>Bez připojení · Cinkbot</title>
  <style>
    body { display: grid; place-items: center; min-height: 100dvh; margin: 0;
      color: #2a1832; background: white; font: 1rem/1.5 system-ui, sans-serif }
    main { max-width: 22rem; padding: 1.5rem; text-align: center }
    svg { display: block; margin: auto; width: 4rem; height: 4rem; border-radius: 1rem }
    h1 { margin: 1.25rem 0 .5rem; font-size: 1.625rem; letter-spacing: -.035em }
    p { margin: 0 0 1.5rem; color: #685f6d; text-wrap: balance }
    a { display: inline-block; background: #2a1832; color: white; text-decoration: none;
      padding: .75rem 1.25rem; border-radius: .625rem; font-weight: 600 }
    a:focus-visible { outline: 2px solid #704080; outline-offset: 3px }
    @media (prefers-color-scheme: dark) {
      body { color-scheme: dark; color: oklch(0.985 0 0); background: oklch(0.145 0 0) }
      p { color: oklch(0.708 0 0) }
      a { color: oklch(0.205 0 0); background: oklch(0.922 0 0) }
      a:focus-visible { outline-color: oklch(0.556 0 0) }
    }
  </style>
</head>
<body>
  <main>
    ${icon}
    <h1>${offlineMessage.title}</h1>
    <p>${offlineMessage.description}</p>
    <a href="">${offlineMessage.retry}</a>
  </main>
</body>
</html>`;
