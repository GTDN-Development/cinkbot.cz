import { command, query } from "$app/server";
import {
  countNotifications,
  listNotifications,
  openNotification,
  setNotificationDigest,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getUnreadCount = query(countNotifications.input, (input) =>
  read(countNotifications, input)
);
export const getNotifications = query(listNotifications.input, (input) =>
  read(listNotifications, input)
);
export const openAlert = command(openNotification.input, (input) => write(openNotification, input));
export const saveDigest = command(setNotificationDigest.input, (input) =>
  write(setNotificationDigest, input)
);
