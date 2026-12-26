export const pageSizes = [10, 25, 50, 100] as const;
export const defaultPageSize = 10;

export function readPagination(params: Pick<URLSearchParams, "get" | "getAll">) {
  const values = params.getAll("limit");
  const limit =
    (values.length === 1 && pageSizes.find((size) => String(size) === values[0])) ||
    defaultPageSize;
  const start = Number(params.get("offset"));
  const offset = Number.isInteger(start) && start >= 0 && start <= 2_147_483_647 ? start : 0;
  return { limit, offset };
}

export function addPagination(params: URLSearchParams, offset: number, limit: number) {
  if (limit !== defaultPageSize) params.set("limit", String(limit));
  if (offset > 0) params.set("offset", String(offset));
}
