export type DirectoryFilters = { search: string; archived: boolean; offset: number };

export function directoryHref(path: string, { search, archived, offset }: DirectoryFilters) {
  const query = new URLSearchParams();
  if (search.trim()) query.set("search", search);
  if (archived) query.set("archived", "true");
  if (offset > 0) query.set("offset", String(offset));
  return query.size ? path + "?" + query : path;
}
