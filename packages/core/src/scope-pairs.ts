// Some writes merge partial settings or propose a change to an existing record.
// These always require explicit read consent for the same area.
export function missingReadScope(scopes: readonly string[]) {
  for (const area of ["supplier", "settings", "preferences", "team", "bank", "security"] as const) {
    const read = `${area}:read` as const;
    const write = `${area}:write` as const;
    if (scopes.includes(write) && !scopes.includes(read)) return { read, write };
  }
}
