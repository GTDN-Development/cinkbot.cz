// Notify other open tabs to re-read the profile. Never broadcast billing data.
function channel(organizationId: string) {
  try {
    return new BroadcastChannel("cinkbot:supplier:" + organizationId);
  } catch {
    // When cross-tab messaging is unavailable, the editor still checks on focus.
    return null;
  }
}

export function notifySupplierChange(organizationId: string) {
  const events = channel(organizationId);
  events?.postMessage("updated");
  events?.close();
}

export function watchSupplierChanges(organizationId: string, refresh: () => void) {
  const events = channel(organizationId);
  events?.addEventListener("message", refresh);
  return () => events?.close();
}
