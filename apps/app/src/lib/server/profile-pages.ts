import { error } from "@sveltejs/kit";
import { execute, invoiceFromAddress, readTeam } from "@cinkbot/core";
import { getBankOverview, getBankConnections } from "../bank.remote.ts";
import { getDashboard, getOwnerDashboard } from "../dashboard.remote.ts";
import { getSupplierSettings } from "../supplier.remote.ts";
import { readIdentity, measureRead } from "./read-request.ts";
import { services } from "./services.ts";
import type { WorkspaceData } from "../workspace.ts";

type ProfilePage = { parent: () => Promise<WorkspaceData> };

export async function overview({
  parent,
  depends,
}: ProfilePage & { depends: (key: string) => void }) {
  depends("app:dashboard");
  const { profile, bankMatching } = await parent();
  const input = { organizationId: profile.id };
  if (profile.role !== "owner")
    return {
      dashboard: await getDashboard(input),
      settings: null,
      bankBalances: [],
      bankPending: 0,
    };
  if (bankMatching) depends("app:bank");
  const [overview, bank] = await Promise.all([
    getOwnerDashboard(input),
    bankMatching ? getBankOverview(input) : null,
  ]);
  return { ...overview, bankBalances: bank?.balances ?? [], bankPending: bank?.pending ?? 0 };
}

export async function supplierPanel({
  parent,
  url,
  depends,
}: ProfilePage & { url: URL; depends: (key: string) => void }) {
  const { profile, view, bankMail } = await parent();
  const showConnections = view === "bank" && bankMail;
  if (showConnections) depends("app:bank");
  const input = { organizationId: profile.id };
  const [settings, bankConnections] = await Promise.all([
    getSupplierSettings(input),
    showConnections ? getBankConnections(input) : null,
  ]);
  return {
    settings,
    bankConnections,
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
