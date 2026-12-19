import { generateKeyPairSync, sign } from 'crypto';
import { Jwk, JwksSource, verifyRs256Jwt } from './jwt-rs256';

const NOW = new Date('2026-12-18T12:00:00Z');
const nowSec = Math.floor(NOW.getTime() / 1000);

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = {
  ...(publicKey.export({ format: 'jwk' }) as object),
  kid: 'k1',
  alg: 'RS256',
} as Jwk;

const jwks: JwksSource = {
  getKey: async (kid) => (kid === 'k1' ? jwk : null),
} as JwksSource;

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function makeJwt(
  claims: Record<string, unknown>,
  opts: { kid?: string; alg?: string; key?: typeof privateKey } = {},
) {
  const head = b64({
    alg: opts.alg ?? 'RS256',
    kid: opts.kid ?? 'k1',
    typ: 'JWT',
  });
  const body = b64(claims);
  const sig = sign(
    'RSA-SHA256',
    Buffer.from(`${head}.${body}`),
    opts.key ?? privateKey,
  );
  return `${head}.${body}.${sig.toString('base64url')}`;
}

const base = {
  iss: 'https://accounts.google.com',
  aud: 'client-1',
  sub: 'sub-1',
  exp: nowSec + 600,
  iat: nowSec - 5,
};
const run = (
  token: string,
  over: Partial<Parameters<typeof verifyRs256Jwt>[0]> = {},
) =>
  verifyRs256Jwt({
    token,
    jwks,
    issuers: ['https://accounts.google.com'],
    audience: 'client-1',
    now: NOW,
    ...over,
  });

describe('verifyRs256Jwt', () => {
  it('aceita token válido', async () => {
    await expect(run(makeJwt(base))).resolves.toMatchObject({ sub: 'sub-1' });
  });
  it('aceita aud em lista', async () => {
    await expect(
      run(makeJwt({ ...base, aud: ['x', 'client-1'] })),
    ).resolves.toBeDefined();
  });
  it('recusa assinatura de outra chave', async () => {
    await expect(run(makeJwt(base, { key: other.privateKey }))).rejects.toThrow(
      /validar a conta/,
    );
  });
  it('recusa algoritmo diferente de RS256 e alg none', async () => {
    await expect(run(makeJwt(base, { alg: 'HS256' }))).rejects.toThrow();
    const none = `${b64({ alg: 'none', kid: 'k1' })}.${b64(base)}.`;
    await expect(run(none)).rejects.toThrow();
  });
  it('recusa kid desconhecido', async () => {
    await expect(run(makeJwt(base, { kid: 'k9' }))).rejects.toThrow();
  });
  it('recusa iss, aud, exp e sub inválidos', async () => {
    await expect(
      run(makeJwt({ ...base, iss: 'https://evil.example' })),
    ).rejects.toThrow();
    await expect(run(makeJwt({ ...base, aud: 'outro' }))).rejects.toThrow();
    await expect(
      run(makeJwt({ ...base, exp: nowSec - 3600 })),
    ).rejects.toThrow();
    await expect(run(makeJwt({ ...base, sub: '' }))).rejects.toThrow();
    await expect(
      run(makeJwt({ ...base, iat: nowSec + 3600 })),
    ).rejects.toThrow();
  });
  it('tolera pequeno desvio de relógio na expiração', async () => {
    await expect(
      run(makeJwt({ ...base, exp: nowSec - 30 })),
    ).resolves.toBeDefined();
  });
  it('lixo no lugar do token', async () => {
    await expect(run('abc')).rejects.toThrow();
    await expect(run('a.b.c')).rejects.toThrow();
  });
  it('payload adulterado com a assinatura original é recusado', async () => {
    const [h, , s] = makeJwt(base).split('.');
    await expect(
      run(`${h}.${b64({ ...base, sub: 'admin' })}.${s}`),
    ).rejects.toThrow();
  });
});
