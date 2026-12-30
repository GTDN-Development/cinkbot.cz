import { page } from "$app/state";
import { goto } from "$app/navigation";
import type { WorkspaceData } from "../workspace.ts";
import {
  linkPeriod,
  saveReport,
  setPeriod,
  type PeriodSelection,
  type ReportSettings,
} from "./report.ts";

// Follow server defaults until the user picks a local preference. A shallow
// navigation can still carry the layout from before that cookie was written.
export function reportPreferences() {
  let local = $state.raw<ReportSettings>();
  const saved = $derived(local ?? (page.data as WorkspaceData).report);
  const url = $derived(page.shallow?.url ?? page.url);
  const linked = $derived(linkPeriod(url.searchParams));
  function update(patch: Partial<ReportSettings>) {
    local = { ...saved, ...patch };
    saveReport(local);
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
    select(period: PeriodSelection) {
      update({ period });
      if (!linked) return;
      const target = new URL(url.href);
      setPeriod(target.searchParams, period);
      void goto(target, { shallow: true, replace: true, state: page.state });
    },
  };
}
