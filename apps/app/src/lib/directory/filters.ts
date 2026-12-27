import { addPagination, readPagination } from "../pagination.ts";

export type DirectoryFilters = { search: string; archived: boolean; offset: number; limit: number };

export function directoryFilters(params: Pick<URLSearchParams, "get" | "getAll">) {
  const term = (params.get("search") ?? "").slice(0, 200);
  return {
    term,
    search: term.trim(),
    archived: params.get("archived") === "true",
    ...readPagination(params),
  };
}

export function directoryHref(path: string, { search, archived, offset, limit }: DirectoryFilters) {
  const query = new URLSearchParams();
  if (search.trim()) query.set("search", search);
  if (archived) query.set("archived", "true");
  addPagination(query, offset, limit);
  return query.size ? path + "?" + query : path;
}
