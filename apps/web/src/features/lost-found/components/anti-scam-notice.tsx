/**
 * Aviso anti-estafa. En Colombia hay extorsiones a familias que publican su
 * teléfono o una recompensa ("tengo a tu perro, consígname por Nequi"). Va en
 * la ficha, junto al contacto y en el formulario de publicar.
 */
export function AntiScamNotice({ compact = false }: { compact?: boolean }) {
  return (
    <aside
      data-testid="anti-scam-notice"
      className="rounded-2xl border-2 border-brand-gold/60 bg-brand-gold/10 p-4 text-sm"
    >
      <p className="font-bold">Cuídate de las estafas</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Nunca pagues ni consignes dinero antes de ver al animal en persona.</li>
        <li>Nunca compartas códigos que te lleguen por mensaje de texto.</li>
        {!compact && (
          <>
            <li>
              Pide que te describan la señal particular que no está en el aviso. Si no la saben,
              desconfía.
            </li>
            <li>Encuéntrate en un lugar público y con alguien de confianza.</li>
          </>
        )}
        <li>
          Si te amenazan o te piden dinero, llama gratis al <strong>Gaula, línea 165</strong>, y
          reporta el aviso.
        </li>
      </ul>
    </aside>
  );
}
