import { error } from "@sveltejs/kit";
import { execute, invoiceFromAddress, readTeam } from "@cinkbot/core";
import { getBankOverview, getBankConnections } from "../bank.remote.ts";
import { linkPeriod } from "../dashboard/report.ts";
import { getOverview } from "../dashboard.remote.ts";
import { getSupplierSettings } from "../supplier.remote.ts";
import { readIdentity, measureRead } from "./read-request.ts";
import { services } from "./services.ts";
import type { WorkspaceData } from "../workspace.ts";

type ProfilePage = { parent: () => Promise<WorkspaceData> };

export async function overview({
  parent,
  depends,
  url,
}: ProfilePage & { depends: (key: string) => void; url: URL }) {
  depends("app:dashboard");
  const { profile, bankMatching, report } = await parent();
  const input = { organizationId: profile.id };
  const period = linkPeriod(url.searchParams.get("period"), true) ?? report.period;
  if (bankMatching) depends("app:bank");
  const [overview, bank] = await Promise.all([
    getOverview({ ...input, period }),
    bankMatching ? getBankOverview(input) : null,
  ]);
  return {
    ...overview,
    bankBalances: bank?.balances ?? [],
    bankAccountLabels: bank?.bankAccountLabels,
    bankPending: bank?.pending ?? 0,
  };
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
