import { z } from 'zod';
import { isValidPhone, isValidPincode } from '@/lib/phone-format';
import { PHONE_INVALID_MESSAGE, PINCODE_INVALID_MESSAGE } from '@/lib/schemas/lead';

/**
 * A lead from one of the ampere-electric.com forms, as Zoho Flow forwards it.
 * The main site is not this codebase; each form posts to its own Zoho flow,
 * and the flow forwards the payload here with `form` added:
 *
 *   popup       "Popup Flow - Prod":  { name, phone, email, pincode, source, submittedAt }
 *               `source` is the page path and query, cut by the popup to 20
 *               characters ("/reo-vyb?utm_source=").
 *   contact_us  "Contact us - Prod":  { name, phone, email, department, inquiry, source, submittedAt }
 *               In December 2026 this form has NO pincode field. Greaves'
 *               CRM refuses a lead without one, so contact-us leads come
 *               through only once the main site adds it.
 *
 * Lenient on the name, strict on what the CRM matches on. The visitor has
 * already been told their enquiry was received, so refusing a lead over a long
 * or one-letter name would lose it; a bad mobile or pincode, though, is a lead
 * nobody can call or route, and the CRM refuses it anyway.
 */

export const WEBSITE_LEAD_FORMS = ['popup', 'contact_us'] as const;
export type WebsiteLeadForm = (typeof WEBSITE_LEAD_FORMS)[number];

export const websiteLeadSchema = z.object({
  /** Which form. Optional for the popup flow, which was wired first. */
  form: z.enum(WEBSITE_LEAD_FORMS).default('popup'),

  name: z
    .string()
    .transform((value) => value.replace(/\s+/g, ' ').trim().slice(0, 80))
    .refine((value) => value.length > 0, 'A name is required'),

  phone: z.string().trim().refine(isValidPhone, PHONE_INVALID_MESSAGE),

  pincode: z.string().trim().refine(isValidPincode, PINCODE_INVALID_MESSAGE),

  /** Where the form was: the popup's page path and query, or "contact-page". Attribution only. */
  source: z.string().max(2048).nullable().optional(),

  /** When the form was submitted, as the site sent it. Kept as given. */
  submittedAt: z.string().max(64).nullable().optional(),

  /** Contact Us: general-enquiry, dealership, others. Kept, not sent to the CRM. */
  department: z.string().max(64).nullable().optional(),

  /**
   * Accepted so Zoho Flow can forward a payload whole, but neither stored nor
   * sent on: the leads table has no column for them, and Greaves' Create Lead
   * function is not known to take an email or a message. Free text from a
   * visitor is personal data we have no use for here.
   */
  email: z.string().max(254).nullable().optional(),
  inquiry: z.string().max(5000).nullable().optional(),
});

export type WebsiteLeadInput = z.infer<typeof websiteLeadSchema>;

/** What the intake route answers Zoho Flow. Never the phone number. */
export interface WebsiteLeadResponse {
  leadId: string;
  form: WebsiteLeadForm;
  /** `saved`: a new lead. `recent_duplicate`: the same number from the same form in the last 10 minutes. */
  status: 'saved' | 'recent_duplicate';
  /**
   * `queued`: on its way to Greaves' CRM now.
   * `not_sent`: saved here only. With the OTP on, unverified numbers never go
   * to the CRM, and website-form numbers are never verified.
   * `already_queued`: the earlier copy of this lead is already on its way.
   */
  crm: 'queued' | 'not_sent' | 'already_queued';
}
