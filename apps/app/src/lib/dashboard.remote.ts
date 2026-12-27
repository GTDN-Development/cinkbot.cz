import { query } from "$app/server";
import { readDashboard, readOwnerDashboard } from "@cinkbot/core";
import { read } from "./server/run.ts";

export const getDashboard = query(readDashboard.input, (input) => read(readDashboard, input));
export const getOwnerDashboard = query(readOwnerDashboard.input, (input) =>
  read(readOwnerDashboard, input)
);
