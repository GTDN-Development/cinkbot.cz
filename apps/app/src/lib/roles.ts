export const roles = {
  owner: "Vlastník",
  clerk: "Fakturant",
  accountant: "Účetní",
} as const;

export const directoryAccess = {
  owner: "Spravujete kontakty, ceník i přístupy k profilu.",
  clerk: "Kontakty a položky ceníku můžete přidávat, upravovat, archivovat a exportovat.",
  accountant:
    "Kontakty a ceník můžete prohlížet a exportovat. Úpravy provádí vlastník nebo fakturant.",
} as const;
