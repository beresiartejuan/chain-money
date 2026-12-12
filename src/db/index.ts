import "server-only";
import { drizzle } from "drizzle-orm/libsql";
import { env } from "@/lib/env";

/**
 * Cliente Drizzle (libSQL) del servidor. Las credenciales salen de `env`
 * (validado con zod en `@/lib/env`); Next carga `.env*` por su cuenta, así
 * que acá no hace falta `dotenv` (solo lo usa `drizzle.config.ts`, que corre
 * fuera de Next).
 */
export const db = drizzle({
  connection: {
    url: env.tursoDatabaseUrl,
    authToken: env.tursoAuthToken,
  },
});
