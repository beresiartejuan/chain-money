"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { FormErrorBanner } from "@/app/(auth)/_components/form-fields";
import {
  AVATAR_SEED_MAX_LENGTH,
  AVATAR_SEED_MESSAGE,
  AVATAR_STYLES,
  type AvatarStyleId,
  avatarDataUri,
  normalizeAvatarSeed,
} from "@/lib/avatar";
import { updateAvatarAction } from "@/server/users/actions";
import { Card, PrimaryButton } from "./ui";

const GENERIC_ERROR = "No se pudo guardar el avatar. Intentá de nuevo.";

/** Texto aleatorio corto para "Sorprendeme" (solo alimenta el PRNG). */
function randomSeed(): string {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Editor del avatar: el usuario no sube imágenes (no hay servidor de
 * archivos), arma el avatar con un texto + un estilo DiceBear. Las vistas
 * previas se generan en el navegador; "Guardar" persiste estilo + texto con
 * `updateAvatarAction` y refresca el header.
 */
export function AvatarEditor({
  initialStyle,
  initialSeed,
}: {
  initialStyle: AvatarStyleId;
  initialSeed: string;
}) {
  const router = useRouter();
  const [style, setStyle] = useState<AvatarStyleId>(initialStyle);
  const [seed, setSeed] = useState(initialSeed);
  const [saved, setSaved] = useState({
    style: initialStyle,
    seed: initialSeed,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  // Las 8 miniaturas se regeneran con cada tecla: `useDeferredValue` evita
  // que el input se sienta lento mientras React recalcula los SVG.
  const previewSeed = useDeferredValue(
    normalizeAvatarSeed(seed) ?? initialSeed,
  );
  const normalized = normalizeAvatarSeed(seed);
  const seedInvalid = normalized === null;
  const dirty =
    normalized !== null && (style !== saved.style || normalized !== saved.seed);

  async function handleSave() {
    if (normalized === null) {
      return;
    }
    setPending(true);
    setError(null);
    setJustSaved(false);
    try {
      const result = await updateAvatarAction({ style, seed: normalized });
      if (result.ok) {
        setSaved({ style: result.avatarStyle, seed: result.avatarSeed });
        setSeed(result.avatarSeed);
        setJustSaved(true);
        router.refresh();
      } else if (result.error.code === "validation") {
        const fields = result.error.fieldErrors;
        setError(fields.seed?.[0] ?? fields.style?.[0] ?? GENERIC_ERROR);
      } else {
        setError(GENERIC_ERROR);
      }
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold text-fg">Avatar</h2>
      <p className="text-sm text-muted">
        Escribí cualquier texto y elegí un estilo: el mismo texto siempre da el
        mismo avatar. No se sube ninguna imagen.
      </p>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        {/* biome-ignore lint/performance/noImgElement: data URI local */}
        <img
          alt="Vista previa de tu avatar"
          className="h-24 w-24 shrink-0 self-center rounded-full border border-accent/30 bg-accent-dim sm:self-start"
          height={96}
          src={avatarDataUri(style, normalized ?? initialSeed, 192)}
          width={96}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm text-muted" htmlFor="avatar-seed">
              Texto del avatar
            </label>
            <div className="flex gap-2">
              <input
                aria-describedby="avatar-seed-help"
                aria-invalid={seedInvalid}
                className="h-10 min-w-0 flex-1 rounded-md border border-line bg-elevated px-3 text-sm text-fg placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                id="avatar-seed"
                maxLength={AVATAR_SEED_MAX_LENGTH * 2}
                onChange={(event) => {
                  setSeed(event.target.value);
                  setJustSaved(false);
                }}
                placeholder="Ej: mi gato"
                type="text"
                value={seed}
              />
              <button
                className="h-10 shrink-0 rounded-md border border-line bg-elevated px-3 text-sm font-medium text-muted transition-colors hover:border-accent/40 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={() => {
                  setSeed(randomSeed());
                  setJustSaved(false);
                }}
                type="button"
              >
                Sorprendeme
              </button>
            </div>
            <p
              className={`text-xs ${seedInvalid ? "text-red-400" : "text-faint"}`}
              id="avatar-seed-help"
            >
              {seedInvalid
                ? AVATAR_SEED_MESSAGE
                : `Hasta ${AVATAR_SEED_MAX_LENGTH} caracteres.`}
            </p>
          </div>
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm text-muted">Estilo</legend>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {AVATAR_STYLES.map((option) => {
            const selected = option.id === style;
            return (
              <label
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border p-1.5 text-center transition-colors focus-within:outline-2 focus-within:outline-accent ${
                  selected
                    ? "border-accent bg-accent-dim"
                    : "border-rowline bg-elevated hover:border-accent/40"
                }`}
                key={option.id}
              >
                <input
                  checked={selected}
                  className="sr-only"
                  name="avatar-style"
                  onChange={() => {
                    setStyle(option.id);
                    setJustSaved(false);
                  }}
                  type="radio"
                  value={option.id}
                />
                {/* biome-ignore lint/performance/noImgElement: data URI local */}
                <img
                  alt=""
                  className="h-12 w-12 rounded-full"
                  height={48}
                  src={avatarDataUri(option.id, previewSeed, 96)}
                  width={48}
                />
                <span className="text-[11px] leading-tight text-muted">
                  {option.label}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {error !== null && <FormErrorBanner>{error}</FormErrorBanner>}

      <div className="flex items-center gap-3">
        <PrimaryButton disabled={!dirty || pending} onClick={handleSave}>
          {pending ? "Guardando…" : "Guardar avatar"}
        </PrimaryButton>
        {justSaved && (
          <output className="text-sm text-accent">Avatar actualizado</output>
        )}
      </div>
    </Card>
  );
}
