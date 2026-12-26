import { onNavigate } from "$app/navigation";
import { getWorkspace } from "../workspace.ts";

// Keep filters in this tab, never in the URLs of shared invoices. Carry the
// origin through draft saves, corrections and copies within the same profile.
export function trackInvoiceReturn(origin?: () => { list: string; customer: boolean }) {
  const workspace = getWorkspace();
  onNavigate(({ from, to }) => {
    const route = to?.route.id;
    if (
      from?.params?.slug === to?.params?.slug &&
      (route === "/p/[slug]/faktury/nova" ||
        route === "/p/[slug]/faktury/[id]" ||
        route === "/p/[slug]/faktury/[id]/upravit" ||
        route === "/p/[slug]/faktury/[id]/kopie")
    ) {
      if (origin) workspace.invoiceReturn = origin();
    } else {
      delete workspace.invoiceReturn;
    }
  });
  return workspace.invoiceReturn;
}
