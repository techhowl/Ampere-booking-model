import type { AttributionInput } from '@/lib/schemas/lead';
import type { WebsiteLeadForm } from '@/lib/schemas/website-lead';

/**
 * The pure half of website-form leads (lib/leads/website-lead.ts): what each
 * form's leads are called and what the CRM is told about them. No database
 * here, so it is unit tested alone.
 *
 * Ampere's decisions (December 2026), as they appear in Greaves' CRM:
 *
 *   form        utm_source  utm_medium                 utm_layout (Greaves' "page identifier")
 *   popup       Website     pop-up                     popup_<page>, e.g. popup_reo-vyb
 *   contact_us  Website     website contact us page    contact_us
 */
export interface WebsiteFormSettings {
  /** leads.src */
  src: string;
  utmSource: string;
  utmMedium: string;
  /**
   * Consent rows carry the form's own notice version: the visitor consented
   * to that form's wording, not to this page's notice.
   */
  noticeVersion: string;
  layout: (source: string | null | undefined) => string;
}

export const WEBSITE_FORMS: Record<WebsiteLeadForm, WebsiteFormSettings> = {
  popup: {
    src: 'popup',
    utmSource: 'Website',
    utmMedium: 'pop-up',
    noticeVersion: 'popup-v1',
    layout: (source) => `popup_${pageSlug(source)}`,
  },
  contact_us: {
    src: 'contact_us',
    utmSource: 'Website',
    utmMedium: 'website contact us page',
    noticeVersion: 'contact-us-v1',
    layout: () => 'contact_us',
  },
};

/**
 * The same number from the same form again within this window is the same
 * enquiry: a double submit, or Zoho Flow re-running a failed execution. It gets
 * the first lead's id back instead of a second lead.
 */
export const WEBSITE_LEAD_REPEAT_WINDOW_MS = 10 * 60_000;

const BASE = 'https://ampere-electric.com';
const MAX_VALUE = 255;

/** "/reo-vyb?utm_source=" -> "reo-vyb". "/" or nothing -> "home". */
export function pageSlug(source: string | null | undefined): string {
  let path = '';
  try {
    path = new URL(source || '/', BASE).pathname;
  } catch {
    path = (source ?? '').split(/[?#]/)[0] ?? '';
  }
  // The URL parser percent-encodes ("%20", "%3C"); tidy the readable form.
  try {
    path = decodeURIComponent(path);
  } catch {
    // A broken escape: tidy it as it is.
  }
  const slug = path
    .toLowerCase()
    .split('/')
    .filter(Boolean)
    .join('-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return slug || 'home';
}

/**
 * The attribution saved on a website-form lead.
 *
 * `utm` is what the CRM receives (lib/crm/payload.ts sends the utm_* keys
 * found here). The ad's own utm_source / utm_medium, when `source` still has
 * them, are kept in `sourceRaw` instead: the CRM fields carry Ampere's fixed
 * values for the form.
 */
export function websiteLeadAttribution(
  form: WebsiteLeadForm,
  source: string | null | undefined,
  extra: { submittedAt?: string | null; department?: string | null } = {},
): AttributionInput {
  const settings = WEBSITE_FORMS[form];

  let params: URLSearchParams | null = null;
  try {
    params = new URL(source || '/', BASE).searchParams;
  } catch {
    params = null;
  }
  const param = (key: string): string | null => {
    const value = params?.get(key)?.trim();
    return value ? value.slice(0, MAX_VALUE) : null;
  };

  const utm: Record<string, string> = {
    utm_source: settings.utmSource,
    utm_medium: settings.utmMedium,
    utm_layout: settings.layout(source),
  };
  for (const key of ['utm_campaign', 'utm_content', 'utm_term'] as const) {
    const value = param(key);
    if (value) utm[key] = value;
  }

  const sourceRaw: Record<string, string> = {
    form,
    form_source: (source ?? '').slice(0, MAX_VALUE),
  };
  for (const key of ['utm_source', 'utm_medium'] as const) {
    const value = param(key);
    if (value) sourceRaw[`ad_${key}`] = value;
  }
  if (extra.submittedAt) sourceRaw.form_submitted_at = extra.submittedAt.slice(0, 64);
  if (extra.department) sourceRaw.department = extra.department.slice(0, 64);

  return {
    src: settings.src,
    utm,
    sourceRaw,
    gclid: param('gclid'),
    fbclid: param('fbclid'),
  };
}
