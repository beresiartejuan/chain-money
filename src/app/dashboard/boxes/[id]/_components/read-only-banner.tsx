/**
 * T079 — Aviso de solo lectura: reemplaza al formulario "Nuevo movimiento"
 * cuando el usuario no tiene `create:transactions`, para que no parezca que
 * falta algo o que la vista está rota.
 */
export function ReadOnlyBanner() {
  return (
    <section
      aria-label="Permisos de la alcancía"
      className="flex flex-col gap-1 rounded-xl border border-line bg-surface p-5"
    >
      <h2 className="text-lg font-semibold text-fg">Solo lectura</h2>
      <p className="text-sm text-muted">
        Podés ver los movimientos de esta alcancía, pero no registrar nuevos.
        Pedile al dueño que te dé permiso si lo necesitás.
      </p>
    </section>
  );
}
