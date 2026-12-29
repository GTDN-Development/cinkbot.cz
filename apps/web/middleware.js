import { next, rewrite } from "@vercel/functions";
import Negotiator from "negotiator";
import { guides, markdownPath } from "./src/data/guides.js";
import { apiSpec, site } from "./src/data/links.js";

const variants = new Map([
  ["/", "/index.md"],
  ["/cookies", "/cookies.md"],
  ["/kontakt", "/kontakt.md"],
  ["/soukromi", "/soukromi.md"],
  ["/znacka", "/znacka.md"],
  ["/docs", markdownPath("docs")],
  ...guides.flatMap(({ items }) => items.map((id) => [`/${id}`, markdownPath(id)])),
]);
const htmlPages = new Map([...variants].map(([page, md]) => [md, page]));
const spec = apiSpec(process.env.PUBLIC_APP_URL);

function missingPage(method, type) {
  const headers = { Vary: "Accept", "Cache-Control": "no-store" };
  if (type !== "text/markdown" && type !== "application/json") return next({ headers });
  const message = "Cinkbot na této adrese žádnou stránku nemá.";
  const body =
    type === "application/json"
      ? JSON.stringify({
          error: "not_found",
          status: 404,
          message,
          docs: `${site}/docs`,
          openapi: spec,
        })
      : `# 404 – Stránka nenalezena\n\n${message} Zkuste [nápovědu](${site}/docs) nebo [seznam návodů](${site}/llms.txt).\n`;
  return new Response(method === "HEAD" ? null : body, {
    status: 404,
    headers: { ...headers, "Content-Type": `${type}; charset=utf-8` },
  });
}

export default function middleware(request) {
  if (!["GET", "HEAD"].includes(request.method)) return next();

  const url = new URL(request.url);
  const page = url.pathname;
  // Keep the relative API server URL in the specification on the app's origin.
  if (page === "/openapi.json") return Response.redirect(spec, 307);
  const html = htmlPages.get(page);
  if (html) return next({ headers: { Link: `<${site}${html}>; rel="canonical"` } });

  const markdown = variants.get(page);
  // Let Vercel handle files, brand downloads and trailing-slash redirects.
  if (!markdown && (page.includes(".") || page.startsWith("/znacka/") || page.endsWith("/")))
    return next();

  // Generic clients and browsers get HTML. Only rewrite an explicit Markdown preference.
  const accept = request.headers.get("Accept") || "*/*";
  const negotiate = new Negotiator({ headers: { accept } });
  if (!markdown) {
    return missingPage(
      request.method,
      negotiate.mediaType(["text/html", "text/markdown", "application/json"])
    );
  }
  const type = negotiate.mediaType(["text/html", "text/markdown"]);
  if (type !== "text/markdown") {
    return next({
      headers: { Vary: "Accept", Link: `<${markdown}>; rel="alternate"; type="text/markdown"` },
    });
  }

  url.pathname = markdown;
  return rewrite(url, {
    headers: {
      Vary: "Accept",
      Link: `<${site}${page}>; rel="canonical"`,
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}

export const config = {
  runtime: "nodejs",
  matcher: [
    "/((?!_astro/|_vercel/|pagefind/|znacka/|.*\\.).*)",
    "/:file.md",
    "/docs/:file.md",
    "/openapi.json",
  ],
};
