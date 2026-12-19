import { createHash, generateKeyPairSync, sign } from 'crypto';
import { Jwk, JwksSource } from '../jwt-rs256';
import {
  AppleJwksIdTokenVerifier,
  appleNonceCandidates,
} from './apple.adapters';
import { GoogleJwksIdTokenVerifier } from './google.adapters';

const NOW = new Date('2026-12-18T12:00:00Z');
const nowSec = Math.floor(NOW.getTime() / 1000);
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const jwk = {
  ...(publicKey.export({ format: 'jwk' }) as object),
  kid: 'k1',
} as Jwk;
const jwks = { getKey: async () => jwk } as unknown as JwksSource;
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: object) => {
  const h = b64({ alg: 'RS256', kid: 'k1' });
  const p = b64(claims);
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
};

describe('GoogleJwksIdTokenVerifier', () => {
  const verifier = new GoogleJwksIdTokenVerifier(jwks);
  const claims = {
    iss: 'https://accounts.google.com',
    aud: 'cid',
    azp: 'cid',
    sub: 'g1',
    exp: nowSec + 300,
    iat: nowSec,
    nonce: 'n1',
    email: 'Ana@Exemplo.com',
    email_verified: true,
    name: 'Ana',
  };
  const run = (c: object) =>
    verifier.verify({
      idToken: jwt(c),
      clientId: 'cid',
      nonce: 'n1',
      now: NOW,
    });

  it('normaliza e-mail e lê email_verified', async () => {
    await expect(run(claims)).resolves.toMatchObject({
      email: 'ana@exemplo.com',
      emailVerified: true,
      subject: 'g1',
    });
  });
  it('email_verified só vale com true estrito (string "false" não passa)', async () => {
    await expect(
      run({ ...claims, email_verified: 'false' }),
    ).resolves.toMatchObject({ emailVerified: false });
    await expect(run({ ...claims, email_verified: 1 })).resolves.toMatchObject({
      emailVerified: false,
    });
    await expect(
      run({ ...claims, email_verified: undefined }),
    ).resolves.toMatchObject({ emailVerified: false });
  });
  it('nonce errado e azp de outro client são recusados', async () => {
    await expect(run({ ...claims, nonce: 'outro' })).rejects.toThrow();
    await expect(run({ ...claims, azp: 'outro-client' })).rejects.toThrow();
    const { nonce: _n, ...semNonce } = claims;
    await expect(run(semNonce)).rejects.toThrow();
  });
});

describe('AppleJwksIdTokenVerifier', () => {
  const verifier = new AppleJwksIdTokenVerifier(jwks);
  const claims = {
    iss: 'https://appleid.apple.com',
    aud: 'com.app',
    sub: 'a1',
    exp: nowSec + 300,
    iat: nowSec,
    nonce: 'raw-nonce',
    email: 'x@privaterelay.appleid.com',
    email_verified: 'true',
    is_private_email: 'true',
  };
  const run = (c: object) =>
    verifier.verify({
      identityToken: jwt(c),
      audience: 'com.app',
      nonce: 'raw-nonce',
      now: NOW,
    });

  it('lê as strings "true" da Apple', async () => {
    await expect(run(claims)).resolves.toMatchObject({
      emailVerified: true,
      isPrivateEmail: true,
      subject: 'a1',
    });
  });
  it('aceita o nonce cru ou o SHA-256 dele, nada além', async () => {
    const hex = createHash('sha256').update('raw-nonce').digest('hex');
    await expect(run({ ...claims, nonce: hex })).resolves.toBeDefined();
    await expect(run({ ...claims, nonce: 'invented' })).rejects.toThrow();
    expect(appleNonceCandidates('raw-nonce')).toHaveLength(3);
  });
  it('audience de outro app é recusada', async () => {
    await expect(run({ ...claims, aud: 'com.outro' })).rejects.toThrow();
  });
});
