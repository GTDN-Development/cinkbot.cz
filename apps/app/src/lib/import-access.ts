// Issuing is deliberately independent of reading. Never add scopes implicitly.
const importReads = ["invoice:read", "invoice:payments:read", "dashboard:read"] as const;

export function missingImportReads(scopes: readonly string[]) {
  return scopes.includes("invoice:write")
    ? importReads.filter((scope) => !scopes.includes(scope))
    : [];
}

export const importReadNames = {
  "invoice:read": "faktur a exportů",
  "invoice:payments:read": "úhrad",
  "dashboard:read": "přehledu",
};
