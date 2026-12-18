import 'dotenv/config';

export type SystemGeneralSettings = {
  contact_email: string | null;
  contact_phone: string | null;
  terms_of_service_url: string | null;
  privacy_policy_url: string | null;
  help_center_url: string | null;
  facebook_url: string | null;
  instagram_url: string | null;
  website_url: string | null;
  website_client_url: string | null;
  website_professional_url: string | null;
  twitter_url: string | null;
  linkedin_url: string | null;
  whatsapp_number: string | null;
  marquei_app_store_url: string | null;
  marquei_play_store_url: string | null;
  marquei_pro_app_store_url: string | null;
  marquei_pro_play_store_url: string | null;
  default_business_image: string | null;
  default_business_cover_image: string | null;
  default_image_avatar: string | null;
  maintenance_mode: boolean;
  maintenance_message: string | null;
  /** Chaves de itens do menu de Perfil do client-app que ficam escondidos (ex.: "customer_plans"). */
  client_profile_hidden_items: string[];
};

function parseGeneralConfig(): Partial<SystemGeneralSettings> {
  const raw = process.env.GENERAL_CONFIG;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed
      ? (parsed as Partial<SystemGeneralSettings>)
      : {};
  } catch {
    return {};
  }
}

const cfg = parseGeneralConfig();

function str(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') return v || null;
  return String(v);
}

function bool(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string')
    return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
  if (typeof v === 'number') return v !== 0;
  return fallback;
}

/** Lista de textos: ignora o que não for texto e repetições, para um valor torto na config nunca derrubar o app. */
export function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const items = v
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
  return Array.from(new Set(items));
}

/**
 * Sem a chave na config, o menu de Perfil esconde Planos: o servidor nunca liga uma feature por esquecimento.
 * Para mostrar, definir `client_profile_hidden_items: []` (ou a lista sem "customer_plans") no GENERAL_CONFIG.
 */
export const DEFAULT_CLIENT_PROFILE_HIDDEN_ITEMS: readonly string[] = [
  'customer_plans',
];

export const systemGeneralSettings: Readonly<SystemGeneralSettings> =
  Object.freeze({
    contact_email: str(cfg.contact_email),
    contact_phone: str(cfg.contact_phone),
    terms_of_service_url: str(cfg.terms_of_service_url),
    privacy_policy_url: str(cfg.privacy_policy_url),
    help_center_url: str(cfg.help_center_url),
    facebook_url: str(cfg.facebook_url),
    website_url: str(cfg.website_url),
    website_client_url: str(cfg.website_client_url),
    website_professional_url: str(cfg.website_professional_url),
    instagram_url: str(cfg.instagram_url),
    twitter_url: str(cfg.twitter_url),
    linkedin_url: str(cfg.linkedin_url),
    whatsapp_number: str(cfg.whatsapp_number),
    marquei_app_store_url: str(cfg.marquei_app_store_url),
    marquei_play_store_url: str(cfg.marquei_play_store_url),
    marquei_pro_app_store_url: str(cfg.marquei_pro_app_store_url),
    marquei_pro_play_store_url: str(cfg.marquei_pro_play_store_url),
    default_business_image: str(cfg.default_business_image),
    default_business_cover_image: str(cfg.default_business_cover_image),
    default_image_avatar: str(cfg.default_image_avatar),
    maintenance_mode: bool(cfg.maintenance_mode, false),
    maintenance_message: str(cfg.maintenance_message),
    client_profile_hidden_items:
      cfg.client_profile_hidden_items === undefined
        ? [...DEFAULT_CLIENT_PROFILE_HIDDEN_ITEMS]
        : strList(cfg.client_profile_hidden_items),
  });

export function getSystemSetting<K extends keyof SystemGeneralSettings>(
  key: K,
): SystemGeneralSettings[K] {
  return systemGeneralSettings[key];
}
