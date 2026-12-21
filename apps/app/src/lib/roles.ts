export const roles = {
  owner: "Vlastník",
  clerk: "Fakturant",
  accountant: "Účetní",
} as const;

export const directoryAccess = {
  owner: "Spravujete kontakty, ceník i přístupy k profilu.",
  clerk:
    "Kontakty a položky ceníku můžete přidávat, upravovat, archivovat a exportovat. Můžete vystavovat faktury, upravovat odemčené doklady a zapisovat úhrady. Uvidíte i starší faktury a interní poznámky. Vlastní poznámky můžete přidávat a upravovat.",
  accountant:
    "Kontakty a ceník můžete prohlížet a exportovat. Můžete exportovat i starší faktury, zamykat a odemykat doklady a číst interní poznámky týmu. Vlastní poznámky můžete přidávat a upravovat. Faktury a úhrady upravuje vlastník nebo fakturant.",
} as const;
