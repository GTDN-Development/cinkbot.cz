import { createContext } from "svelte";
import { MediaQuery } from "svelte/reactivity";
import type { SubmitFunction } from "$app/forms";
import type { ProfileColor } from "@cinkbot/core/profile-colors";
export type { LayoutData as WorkspaceData } from "../routes/p/[slug]/$types";

// A profile layout owns the shell. Only its mounted page can guard navigation or refresh a list.
type Workspace = {
  submit: SubmitFunction;
  listPreloaded: () => boolean;
  readonly departing: boolean;
  readonly compactHint: boolean;
  previewProfileColor: (color?: ProfileColor) => void;
  canLeave?: () => Promise<boolean>;
  nestedEditorOpen?: boolean;
  refresh?: () => void;
  customerReturn?: { detail: string; list: string };
  invoiceReturn?: { list: string; customer: boolean };
};

export const [getWorkspace, setWorkspace] = createContext<Workspace>();

export function compactLayout(query: string) {
  return new MediaQuery(query, getWorkspace().compactHint);
}
