export const roles = {
  owner: "Vlastník",
  clerk: "Fakturant",
  accountant: "Účetní",
} as const;

export const directoryAccess = {
  owner: "Spravujete klienty, ceník i přístupy k profilu.",
  clerk: "Klienty a položky ceníku můžete přidávat, upravovat, archivovat a exportovat.",
  accountant:
    "Klienty a ceník můžete prohlížet a exportovat. Úpravy provádí vlastník nebo fakturant.",
} as const;
