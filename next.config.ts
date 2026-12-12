import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // Dev: el preview visual del agente usa 127.0.0.1 (para no chocar con la
  // cookie httpOnly de localhost); sin esto el HMR queda bloqueado por el
  // chequeo cross-origin de Next 16 (no afecta producción).
  allowedDevOrigins: ["127.0.0.1"],
  // Headers de seguridad en todas las respuestas (CSP, clickjacking, MIME,
  // referrer, permisos; HSTS solo en producción). Ver src/lib/security-headers.ts.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({ nodeEnv: process.env.NODE_ENV }),
      },
    ];
  },
};

export default nextConfig;
