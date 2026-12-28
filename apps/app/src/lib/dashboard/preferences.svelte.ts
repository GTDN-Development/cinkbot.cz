import { untrack } from "svelte";
import { page } from "$app/state";
import { goto } from "$app/navigation";
import type { ReportPeriod } from "@cinkbot/core/report-period";
import type { WorkspaceData } from "../workspace.ts";
import { linkPeriod, saveReport, type ReportSettings } from "./report.ts";

// The workspace remounts on account/profile changes. Only user actions persist preferences.
export function reportPreferences() {
  let saved = $state.raw(untrack(() => (page.data as WorkspaceData).report));
  const url = $derived(page.shallow?.url ?? page.url);
  const linked = $derived(linkPeriod(url.searchParams.get("period")));
  function update(patch: Partial<ReportSettings>) {
    saved = { ...saved, ...patch };
    saveReport(saved);
  }
  return {
    get period() {
      return linked ?? saved.period;
    },
    get hidden() {
      return saved.hidden;
    },
    get quarters() {
      return saved.quarters;
    },
    update,
    toggle() {
      update({ hidden: !saved.hidden });
    },
    select(period: ReportPeriod) {
      update({ period });
      if (!linked) return;
      const target = new URL(url.href);
      target.searchParams.set("period", period);
      void goto(target, { shallow: true, replace: true, state: page.state });
    },
  };
}
