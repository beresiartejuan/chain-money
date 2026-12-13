import { describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
  generateNonce,
  type SecurityHeader,
} from "../security-headers";

function findHeader(
  headers: readonly SecurityHeader[],
  key: string,
): string | undefined {
  return headers.find((header) => header.key === key)?.value;
}

function cspDirectives(csp: string): Map<string, string> {
  const directives = new Map<string, string>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (trimmed === "") {
      continue;
    }
    const [name, ...values] = trimmed.split(/\s+/);
    if (name !== undefined) {
      directives.set(name, values.join(" "));
    }
  }
  return directives;
}

const NONCE = "dGVzdC1ub25jZQ==";

describe("buildContentSecurityPolicy", () => {
  const csp = buildContentSecurityPolicy({
    nonce: NONCE,
    isDevelopment: false,
  });
  const directives = cspDirectives(csp);

  it("sets the restrictive baseline", () => {
    expect(directives.get("default-src")).toBe("'self'");
    expect(directives.get("connect-src")).toBe("'self'");
    expect(directives.get("object-src")).toBe("'none'");
    expect(directives.get("base-uri")).toBe("'self'");
    expect(directives.get("form-action")).toBe("'self'");
    expect(directives.get("frame-ancestors")).toBe("'none'");
    expect(directives.get("img-src")).toBe("'self' data: blob:");
    expect(directives.get("font-src")).toBe("'self' data:");
  });

  it("uses a nonce with strict-dynamic and no unsafe-inline in script-src", () => {
    const scriptSrc = directives.get("script-src") ?? "";
    expect(scriptSrc).toBe(`'self' 'nonce-${NONCE}' 'strict-dynamic'`);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it("keeps unsafe-inline only for styles", () => {
    expect(directives.get("style-src")).toBe("'self' 'unsafe-inline'");
  });

  it("adds 'unsafe-eval' to script-src only in development", () => {
    const dev = cspDirectives(
      buildContentSecurityPolicy({ nonce: NONCE, isDevelopment: true }),
    );
    expect(dev.get("script-src")).toBe(
      `'self' 'nonce-${NONCE}' 'strict-dynamic' 'unsafe-eval'`,
    );
  });

  it("never allows wildcard or third-party sources", () => {
    expect(csp).not.toContain("*");
    expect(csp).not.toContain("http:");
    expect(csp).not.toContain("https:");
  });
});

describe("generateNonce", () => {
  it("returns a unique base64 value per call", () => {
    const first = generateNonce();
    const second = generateNonce();
    expect(first).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(first).not.toBe(second);
  });
});

describe("API_CONTENT_SECURITY_POLICY", () => {
  it("loads nothing and forbids framing", () => {
    expect(API_CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
  });
});

describe("buildSecurityHeaders", () => {
  const production = buildSecurityHeaders({ nodeEnv: "production" });

  it("leaves the page CSP to the proxy (it needs a per-request nonce)", () => {
    expect(findHeader(production, "Content-Security-Policy")).toBeUndefined();
  });
  it("sets the clickjacking, MIME, referrer and permissions headers", () => {
    expect(findHeader(production, "X-Frame-Options")).toBe("DENY");
    expect(findHeader(production, "X-Content-Type-Options")).toBe("nosniff");
    expect(findHeader(production, "Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(findHeader(production, "Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
  });

  it("sends HSTS only in production", () => {
    const hsts = findHeader(production, "Strict-Transport-Security");
    expect(hsts).toBe("max-age=31536000; includeSubDomains");

    for (const nodeEnv of ["development", "test", undefined]) {
      const headers = buildSecurityHeaders({ nodeEnv });
      expect(findHeader(headers, "Strict-Transport-Security")).toBeUndefined();
    }
  });

  it("does not repeat any header key", () => {
    const keys = production.map((header) => header.key.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });
});
