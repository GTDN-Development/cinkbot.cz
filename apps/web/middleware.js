import { next, rewrite } from "@vercel/functions";
import Negotiator from "negotiator";
import { guides, markdownPath } from "./src/data/guides.ts";

const variants = new Map([
  ["/", "/index.md"],
  ["/cookies", "/cookies.md"],
  ["/soukromi", "/soukromi.md"],
  ["/znacka", "/znacka.md"],
  ["/docs", markdownPath("docs")],
  ...guides.flatMap(({ items }) => items.map((id) => [`/${id}`, markdownPath(id)])),
]);
const htmlPages = new Map([...variants].map(([page, md]) => [md, page]));

export default function middleware(request) {
  if (!["GET", "HEAD"].includes(request.method)) return next();

  const url = new URL(request.url);
  const page = url.pathname;
  const html = htmlPages.get(page);
  if (html) return next({ headers: { Link: `<https://cinkbot.cz${html}>; rel="canonical"` } });

  const markdown = variants.get(page);
  if (!markdown) return next();

  // Generic clients and browsers get HTML. Only rewrite an explicit Markdown preference.
  const accept = request.headers.get("Accept") || "*/*";
  const type = new Negotiator({ headers: { accept } }).mediaType(["text/html", "text/markdown"]);
  if (type !== "text/markdown") {
    return next({
      headers: { Vary: "Accept", Link: `<${markdown}>; rel="alternate"; type="text/markdown"` },
    });
  }

  url.pathname = markdown;
  return rewrite(url, {
    headers: {
      Vary: "Accept",
      Link: `<https://cinkbot.cz${page}>; rel="canonical"`,
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}

export const config = {
  runtime: "nodejs",
  matcher: ["/", "/docs/:path*", "/cookies", "/soukromi", "/znacka", "/:file.md"],
};
