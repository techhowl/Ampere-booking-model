import type { Metadata, Viewport } from 'next';
import { DM_Sans } from 'next/font/google';
import Script from 'next/script';
import './globals.css';

/**
 * DM Sans — a geometric sans close in feel to the Hoves family the Figma uses,
 * and available free. Loaded through next/font, which self-hosts it at build
 * time: no request to Google at runtime, no layout shift when it swaps in.
 *
 * When Ampere's licensed brand font arrives, replace this import and point
 * --font-sans at it. Nothing else needs to change.
 */
const sans = DM_Sans({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-dm-sans',
  weight: ['400', '500', '700'],
});

/**
 * Google Tag Manager, container GTM-5HLFG4WT. GA4 and any other tags are set up
 * inside the container, not here. The id is public by design.
 *
 * Loaded only on the live hosts, so UAT, previews and local development send
 * nothing to Ampere's analytics. Our URLs carry no name or number (see
 * goal-app.ts and prefill.ts), so page views carry none either.
 */
const GTM_ID = 'GTM-5HLFG4WT';
const gtmSnippet =
  `(function(w,d,s,l,i){if(!/^(buy|enquiry)\\.ampere-electric\\.com$/.test(w.location.hostname))return;` +
  `w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});` +
  `var f=d.getElementsByTagName(s)[0],j=d.createElement(s);j.async=true;` +
  `j.src='https://www.googletagmanager.com/gtm.js?id='+i;f.parentNode.insertBefore(j,f);` +
  `})(window,document,'script','dataLayer','${GTM_ID}');`;

export const metadata: Metadata = {
  title: 'Buy an Ampere Scooter',
  description: 'Book a test ride or buy your Ampere electric scooter.',
  // Paid-traffic landing page on a subdomain. Keep it out of the index until
  // the marketing site routes /buy here.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#040910',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-IN" className={sans.variable}>
      <body className="antialiased">
        {children}
        <Script id="gtm" strategy="afterInteractive">
          {gtmSnippet}
        </Script>
      </body>
    </html>
  );
}
