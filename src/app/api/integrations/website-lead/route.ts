import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { websiteLeadSchema, type WebsiteLeadResponse } from '@/lib/schemas/website-lead';
import { saveWebsiteLead } from '@/lib/leads/website-lead';
import { queueWebsiteLeadSync } from '@/lib/crm/schedule';
import { bearerMatches } from '@/lib/http/bearer';
import { readJsonBody } from '@/lib/http/body';
import {
  IDEMPOTENCY_HEADER,
  IdempotencyInFlightError,
  IdempotencyKeyReusedError,
  withIdempotency,
} from '@/lib/idempotency/idempotency';

/**
 * POST /api/integrations/website-lead
 *
 * Leads from the ampere-electric.com forms (the popup, Contact Us), forwarded
 * by Zoho Flow with `form` set. Each is saved as a lead and sent to Greaves'
 * CRM now, the same way the booking page's own leads go: see
 * lib/leads/website-lead.ts and docs/greaves-crm/README.md ("Website-form
 * leads").
 *
 * Server to server only: `Authorization: Bearer WEBSITE_LEAD_TOKEN`. Unset
 * means the endpoint is closed. No browser ever calls it, so it has no CORS
 * and no per-address limit; the token is the limit.
 *
 * Answers:
 *   201 { leadId, form, status: "saved",            crm: "queued" | "not_sent" }
 *   200 { leadId, form, status: "recent_duplicate", crm: "already_queued" }
 *   401 bad or missing token
 *   422 invalid name, mobile or pincode (field names only, never values)
 *
 * Never logs the phone number, in any branch.
 */

export const dynamic = 'force-dynamic';
/** The CRM send runs after the response, inside this. See lib/crm/schedule.ts. */
export const maxDuration = 60;

const ROUTE = 'POST /api/integrations/website-lead';
/** Contact Us carries a free-text message; still a few KB at most. */
const BODY_MAX_BYTES = 32 * 1024;

export async function POST(request: NextRequest) {
  if (!bearerMatches(request.headers.get('authorization'), process.env.WEBSITE_LEAD_TOKEN)) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const json = await readJsonBody(request, { maxBytes: BODY_MAX_BYTES });
  if (!json.ok) return json.response;

  const parsed = websiteLeadSchema.safeParse(json.value);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')).filter(Boolean))];
    return NextResponse.json({ error: 'validation_failed', fields }, { status: 422 });
  }
  const input = parsed.data;

  try {
    const { statusCode, body } = await withIdempotency<WebsiteLeadResponse>(prisma, {
      key: request.headers.get(IDEMPOTENCY_HEADER),
      route: ROUTE,
      body: input,
      handler: async () => {
        const saved = await saveWebsiteLead(prisma, input);
        if (!saved.created) {
          return {
            statusCode: 200,
            body: { leadId: saved.leadId, form: input.form, status: 'recent_duplicate', crm: 'already_queued' },
          };
        }
        const queued = await queueWebsiteLeadSync(saved.leadId);
        return {
          statusCode: 201,
          body: { leadId: saved.leadId, form: input.form, status: 'saved', crm: queued ? 'queued' : 'not_sent' },
        };
      },
    });
    return NextResponse.json(body, { status: statusCode, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof IdempotencyKeyReusedError) {
      return NextResponse.json({ error: 'idempotency_key_reused', message: error.message }, { status: 422 });
    }
    if (error instanceof IdempotencyInFlightError) {
      return NextResponse.json({ error: 'request_in_flight', message: error.message }, { status: 409 });
    }
    // Opaque on purpose: the request body holds a phone number.
    console.error(`[${ROUTE}] failed to save website lead`, {
      form: input.form,
      name: error instanceof Error ? error.name : 'unknown',
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'internal_error' }, { status: 500 });
  }
}
