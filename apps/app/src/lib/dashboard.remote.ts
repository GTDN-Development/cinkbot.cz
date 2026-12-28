import { query } from "$app/server";
import { readOverview } from "@cinkbot/core";
import { read } from "./server/run.ts";

export const getOverview = query(readOverview.input, (input) => read(readOverview, input));
