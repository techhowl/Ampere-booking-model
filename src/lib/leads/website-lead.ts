import type { PrismaClient } from '@prisma/client';
import { normalisePhone } from '@/lib/phone-format';
import { hashPhone } from '@/lib/crypto/phone';
import type { WebsiteLeadInput } from '@/lib/schemas/website-lead';
import { saveLead } from './save-lead';
import { WEBSITE_FORMS, WEBSITE_LEAD_REPEAT_WINDOW_MS, websiteLeadAttribution } from './website-lead-attribution';

/**
 * Leads from the ampere-electric.com forms: the popup and Contact Us.
 *
 * Those forms belong to the main site, which this codebase does not control.
 * Each posts to its own Zoho flow; the flow forwards each submission here, and
 * from here the lead goes to Greaves' CRM on exactly the road the booking
 * page's own leads take (lib/crm/jobs.ts): same function, same retries, same
 * duplicate handling. Nobody else needs Greaves' credentials.
 *
 * What the CRM is told about each form is decided in
 * website-lead-attribution.ts.
 */

export interface SaveWebsiteLeadResult {
  leadId: string;
  /** False when the same number came from the same form in the last 10 minutes. */
  created: boolean;
}

/**
 * Save a website-form lead through saveLead, the one function that writes leads.
 *
 * Always a new lead (there is no browser session to patch), except for a
 * repeat from the same form inside WEBSITE_LEAD_REPEAT_WINDOW_MS. Older repeats
 * are new rows here; the CRM itself refuses a second lead for the same mobile
 * and names the first, which the CRM job records.
 *
 * Consent: the visitor submitted an enquiry, so they may be contacted about
 * it (transactional). Neither form asks about marketing, so that is recorded
 * as not given.
 *
 * Never logs the phone number.
 */
export async function saveWebsiteLead(
  prisma: PrismaClient,
  input: WebsiteLeadInput,
  now: Date = new Date(),
): Promise<SaveWebsiteLeadResult> {
  const e164 = normalisePhone(input.phone);
  if (!e164) throw new Error('saveWebsiteLead received a phone number that does not normalise');

  const settings = WEBSITE_FORMS[input.form];

  const recent = await prisma.lead.findFirst({
    where: {
      phoneHash: hashPhone(e164),
      src: settings.src,
      createdAt: { gte: new Date(now.getTime() - WEBSITE_LEAD_REPEAT_WINDOW_MS) },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (recent) return { leadId: recent.id, created: false };

  const { response } = await saveLead(
    prisma,
    {
      name: input.name,
      phone: input.phone,
      pincode: input.pincode,
      consent: { transactional: true, marketing: false },
      intent: 'undecided',
      attribution: websiteLeadAttribution(input.form, input.source, {
        submittedAt: input.submittedAt,
        department: input.department,
      }),
    },
    {
      existingLeadId: null,
      ip: null,
      userAgent: `zoho-flow:${input.form}`,
      noticeVersion: settings.noticeVersion,
    },
  );
  return { leadId: response.leadId, created: true };
}
