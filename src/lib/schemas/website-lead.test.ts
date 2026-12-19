import { describe, expect, it } from 'vitest';
import { websiteLeadSchema } from './website-lead';

/** The popup's webhook payload exactly as Zoho Flow received it (values invented). */
const popup = {
  pincode: '248171',
  phone: '9876543210',
  name: 'Asha  Menon ',
  source: '/?utm_source=google&',
  submittedAt: '2026-12-11T11:20:53.275Z',
  email: 'asha@example.com',
};

/** The Contact Us payload as Zoho Flow receives it today: no pincode (values invented). */
const contactUs = {
  form: 'contact_us',
  phone: '9876543210',
  inquiry: 'I would like to know the price of the Nexus.',
  name: 'Asha Menon',
  source: 'contact-page',
  department: 'general-enquiry',
  submittedAt: '2026-12-15T09:57:29.000Z',
  email: 'asha@example.com',
};

describe('websiteLeadSchema', () => {
  it('takes the popup payload as Zoho Flow forwards it, as a popup lead by default', () => {
    const parsed = websiteLeadSchema.parse(popup);
    expect(parsed).toMatchObject({ form: 'popup', name: 'Asha Menon', phone: '9876543210', pincode: '248171' });
  });

  it('takes a Contact Us payload once it carries a pincode', () => {
    const parsed = websiteLeadSchema.parse({ ...contactUs, pincode: '560001' });
    expect(parsed).toMatchObject({ form: 'contact_us', department: 'general-enquiry', pincode: '560001' });
  });

  it('refuses a Contact Us payload without a pincode, as the CRM would', () => {
    const result = websiteLeadSchema.safeParse(contactUs);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['pincode']);
  });

  it('refuses a form it does not know', () => {
    expect(websiteLeadSchema.safeParse({ ...popup, form: 'dealership' }).success).toBe(false);
  });

  it('needs only name, mobile and pincode', () => {
    expect(websiteLeadSchema.safeParse({ name: 'A', phone: '+91 98765 43210', pincode: '560001' }).success).toBe(true);
  });

  it('keeps a long name rather than losing the lead over it', () => {
    expect(websiteLeadSchema.parse({ ...popup, name: 'x'.repeat(200) }).name).toHaveLength(80);
  });

  it('refuses what the CRM cannot use, naming only the field', () => {
    for (const [field, value] of [
      ['phone', '12345'],
      ['phone', '5876543210'],
      ['pincode', '012345'],
      ['pincode', '99999'],
      ['name', '   '],
    ] as const) {
      const result = websiteLeadSchema.safeParse({ ...popup, [field]: value });
      expect(result.success, `${field}=${value}`).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([field]);
    }
  });
});
