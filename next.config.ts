import type { NextConfig } from "next";
import {
  API_CONTENT_SECURITY_POLICY,
  buildSecurityHeaders,
} from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // Dev: el preview visual del agente usa 127.0.0.1 (para no chocar con la
  // cookie httpOnly de localhost); sin esto el HMR queda bloqueado por el
  // chequeo cross-origin de Next 16 (no afecta producción).
  allowedDevOrigins: ["127.0.0.1"],
  // Headers de seguridad en todas las respuestas (clickjacking, MIME,
  // referrer, permisos; HSTS solo en producción). La CSP con nonce va en el
  // proxy. Ver src/lib/security-headers.ts.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({ nodeEnv: process.env.NODE_ENV }),
      },
      // La CSP de páginas (con nonce) la pone src/proxy.ts; el proxy no corre
      // en /api, así que ahí va una CSP estática.
      {
        source: "/api/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: API_CONTENT_SECURITY_POLICY,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
