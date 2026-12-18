import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { GeocodeAddressUseCase } from './geocode-address.use-case';

const input = {
  street: 'Rua A',
  number: '10',
  city: 'Campinas',
  uf: 'SP',
  zipCode: '13010000',
};

function build(response: unknown) {
  const http = {
    get: jest
      .fn()
      .mockReturnValue(
        response instanceof Error
          ? throwError(() => response)
          : of({ data: response }),
      ),
  };
  const config = { getOrThrow: jest.fn().mockReturnValue('token-secreto') };
  const useCase = new GeocodeAddressUseCase(http as any, config as any);
  return { useCase, http };
}

const feature = (regionCode?: string) => ({
  features: [
    {
      center: [-47.06, -22.9],
      context: regionCode ? [{ id: 'region.123', short_code: regionCode }] : [],
    },
  ],
});

describe('GeocodeAddressUseCase.executeForAccount', () => {
  it('devolve coordenadas quando a UF confere', async () => {
    const { useCase } = build(feature('BR-SP'));
    await expect(useCase.executeForAccount(input)).resolves.toEqual({
      latitude: -22.9,
      longitude: -47.06,
    });
  });

  it('restringe ao Brasil, a tipos de endereço e define prazo total', async () => {
    const { useCase, http } = build(feature('BR-SP'));
    await useCase.executeForAccount(input);

    const [, config] = http.get.mock.calls[0];
    expect(config.params).toMatchObject({ country: 'br', limit: 5 });
    expect(config.params.types).not.toMatch(/region|country/);
    expect(config.params.types).toContain('place');
    expect(config.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejeita resultado de outra UF', async () => {
    const { useCase } = build(feature('BR-RJ'));
    await expect(useCase.executeForAccount(input)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejeita resposta sem resultado', async () => {
    const { useCase } = build({ features: [] });
    await expect(useCase.executeForAccount(input)).rejects.toMatchObject({
      response: { code: 'ADDRESS_NOT_FOUND' },
    });
  });

  it('rejeita coordenada inválida (nunca devolve NaN)', async () => {
    const { useCase } = build({ features: [{ center: ['x', null] }] });
    await expect(useCase.executeForAccount(input)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejeita resultado sem UF confirmada pelo Mapbox', async () => {
    const { useCase } = build(feature());
    await expect(useCase.executeForAccount(input)).rejects.toMatchObject({
      response: { code: 'ADDRESS_NOT_FOUND' },
    });
  });

  it('timeout/erro de rede vira 503 GEOCODER_UNAVAILABLE sem vazar token', async () => {
    const { useCase } = build(new Error('timeout of 5000ms exceeded'));
    const error = await useCase.executeForAccount(input).catch((e) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify(error.getResponse())).not.toContain('token-secreto');
    expect(error.getResponse()).toMatchObject({ code: 'GEOCODER_UNAVAILABLE' });
  });

  it.each([401, 403, 429, 500])(
    'status %s do provedor vira indisponibilidade, não endereço inválido',
    async (status) => {
      const { useCase } = build(
        Object.assign(new Error('falha'), { response: { status } }),
      );
      await expect(useCase.executeForAccount(input)).rejects.toMatchObject({
        response: { code: 'GEOCODER_UNAVAILABLE' },
      });
    },
  );

  it('status 422 do provedor (consulta inválida) vira endereço não localizado', async () => {
    const { useCase } = build(
      Object.assign(new Error('invalid'), { response: { status: 422 } }),
    );
    await expect(useCase.executeForAccount(input)).rejects.toMatchObject({
      response: { code: 'ADDRESS_NOT_FOUND' },
    });
  });
  it('escolhe o primeiro candidato da UF certa, mesmo que não seja o primeiro do ranking', async () => {
    const { useCase } = build({
      features: [
        {
          center: [-44.0, -19.9],
          context: [{ id: 'region.1', short_code: 'BR-MG' }],
        },
        {
          center: [-47.06, -22.9],
          context: [{ id: 'region.2', short_code: 'BR-SP' }],
        },
      ],
    });

    await expect(useCase.executeForAccount(input)).resolves.toEqual({
      latitude: -22.9,
      longitude: -47.06,
    });
  });
});
