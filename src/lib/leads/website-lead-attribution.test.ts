import { describe, expect, it } from 'vitest';
import { buildLeadRecord, type LeadSnapshot } from '@/lib/crm/payload';
import { pageSlug, WEBSITE_FORMS, websiteLeadAttribution } from './website-lead-attribution';

describe('pageSlug', () => {
  it('names the page the popup was on', () => {
    expect(pageSlug('/reo-vyb?utm_source=')).toBe('reo-vyb');
    expect(pageSlug('/new-magnus-gmax-iot')).toBe('new-magnus-gmax-iot');
    expect(pageSlug('/scooters/nexus/ex')).toBe('scooters-nexus-ex');
    expect(pageSlug('https://ampere-electric.com/dealership?x=1')).toBe('dealership');
  });

  it('calls the home page and an empty source "home"', () => {
    for (const source of ['/', '/?utm_source=google&', '', null, undefined]) {
      expect(pageSlug(source)).toBe('home');
    }
  });

  it('keeps only letters, digits and dashes, and stays short', () => {
    expect(pageSlug('/Reo VYB/<script>')).toBe('reo-vyb-script');
    expect(pageSlug(`/${'a'.repeat(200)}`)).toHaveLength(60);
  });
});

describe('popup leads', () => {
  it("always give the CRM Ampere's fixed Website / pop-up, and the page", () => {
    const { src, utm } = websiteLeadAttribution('popup', '/reo-vyb?utm_source=google&utm_medium=cpc');
    expect(src).toBe('popup');
    expect(utm).toEqual({ utm_source: 'Website', utm_medium: 'pop-up', utm_layout: 'popup_reo-vyb' });
  });

  it("keep the ad's own source and medium out of the CRM fields, in sourceRaw", () => {
    const { sourceRaw } = websiteLeadAttribution('popup', '/reo-vyb?utm_source=google&utm_medium=cpc', {
      submittedAt: '2026-12-15T10:00:00Z',
    });
    expect(sourceRaw).toEqual({
      form: 'popup',
      form_source: '/reo-vyb?utm_source=google&utm_medium=cpc',
      ad_utm_source: 'google',
      ad_utm_medium: 'cpc',
      form_submitted_at: '2026-12-15T10:00:00Z',
    });
  });

  it('pass campaign, content, term and click ids through when the source still has them', () => {
    const a = websiteLeadAttribution('popup', '/?utm_campaign=diwali&utm_content=v2&utm_term=ev&gclid=G1&fbclid=F1');
    expect(a.utm).toMatchObject({ utm_campaign: 'diwali', utm_content: 'v2', utm_term: 'ev', utm_layout: 'popup_home' });
    expect(a.gclid).toBe('G1');
    expect(a.fbclid).toBe('F1');
  });

  it('cope with the popup cutting the address mid-parameter', () => {
    const a = websiteLeadAttribution('popup', '/reo-vyb?utm_source=');
    expect(a.utm).toEqual({ utm_source: 'Website', utm_medium: 'pop-up', utm_layout: 'popup_reo-vyb' });
    expect(a.sourceRaw).toEqual({ form: 'popup', form_source: '/reo-vyb?utm_source=' });
    expect(a.gclid).toBeNull();
  });
});

describe('Contact Us leads', () => {
  it("give the CRM Ampere's fixed Website / website contact us page", () => {
    const { src, utm, sourceRaw } = websiteLeadAttribution('contact_us', 'contact-page', {
      department: 'general-enquiry',
    });
    expect(src).toBe('contact_us');
    expect(utm).toEqual({ utm_source: 'Website', utm_medium: 'website contact us page', utm_layout: 'contact_us' });
    expect(sourceRaw).toEqual({ form: 'contact_us', form_source: 'contact-page', department: 'general-enquiry' });
  });

  it('carry their own consent notice, separate from the popup', () => {
    expect(WEBSITE_FORMS.contact_us.noticeVersion).toBe('contact-us-v1');
    expect(WEBSITE_FORMS.popup.noticeVersion).toBe('popup-v1');
  });
});

describe('on the wire to Greaves', () => {
  const snapshot = (utm: Record<string, unknown> | null | undefined): LeadSnapshot => ({
    websiteLeadId: '0b8e3c1e-1111-4a6f-9c1e-2a9c8f1d7e01',
    name: 'Asha Menon',
    phoneE164: '+919876543210',
    pincode: '560001',
    vehicleCrmId: null,
    colourName: null,
    dealerName: null,
    dealerCrmId: null,
    helpTopics: [],
    utm: utm ?? null,
    layout: 'list',
  });

  it('a popup lead reaches the CRM record as Greaves’ utm fields', () => {
    const { utm } = websiteLeadAttribution('popup', '/reo-vyb?utm_campaign=diwali');
    expect(buildLeadRecord(snapshot(utm))).toMatchObject({
      utm_source: 'Website',
      utm_medium: 'pop-up',
      utm_campaign: 'diwali',
      utm_content: '',
      utm_term: '',
      utm_layout: 'popup_reo-vyb',
    });
  });

  it('a Contact Us lead reaches the CRM record as Greaves’ utm fields', () => {
    const { utm } = websiteLeadAttribution('contact_us', 'contact-page');
    expect(buildLeadRecord(snapshot(utm))).toMatchObject({
      utm_source: 'Website',
      utm_medium: 'website contact us page',
      utm_campaign: '',
      utm_layout: 'contact_us',
    });
  });
});
