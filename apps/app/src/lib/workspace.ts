import { createContext } from "svelte";
import type { SubmitFunction } from "$app/forms";
export type { LayoutData as WorkspaceData } from "../routes/p/[slug]/$types";

// A profile layout owns the shell. Only its mounted page can guard navigation or refresh a list.
type Workspace = {
  submit: SubmitFunction;
  listPreloaded: () => boolean;
  readonly departing: boolean;
  canLeave?: () => Promise<boolean>;
  refresh?: () => void;
  customerReturn?: { detail: string; list: string };
  invoiceReturn?: { list: string; customer: boolean };
};

export const [getWorkspace, setWorkspace] = createContext<Workspace>();
