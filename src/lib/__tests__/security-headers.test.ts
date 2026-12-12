import { describe, expect, it } from "vitest";
import { buildSecurityHeaders, type SecurityHeader } from "../security-headers";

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

describe("buildSecurityHeaders", () => {
  const production = buildSecurityHeaders({ nodeEnv: "production" });
  const csp = findHeader(production, "Content-Security-Policy") ?? "";
  const directives = cspDirectives(csp);

  it("sets a Content-Security-Policy with the restrictive baseline", () => {
    expect(directives.get("default-src")).toBe("'self'");
    expect(directives.get("connect-src")).toBe("'self'");
    expect(directives.get("object-src")).toBe("'none'");
    expect(directives.get("base-uri")).toBe("'self'");
    expect(directives.get("form-action")).toBe("'self'");
    expect(directives.get("frame-ancestors")).toBe("'none'");
  });

  it("allows only self and data/blob where the app needs them", () => {
    expect(directives.get("img-src")).toBe("'self' data: blob:");
    expect(directives.get("font-src")).toBe("'self' data:");
    expect(directives.get("style-src")).toBe("'self' 'unsafe-inline'");
  });

  it("allows inline scripts (Next hydration) but not eval in production", () => {
    const scriptSrc = directives.get("script-src") ?? "";
    expect(scriptSrc).toBe("'self' 'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc).not.toContain("*");
  });

  it("adds 'unsafe-eval' to script-src only in development", () => {
    const dev = buildSecurityHeaders({ nodeEnv: "development" });
    const devCsp = cspDirectives(
      findHeader(dev, "Content-Security-Policy") ?? "",
    );
    expect(devCsp.get("script-src")).toBe(
      "'self' 'unsafe-inline' 'unsafe-eval'",
    );
  });

  it("never allows wildcard or third-party sources", () => {
    expect(csp).not.toContain("*");
    expect(csp).not.toContain("http:");
    expect(csp).not.toContain("https:");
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
