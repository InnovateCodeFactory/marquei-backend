import { EnvSchemaType } from '@app/shared/environment';
import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

type Input = {
  street?: string;
  number?: string;
  city?: string;
  uf?: string;
  zipCode?: string;
};

type MapboxContext = { id?: string; short_code?: string; text?: string };
type MapboxFeature = {
  center: [number, number];
  context?: MapboxContext[];
};

const GEOCODE_TIMEOUT_MS = 5000;

@Injectable()
export class GeocodeAddressUseCase {
  private readonly logger = new Logger(GeocodeAddressUseCase.name);
  private readonly token: string;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService<EnvSchemaType>,
  ) {
    this.token = this.config.getOrThrow('MAPBOX_ACCESS_TOKEN');
  }

  async execute({ street, number, city, uf, zipCode }: Input) {
    const _city = city?.trim() || 'Brasília';
    const _uf = uf?.trim() || 'DF';
    const parts = [
      street,
      number,
      _city && `${_city} - ${_uf}`,
      zipCode,
      'Brasil',
    ]
      .filter(Boolean)
      .join(', ');

    if (!parts.length) {
      throw new BadRequestException(
        'Endereço insuficiente para geocodificação',
      );
    }

    const query = encodeURIComponent(parts);
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${query}.json?access_token=${this.token}`;

    const { data } = await firstValueFrom(this.http.get(url));

    if (!data?.features?.length) {
      throw new BadRequestException('Localização não encontrada');
    }

    const [longitude, latitude] = data.features[0].center as [number, number];

    return { latitude, longitude };
  }

  /**
   * Geocodificação usada na criação de conta quando o app não envia o pino.
   * Diferente de `execute`: sem fallback Brasília/DF, restrita ao Brasil, com
   * timeout, e só aceita resultado com UF confirmada e igual à digitada.
   * Endereço não localizado = 400 ADDRESS_NOT_FOUND (o app volta ao passo
   * Endereço); provedor indisponível = 503 GEOCODER_UNAVAILABLE (tentar de
   * novo, sem mexer no endereço). Nunca devolve coordenada nula.
   */
  async executeForAccount({
    street,
    number,
    city,
    uf,
    zipCode,
  }: Required<Pick<Input, 'street' | 'number' | 'city' | 'uf' | 'zipCode'>>) {
    const notFound = new BadRequestException({
      statusCode: 400,
      code: 'ADDRESS_NOT_FOUND',
      message: 'Não localizamos o endereço. Confira o CEP e o número.',
      error: 'Bad Request',
    });

    const parts = [street, number, `${city} - ${uf}`, zipCode, 'Brasil']
      .filter(Boolean)
      .join(', ');

    // Provedor fora do ar/mal configurado não é culpa do endereço digitado:
    // código próprio para o app não mandar o usuário "corrigir" um CEP válido.
    const unavailable = new ServiceUnavailableException({
      statusCode: 503,
      code: 'GEOCODER_UNAVAILABLE',
      message:
        'Não conseguimos localizar o endereço agora. Tente novamente em instantes.',
      error: 'Service Unavailable',
    });

    let features: MapboxFeature[] = [];
    try {
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(parts)}.json`;
      const { data } = await firstValueFrom(
        this.http.get(url, {
          params: {
            access_token: this.token,
            country: 'br',
            // Do mais preciso ao mais genérico (endereço > CEP > bairro > município):
            // o Mapbox devolve o melhor que achar. Nunca região/país, e a UF é
            // conferida abaixo. Cadastro não pode travar por endereço que o ViaCEP achou.
            types: 'address,poi,postcode,neighborhood,locality,place',
            // Vários candidatos: o primeiro do ranking pode ser de outra UF
            // (ex.: um município homônimo) e o certo vir logo atrás.
            limit: 5,
          },
          // `timeout` do axios não cobre o corpo em partes: o sinal limita o total.
          signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
          timeout: GEOCODE_TIMEOUT_MS,
        }),
      );
      features = Array.isArray(data?.features) ? data.features : [];
    } catch (error) {
      // Não logar a URL (carrega o token) nem o endereço (PII).
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      const message = `Falha ao geocodificar no cadastro: status=${status ?? 'n/a'} ${(error as Error)?.message}`;
      // 401/403 = token/config quebrado (infra), não endereço ruim: alerta alto.
      if (status === 401 || status === 403) this.logger.error(message);
      else this.logger.warn(message);
      // Consulta inválida/sem resultado = endereço; o resto (401/403/429/5xx,
      // timeout, rede) = provedor indisponível.
      throw status === 400 || status === 404 || status === 422
        ? notFound
        : unavailable;
    }

    const targetUf = uf.trim().toUpperCase();
    // Primeiro candidato com coordenadas válidas E UF confirmada pelo Mapbox
    // (BR-SP) e igual à digitada: sem confirmação, o pino pode ser de outro estado.
    const match = features.find((feature) => {
      const c = feature?.center;
      if (
        !Array.isArray(c) ||
        !Number.isFinite(c[0]) ||
        !Number.isFinite(c[1])
      ) {
        return false;
      }
      const region = feature.context?.find((ctx) =>
        ctx.id?.startsWith('region.'),
      );
      const regionUf = region?.short_code?.split('-')[1]?.toUpperCase();
      return !!regionUf && regionUf === targetUf;
    });
    if (!match) throw notFound;

    const center = match.center;
    const [longitude, latitude] = center;
    return { latitude, longitude };
  }
}
