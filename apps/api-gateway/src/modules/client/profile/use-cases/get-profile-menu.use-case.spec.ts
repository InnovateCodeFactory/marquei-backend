import { strList } from '@app/shared/config/system-general-settings';
import { GetProfileMenuUseCase } from './get-profile-menu.use-case';

const settings = { client_profile_hidden_items: ['customer_plans'] };
jest.mock('@app/shared/config/system-general-settings', () => ({
  ...jest.requireActual('@app/shared/config/system-general-settings'),
  get systemGeneralSettings() {
    return settings;
  },
}));

describe('GetProfileMenuUseCase', () => {
  it('devolve os itens escondidos pela config, em uma cópia', async () => {
    const result = await new GetProfileMenuUseCase().execute();
    expect(result).toEqual({ hidden_items: ['customer_plans'] });
    result.hidden_items.push('x');
    expect(settings.client_profile_hidden_items).toEqual(['customer_plans']);
  });

  it('config vazia não esconde nada', async () => {
    settings.client_profile_hidden_items = [];
    expect(await new GetProfileMenuUseCase().execute()).toEqual({
      hidden_items: [],
    });
  });
});

describe('strList (client_profile_hidden_items)', () => {
  it('aceita só texto, sem vazios nem repetidos', () => {
    expect(strList(['a', ' b ', '', 3, null, 'a'])).toEqual(['a', 'b']);
  });
  it('valor torto vira lista vazia', () => {
    expect(strList('customer_plans')).toEqual([]);
    expect(strList(undefined)).toEqual([]);
    expect(strList({ a: 1 })).toEqual([]);
  });
});

describe('client_profile_hidden_items no GENERAL_CONFIG', () => {
  const load = (config: Record<string, unknown>) => {
    const previous = process.env.GENERAL_CONFIG;
    process.env.GENERAL_CONFIG = JSON.stringify(config);
    try {
      let value: string[] = [];
      jest.isolateModules(() => {
        const actual = jest.requireActual<
          typeof import('@app/shared/config/system-general-settings')
        >('@app/shared/config/system-general-settings');
        value = actual.systemGeneralSettings.client_profile_hidden_items;
      });
      return value;
    } finally {
      if (previous === undefined) delete process.env.GENERAL_CONFIG;
      else process.env.GENERAL_CONFIG = previous;
    }
  };

  it('sem a chave, Planos fica escondido (nunca liga por esquecimento)', () => {
    expect(load({})).toEqual(['customer_plans']);
  });

  it('lista vazia na config mostra tudo', () => {
    expect(load({ client_profile_hidden_items: [] })).toEqual([]);
  });

  it('lista explícita vale como está', () => {
    expect(load({ client_profile_hidden_items: ['app_theme'] })).toEqual([
      'app_theme',
    ]);
  });
});
