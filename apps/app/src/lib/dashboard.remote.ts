import { query } from "$app/server";
import { readDashboard } from "@cinkbot/core";
import { read } from "./server/run.ts";

export const getDashboard = query(readDashboard.input, (input) => read(readDashboard, input));
