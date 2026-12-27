import { error } from "@sveltejs/kit";
import { execute, invoiceFromAddress, readTeam } from "@cinkbot/core";
import { getDashboard, getOwnerDashboard } from "../dashboard.remote.ts";
import { getSupplierSettings } from "../supplier.remote.ts";
import { readIdentity, measureRead } from "./read-request.ts";
import { services } from "./services.ts";
import type { WorkspaceData } from "../workspace.ts";

type ProfilePage = { parent: () => Promise<WorkspaceData> };

function year() {
  return Number(
    new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Europe/Prague" }).format(new Date())
  );
}

export async function overview({
  parent,
  depends,
}: ProfilePage & { depends: (key: string) => void }) {
  depends("app:dashboard");
  const { profile } = await parent();
  const input = { organizationId: profile.id };
  if (profile.role === "owner") return getOwnerDashboard(input);
  return { dashboard: await getDashboard(input), settings: null };
}

export async function supplierPanel({ parent, url }: ProfilePage & { url: URL }) {
  const { profile } = await parent();
  const settings = await getSupplierSettings({ organizationId: profile.id });
  return {
    settings,
    year: year(),
    fromAddress: invoiceFromAddress(),
    saved: url.searchParams.get("saved") === "1",
  };
}

export async function team({ parent, request }: ProfilePage & { request: Request }) {
  const { profile } = await parent();
  if (profile.role !== "owner") return { members: [], invitations: [] };
  const current = await readIdentity(request);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  return measureRead(request, "read_team", () =>
    execute(services().db, current.actor, readTeam, { organizationId: profile.id })
  );
}
