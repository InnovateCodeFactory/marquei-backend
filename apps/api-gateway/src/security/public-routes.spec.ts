import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'dist') return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const controllers = () =>
  walk(join(ROOT, 'apps')).filter(
    (f) => f.endsWith('.controller.ts') && !f.endsWith('.spec.ts'),
  );

/** Rotas públicas do login social: lista fechada, cada uma com motivo escrito. */
const SOCIAL_PUBLIC_ROUTES = [
  "@Get('providers')",
  "@Post('challenge')",
  "@Post('login')",
  "@Post('link/confirm')",
];

describe('rotas públicas do login social (lista fechada)', () => {
  const file = controllers().find((f) =>
    f.endsWith('client/auth/social/social-auth.controller.ts'),
  )!;
  const src = readFileSync(file, 'utf8');

  it('encontra o controller', () => {
    expect(file).toBeDefined();
  });

  it('só as rotas esperadas são públicas, todas com motivo', () => {
    const blocks = src.split(/\n\s*@(?=Get|Post)/).slice(1);
    const publicBlocks = blocks.filter((b) => /@IsPublic\(/.test(b));
    expect(publicBlocks).toHaveLength(SOCIAL_PUBLIC_ROUTES.length);
    for (const route of SOCIAL_PUBLIC_ROUTES) {
      const block = blocks.find((b) => `@${b}`.startsWith(route));
      expect(block).toBeDefined();
      // @IsPublic( 'motivo' ) com texto, nunca vazio
      expect(block).toMatch(/@IsPublic\(\s*['"`][^'"`]{15,}['"`]\s*,?\s*\)/);
    }
  });

  it('as rotas de telefone exigem sessão', () => {
    for (const route of ["@Post('phone/request')", "@Post('complete-phone')"]) {
      const block = src
        .split(/\n\s*@(?=Get|Post)/)
        .slice(1)
        .find((b) => `@${b}`.startsWith(route));
      expect(block).toBeDefined();
      expect(block).not.toMatch(/@IsPublic/);
    }
  });
});

describe('@IsPublic sem motivo (catraca)', () => {
  // Baseline de 2026-12-18. Rota pública nova precisa de motivo escrito; o número
  // só pode cair. Ao remover ou justificar uma rota antiga, baixe o teto.
  const BASELINE = 56;

  it('não cresce', () => {
    const files = controllers();
    expect(files.length).toBeGreaterThan(10);
    const count = files
      .map(
        (f) => (readFileSync(f, 'utf8').match(/@IsPublic\(\)/g) ?? []).length,
      )
      .reduce((a, b) => a + b, 0);
    expect(count).toBeLessThanOrEqual(BASELINE);
  });
});
