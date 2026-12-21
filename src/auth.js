import { createRemoteJWKSet, jwtVerify } from "jose";

/**
 * Auth is done at the edge by Cloudflare Access (Google sign-in).
 * Access adds a signed JWT in `Cf-Access-Jwt-Assertion`. We verify it,
 * so a request that skips the tunnel can't fake an identity.
 *
 * AUTH_MODE=access  -> verify the Access JWT (production)
 * AUTH_MODE=dev     -> trust DEV_USER_EMAIL (local only)
 */
export function makeAuth(env) {
  const mode = env.AUTH_MODE || "access";
  const allowed = new Set(
    (env.ALLOWED_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  let jwks = null;
  if (mode === "access") {
    if (!env.CF_ACCESS_TEAM_DOMAIN || !env.CF_ACCESS_AUD) {
      throw new Error("AUTH_MODE=access needs CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD");
    }
    const team = env.CF_ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, "").replace(/\/$/, "");
    jwks = createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`));
    env.__issuer = `https://${team}`;
  }

  async function identify(req) {
    let email;
    if (mode === "dev") {
      email = (env.DEV_USER_EMAIL || "dev@example.com").toLowerCase();
    } else {
      const token = req.headers["cf-access-jwt-assertion"];
      if (!token) return null;
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer: env.__issuer,
          audience: env.CF_ACCESS_AUD,
        });
        email = String(payload.email || "").toLowerCase();
      } catch {
        return null;
      }
    }
    if (!email) return null;
    if (allowed.size && !allowed.has(email)) return { email, denied: true };
    return { email };
  }

  return { identify, allowed, mode };
}
