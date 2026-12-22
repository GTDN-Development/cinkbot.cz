export const offlineMessage = {
  title: "Jste offline",
  description: "Cinkbot potřebuje připojení k internetu. Zkontrolujte Wi-Fi nebo mobilní data.",
  retry: "Zkusit znovu",
};

// Only offer installation and offline navigation on ordinary app pages.
// Invitations, verification, account recovery and OAuth have their own flows.
export function isAppPage(pathname: string) {
  const path = pathname.replace(/\/$/, "");
  if (!path || path === "/registrace" || /^\/novy-profil(?:\/[^/]+)?$/.test(path)) return true;

  const profile = /^\/p\/[^/]+(\/.*)?$/.exec(path);
  if (!profile) return false;
  const section = profile[1] ?? "";
  // These profile routes serve data, exports, previews or images, even in a new tab.
  return (
    section !== "/klienti" &&
    section !== "/faktury/export" &&
    section !== "/faktury/nahled" &&
    !/^\/faktury\/[^/]+\/pdf$/.test(section) &&
    !section.startsWith("/nastaveni/vzhled-faktur/")
  );
}
