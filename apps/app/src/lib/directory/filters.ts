import { addPagination } from "../pagination.ts";

export type DirectoryFilters = { search: string; archived: boolean; offset: number; limit: number };

export function directoryHref(path: string, { search, archived, offset, limit }: DirectoryFilters) {
  const query = new URLSearchParams();
  if (search.trim()) query.set("search", search);
  if (archived) query.set("archived", "true");
  addPagination(query, offset, limit);
  return query.size ? path + "?" + query : path;
}
