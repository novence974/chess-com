/**
 * Verifies Supabase Auth access tokens (JWTs) without any Supabase library.
 *
 * Supabase signs tokens either with the project's asymmetric signing keys (ES256 or RS256,
 * public keys at <project>/auth/v1/.well-known/jwks.json) or, on older projects, with the shared
 * legacy JWT secret (HS256). Both are supported; asymmetric keys need only the project URL.
 *
 * A token is accepted only if its signature is valid, it has not expired, its audience is
 * "authenticated" and, when the project URL is known, its issuer is that project.
 */
import { createHmac, createPublicKey, timingSafeEqual, verify as verifySig, type JsonWebKey, type KeyObject } from 'node:crypto';

export interface AuthIdentity { sub: string; email?: string }

export interface VerifierOptions {
  /** Project URL, e.g. https://abcd.supabase.co (enables JWKS and the issuer check). */
  url?: string;
  /** Legacy HS256 JWT secret. */
  jwtSecret?: string;
  now?: () => number;
  /** For tests: where to get the JWKS from (default: fetch from the project). */
  fetchJwks?: () => Promise<{ keys: (JsonWebKey & { kid?: string; alg?: string })[] }>;
}

const b64 = (s: string) => Buffer.from(s, 'base64url');
const JWKS_TTL_MS = 10 * 60_000;

export class SupabaseVerifier {
  private keys = new Map<string, KeyObject>();
  private keysAt = 0;
  private loading: Promise<void> | null = null;
  private readonly now: () => number;
  private readonly issuer?: string;

  private readonly o: VerifierOptions;
  constructor(o: VerifierOptions) {
    this.o = o;
    this.now = o.now ?? (() => Date.now());
    if (o.url) this.issuer = `${o.url.replace(/\/+$/, '')}/auth/v1`;
  }

  get enabled(): boolean { return !!(this.o.url || this.o.jwtSecret); }

  /** The identity in a valid token, or null. Never throws. */
  async verify(token: string): Promise<AuthIdentity | null> {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const [h64, p64, s64] = parts as [string, string, string];
      const header = JSON.parse(b64(h64).toString('utf8')) as { alg?: string; kid?: string };
      const payload = JSON.parse(b64(p64).toString('utf8')) as Record<string, unknown>;
      const signed = Buffer.from(`${h64}.${p64}`);
      const sig = b64(s64);
      if (!(await this.checkSignature(header, signed, sig))) return null;
      return this.checkClaims(payload);
    } catch { return null; }
  }

  private async checkSignature(h: { alg?: string; kid?: string }, data: Buffer, sig: Buffer): Promise<boolean> {
    if (h.alg === 'HS256') {
      if (!this.o.jwtSecret) return false;
      const want = createHmac('sha256', this.o.jwtSecret).update(data).digest();
      return want.length === sig.length && timingSafeEqual(want, sig);
    }
    if (h.alg !== 'ES256' && h.alg !== 'RS256') return false;
    const key = await this.key(h.kid ?? '');
    if (!key) return false;
    return h.alg === 'ES256'
      ? verifySig('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig)
      : verifySig('sha256', data, key, sig);
  }

  private checkClaims(p: Record<string, unknown>): AuthIdentity | null {
    const nowS = this.now() / 1000;
    if (typeof p.exp !== 'number' || p.exp < nowS - 30) return null;
    if (typeof p.nbf === 'number' && p.nbf > nowS + 30) return null;
    const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
    if (!aud.includes('authenticated')) return null;
    if (this.issuer && p.iss !== this.issuer) return null;
    if (typeof p.sub !== 'string' || !p.sub) return null;
    return { sub: p.sub, ...(typeof p.email === 'string' ? { email: p.email } : {}) };
  }

  /** Public key by id, refreshing the JWKS when it is stale or the id is unknown (key rotation). */
  private async key(kid: string): Promise<KeyObject | null> {
    const stale = this.now() - this.keysAt > JWKS_TTL_MS;
    if (stale || !this.keys.has(kid)) {
      // An unknown kid refreshes at most once a minute, so bad tokens cannot hammer the project.
      if (stale || this.now() - this.keysAt > 60_000) await this.loadKeys();
    }
    return this.keys.get(kid) ?? null;
  }

  private loadKeys(): Promise<void> {
    this.loading ??= (async () => {
      try {
        const fetchJwks = this.o.fetchJwks ?? (async () => {
          if (!this.issuer) return { keys: [] };
          const r = await fetch(`${this.issuer}/.well-known/jwks.json`);
          if (!r.ok) throw new Error(`jwks ${r.status}`);
          return await r.json() as { keys: (JsonWebKey & { kid?: string })[] };
        });
        const { keys } = await fetchJwks();
        const next = new Map<string, KeyObject>();
        for (const k of keys) {
          if (k.kty !== 'EC' && k.kty !== 'RSA') continue;
          try { next.set(k.kid ?? '', createPublicKey({ key: k, format: 'jwk' })); } catch { /* skip a key we cannot read */ }
        }
        this.keys = next;
      } catch { /* keep the old keys */ }
      this.keysAt = this.now();
    })().finally(() => { this.loading = null; });
    return this.loading;
  }
}
