import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { resetDatabase } from '../../../test/reset-db';

beforeAll(() => {
  process.env.PHONE_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.PHONE_HMAC_SECRET = randomBytes(32).toString('base64');
});

const prisma = new PrismaClient({
  datasources: { db: { url: inject('databaseUrl') } },
});

const { saveWebsiteLead } = await import('./website-lead');
const { WEBSITE_LEAD_REPEAT_WINDOW_MS } = await import('./website-lead-attribution');
const { enqueueLeadSync } = await import('@/lib/crm/jobs');
const { decryptPhone } = await import('@/lib/crypto/phone');

type Form = 'popup' | 'contact_us';

const lead = (over: Record<string, unknown> = {}) => ({
  form: 'popup' as Form,
  name: 'TEST Ampere Website (ignore)',
  phone: '9000012345',
  pincode: '560001',
  source: '/reo-vyb?utm_source=',
  submittedAt: '2026-12-15T10:00:00.000Z',
  ...over,
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await prisma.dealer.create({
    data: { dealerCode: 'AMP-S-001', name: 'Ampere Indiranagar', phone: '+918040000005', homeServiceable: true, active: true },
  });
  await prisma.pincodeMap.create({
    data: { pincode: '560001', stateCode: 'KA', regionCode: 'south', dealerCode: 'AMP-S-001' },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('a popup lead', () => {
  it('is saved like any lead, marked as from the popup, with Website / pop-up', async () => {
    const { leadId, created } = await saveWebsiteLead(prisma, lead());
    expect(created).toBe(true);

    const saved = await prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(saved.src).toBe('popup');
    expect(saved.phoneVerified).toBe(false);
    expect(decryptPhone(saved.phoneEnc)).toBe('+919000012345');
    expect(saved.dealerCode).toBe('AMP-S-001');
    expect(saved.utm).toEqual({ utm_source: 'Website', utm_medium: 'pop-up', utm_layout: 'popup_reo-vyb' });
    expect(saved.sourceRaw).toMatchObject({ form: 'popup', form_source: '/reo-vyb?utm_source=' });
  });

  it("records consent under the popup's own notice: contact yes, marketing no", async () => {
    const { leadId } = await saveWebsiteLead(prisma, lead());
    const consents = await prisma.consent.findMany({ where: { leadId }, orderBy: { purpose: 'asc' } });
    type Row = { purpose: string; granted: boolean; noticeVersion: string };
    expect(consents.map((c: Row) => [c.purpose, c.granted, c.noticeVersion])).toEqual([
      ['marketing', false, 'popup-v1'],
      ['transactional', true, 'popup-v1'],
    ]);
  });
});

describe('a Contact Us lead', () => {
  it('is saved with Website / website contact us page and its own notice', async () => {
    const { leadId } = await saveWebsiteLead(
      prisma,
      lead({ form: 'contact_us', source: 'contact-page', department: 'general-enquiry', inquiry: 'Price?' }),
    );
    const saved = await prisma.lead.findUniqueOrThrow({ where: { id: leadId }, include: { consents: true } });
    expect(saved.src).toBe('contact_us');
    expect(saved.utm).toEqual({ utm_source: 'Website', utm_medium: 'website contact us page', utm_layout: 'contact_us' });
    expect(saved.sourceRaw).toEqual({ form: 'contact_us', form_source: 'contact-page', form_submitted_at: '2026-12-15T10:00:00.000Z', department: 'general-enquiry' });
    // The free-text message is not kept anywhere.
    expect(JSON.stringify(saved)).not.toContain('Price?');
    expect(new Set(saved.consents.map((c: { noticeVersion: string }) => c.noticeVersion))).toEqual(new Set(['contact-us-v1']));
  });
});

describe('repeats', () => {
  it('are one lead when the same number comes twice from the same form within 10 minutes', async () => {
    const first = await saveWebsiteLead(prisma, lead());
    const again = await saveWebsiteLead(prisma, lead({ name: 'Someone Else' }));
    expect(again).toEqual({ leadId: first.leadId, created: false });
    expect(await prisma.lead.count()).toBe(1);
  });

  it('are a new lead after the window, for another number, or from the other form', async () => {
    const first = await saveWebsiteLead(prisma, lead());
    const later = await saveWebsiteLead(prisma, lead(), new Date(Date.now() + WEBSITE_LEAD_REPEAT_WINDOW_MS + 1000));
    const other = await saveWebsiteLead(prisma, lead({ phone: '9000054321' }));
    const contact = await saveWebsiteLead(prisma, lead({ form: 'contact_us', source: 'contact-page' }));
    expect(new Set([first.leadId, later.leadId, other.leadId, contact.leadId]).size).toBe(4);
  });

  it('do not include a booking-page lead with the same number', async () => {
    const { saveLead } = await import('./save-lead');
    await saveLead(
      prisma,
      { name: 'Asha', phone: '9000012345', pincode: '560001', consent: { transactional: true, marketing: false } },
      { existingLeadId: null, ip: null, userAgent: 'vitest' },
    );
    expect((await saveWebsiteLead(prisma, lead())).created).toBe(true);
  });
});

describe('sending to the CRM', () => {
  it('is queued now, not held for a booking, with the OTP off', async () => {
    const previous = process.env.OTP_REQUIRED;
    process.env.OTP_REQUIRED = 'false';
    try {
      const { leadId } = await saveWebsiteLead(prisma, lead());
      const before = Date.now();
      const jobId = await enqueueLeadSync(prisma, leadId, { holdMs: 0 });
      expect(jobId).not.toBeNull();
      const job = await prisma.crmJob.findUniqueOrThrow({ where: { id: jobId! } });
      expect(job.kind).toBe('lead');
      expect(job.status).toBe('pending');
      expect(job.nextAttemptAt.getTime()).toBeLessThanOrEqual(before + 1000);
    } finally {
      if (previous === undefined) delete process.env.OTP_REQUIRED;
      else process.env.OTP_REQUIRED = previous;
    }
  });

  it('never happens while the OTP is required: website-form numbers are unverified', async () => {
    const previous = process.env.OTP_REQUIRED;
    delete process.env.OTP_REQUIRED;
    try {
      const { leadId } = await saveWebsiteLead(prisma, lead());
      expect(await enqueueLeadSync(prisma, leadId, { holdMs: 0 })).toBeNull();
    } finally {
      if (previous !== undefined) process.env.OTP_REQUIRED = previous;
    }
  });
});
