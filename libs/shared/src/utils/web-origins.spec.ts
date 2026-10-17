import { isAllowedWebOrigin, parseAllowedWebOrigins } from './web-origins';

describe('web-origins', () => {
  const allowed = parseAllowedWebOrigins(
    ' https://sistema.marquei.app.br , marquei.app.br,http://localhost:5173 ',
  );

  it('aceita entradas com e sem esquema', () => {
    expect(isAllowedWebOrigin('https://sistema.marquei.app.br', allowed)).toBe(
      true,
    );
    expect(isAllowedWebOrigin('https://marquei.app.br', allowed)).toBe(true);
    expect(isAllowedWebOrigin('http://localhost:5173', allowed)).toBe(true);
  });

  it('aceita por host mesmo com esquema diferente (igual ao CORS)', () => {
    expect(isAllowedWebOrigin('http://sistema.marquei.app.br', allowed)).toBe(
      true,
    );
  });

  it('rejeita terceiros, subdominios nao listados e valores invalidos', () => {
    expect(isAllowedWebOrigin('https://evil.example', allowed)).toBe(false);
    expect(isAllowedWebOrigin('https://x.marquei.app.br', allowed)).toBe(false);
    expect(isAllowedWebOrigin('not a url', allowed)).toBe(false);
    expect(isAllowedWebOrigin(undefined, allowed)).toBe(false);
  });

  it('lista vazia nao tem origens', () => {
    expect(parseAllowedWebOrigins('').origins.size).toBe(0);
    expect(parseAllowedWebOrigins(undefined).origins.size).toBe(0);
  });
});
