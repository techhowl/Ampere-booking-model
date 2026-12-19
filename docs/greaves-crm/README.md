# Greaves CRM.Next — integration notes

Greaves' CRM ("GEM DMS", "CRM.Next") is **Zoho CRM on the India data centre**.
Every verified lead and every booked test ride from `/buy` is delivered to it.

Source material from Greaves (kept out of git — the collection carries the
client secret): `Greaves CRM.Next -Website Lead APIs.pdf` and the Postman
collection `Sandbox - Lead Creation API Collection for Website.json`.

Everything below marked *observed* was tested against the sandbox on
2026-11-02, and again on 2026-11-03 after Greaves' changes. Where the PDF and
the sandbox disagree, the code follows the sandbox.

## How it works

```
OTP verified ───► crm_jobs row (lead), held 30 minutes for the booking ─► sent then if no booking came
Test ride booked ► crm_jobs row (ride) ─► after() sends Create Lead, then the ride on that lead
                                             │
                                             ├─ accepted ─► ids saved on leads / test_ride_bookings
                                             ├─ CRM said no / unreachable ─► retry: 1, 5, 15, 30 min … ≈3 days
                                             └─ still failing ─► "dead" — pnpm crm status / requeue
/api/cron/crm-sync (every minute on the droplet):
   reconcile (anything verified/booked with no job) + send whatever is due
```

- `src/lib/crm/payload.ts`: our data → Greaves' exact fields and formats.
- `src/lib/crm/zoho.ts`: the HTTP client: token, function calls, look-ups.
- `src/lib/crm/token-store.ts`: one access token shared by every instance, held in Postgres.
- `src/lib/crm/jobs.ts`: the queue: claim, send, retry, recover, reconcile.
- `src/lib/crm/fake.ts`: the CRM in memory, built to behave the way the sandbox did.
- `src/lib/crm/config.ts`: environment rules (sandbox only outside production).

**Unverified numbers are never sent**, with the OTP on. The CRM has no
"verified" flag, so a dealer would ring numbers that may be typos or someone
else's. They stay in our own lead list (spec 5) and in the export. The
exception is the pilot below: with `OTP_REQUIRED=false` every lead is sent,
queued when step one is saved, and Greaves' call centre qualifies it.

**The lead goes with the booking, not at the OTP.** The customer chooses their
dealer, scooter, colour and help topics after the OTP, and the CRM takes those
only from Create Lead. A test ride on an existing lead keeps its dealer on the
ride and leaves the lead as it was (seen 5 Nov: dealer, colour, topics and a
changed pincode all stayed as first sent). So the ride job sends Create Lead
first, with all of them, then the ride with the lead's id. That also keeps us
off the path where a ride makes the lead, which fails for a new number sent
with a dealer. Someone who stops before booking goes after `LEAD_HOLD_MS` (30
minutes), with whatever they had chosen: the dealer step saves the dealer and
the scooter on the lead for this.

**Only a customer the CRM already has keeps their old dealer on the lead.** A
returning customer, or one who stopped for more than 30 minutes and came back,
already has a lead, and Create Lead answers "Duplicate". The new choice is on
the test ride, correctly, but we have no way to change the lead. Only Greaves
can: their test ride function would have to update the lead.

## Live: the Zoho pilot (from 2026-11-23)

Greaves sent the live Postman collection on 2026-11-23 (gitignored, like the
sandbox ones; the values are only in the droplet's `deploy/.env.production`).
Checked the same day with reads only (a token, `get_dealers`,
`get_products`). **Nothing has been written to the live CRM from here**, so
Create Lead and Create Test Ride are untested on live: watch the first real
ones with `pnpm crm status`.

- **Token**: the collection's refresh token works with our refresh grant
  (3600 s). The authorization code in its first request is single-use and not
  needed.
- **Dealers**: `get_dealers` lists 427 dealers. One more row ("Virtual
  Distributor") has no pincode and is skipped.
- **Products**: `get_products` lists six models, with family and colours. Its
  names are not ours ("EX+", "Magnus G Max with Intellipack"), so
  `sync-models` matches on variant, or family plus variant, ignoring "with".
  All six of ours match. The live org's `Vehicle_Models` module is also
  readable (14 models); `sync-models` falls back to it where `get_products`
  does not exist (the sandbox).
- **Colours disagree** for two scooters. Magnus Neo is Ocean Blue, Turmeric
  Latte and Misty Mauve on our page, but Butter Yellow, Carbon Knight and
  Cinnamon Copper in the CRM. The CRM lists no Steel Grey for the Nexus EX+
  Intellipack. `Colour_Preference` is sent as we show it; raised with Ampere
  and Greaves.

**The pilot.** 11 dealers in Delhi, Chennai, Pune, Bengaluru, Hyderabad and
Bhubaneswar take leads through Zoho; every other dealer stays on Goal App
until the big-bang release (1 December). In configuration:

- `PILOT_DEALER_CRM_IDS`: the only dealers offered. Names in Greaves' email
  differ slightly from the CRM: "Stratebiz Ventures" is "Stratabiz Ventures"
  (given its pincode 110020 by Greaves on 23 Nov), "Nidhi EV" is "Nidhi Ev
  World", "ROHAN AUTOMOBILES ROHAN AUTOMOBILES" is "Rohan Automobiles".
- `GOAL_APP_URL`: /buy opens with a pincode popup (`src/app/buy/gate.ts`). A
  customer no pilot dealer serves within 15 km is redirected straight to the
  Goal App form, before giving a name or number, so no lead is saved here at
  all. One who gets past it and later changes to such a pincode is offered
  the Goal App form instead of the scooters; that lead stays in our database
  and is **not** sent to Zoho (job outcome `outside_pilot`), unless they move
  back to a pincode a pilot dealer serves.
- A lead sent without a booking carries the dealer the customer chose, else
  the nearest pilot dealer, never none: without one, the CRM would choose by
  pincode, possibly a Goal App dealer.
- `OTP_REQUIRED=false`: no OTP until the SMS sender clears DLT. Greaves: those
  leads "will be marked as unqualified and will then need to be qualified by
  Call centre". `phone_verified` stays false on them.

The 11 pilot dealers cover 396 of India's 18,668 pincodes. 500064 (Falaknuma,
Sanstech Automotive's) was recorded 37 km out in India Post's data and is now a
hand correction in `src/lib/dealers/pincode-geo.ts`.

## The API, as observed

| | |
|---|---|
| Token | `POST https://accounts.zoho.in/oauth/v2/token`, refresh-token grant. Lasts 3600 s. Greaves: reuse ~55 min, minting is rate-limited. We send the secret in the **form body**, not the URL as in Postman. |
| Create Lead | `POST {api}/crm/v7/functions/leadcreation_for_ampere_website/actions/execute?auth_type=oauth` |
| Create Test Ride | `POST {api}/crm/v7/functions/test_ride_creation_for_ampere_website/actions/execute?auth_type=oauth` |
| Body | `{"data":[{…one record…}]}`, `Authorization: Bearer <token>` |
| Sandbox API | `https://sandbox.zohoapis.in` |
| Live API | `https://www.zohoapis.in`, same function names, same token endpoint (from 2026-11-23) |
| Products | `GET {api}/crm/v7/functions/get_products/actions/execute?auth_type=oauth` (live collection) |

**Live Create Lead answers differently (seen from go-live, confirmed by
Greaves 2026-11-25).** It returns the function's own JSON as the whole body,
`{"status":"success","lead_id":…}`, with no `code`/`details` wrapper; live
Create Test Ride still uses the wrapper below. Until 2026-11-25 the app read
the plain answer as "unknown" (`unreachable: zoho_unknown`), retried, and every
retry was another lead in the CRM. `parseFunctionResponse` now finds the
answer in either shape, and a refusal that names the existing lead
(`Existing_lead_id`) counts as a duplicate however it is worded, so the job
links to that lead instead of sending again.

**HTTP 200 does not mean success.** Every business answer is a 200, with the
real result as a JSON *string* in `details.output`:

```json
{"code":"success","details":{"output":"{\"status\":\"failure\",\"category\":\"rule_failure\",\"message\":\"Duplicate Lead: Lead already exists in the system\"}","output_type":"string","id":"…"},"message":"function executed successfully"}
```

Only a bad token is a status code: 401 `INVALID_TOKEN`.

**Ids are 19 digits** (`1456765000001702028`), beyond what a JavaScript number
holds exactly. They are always sent and stored as strings, and read out of the
raw response text. The sandbox accepts string ids.

### Observed behaviour

| Case | What the sandbox did |
|---|---|
| New lead | `Lead created successfully` + `lead_id` |
| Same mobile again (90 days) | `rule_failure: Duplicate Lead: Active Lead already exists in the system` + **`Existing_lead_id`** (since 3 Nov; before, no id). Matched with or without `+91`. Greaves: a note is added to the existing lead. We keep the id. |
| Create Lead for a customer whose lead a test ride made | Duplicate, as above (3 Nov; on 2 Nov it made a second lead) |
| Test ride, existing `Zoho_CRM_Lead_ID` | `Test Ride created and mapped to the existing Lead` (3 Nov wording; was `Existing Lead updated and Test Ride created`) |
| Test ride, known mobile, no lead id | `Duplicate Lead already exists. Test Ride created and mapped to the existing active Lead` |
| Test ride, new mobile, no dealer, served pincode | `New Lead and Test Ride created`; the CRM picks the dealer |
| **Test ride, new mobile, WITH a dealer** | **`api_failure: Lead creation failed`, every time (3 and 5 Nov).** On 5 Nov the answer names `Preferred_Aggregator_Dealer`, `INVALID_DATA`. Worked on 2 Nov. We always send the lead first, so we never take this path. |
| Test ride with a lead id the CRM does not have | Since 5 Nov the id is ignored and the mobile decides: known number maps to its lead, new number makes one, or fails as above if a dealer was sent. We read that failure as "lead gone", make the lead again and resend. Before 5 Nov: `Provided Zoho CRM Lead ID is not available`. |
| Customer pincode not in the CRM's master | **Accepted since 5 Nov** (refused until then). Greaves' fallback adds any 6-digit number to `Postal_Codes`, with an empty city, so we refuse `9xxxxx` on the form. Greaves say production does the same. |
| No dealer sent, pincode with no dealer mapped | Lead created with `Preferred_Aggregator_Dealer` empty, and `remarks: No active dealer found…` (5 Nov) |
| Unknown `Zoho_CRM_Lead_ID` | `rule_failure: Provided Zoho CRM Lead ID is not available` → we drop the id and resend |
| **Same test ride sent twice** | **Two test rides.** No idempotency. See "Retries" below. |
| Time slot `01:00 PM - 03:00 PM`, `1:00 PM - 3:00 PM`, `1:00 PM – 3:00 PM` | All stored 13:00 IST. `Time_Slot` is stored verbatim, so the page itself uses Greaves' `hh:mm AM - hh:mm PM`. |
| Date not `dd/MM/yyyy` | `Mandatory fields are missing` (misleading) |
| Vehicle missing on a test ride | `Mandatory fields are missing` |
| **Suspended dealer** (e.g. "Asha Ampere", the PDF's own example) | `api_failure: Lead creation failed due to technical reasons` |
| No dealer, pincode with no active dealer | 2 Nov: crashed at line 446. 3 Nov: no crash, but refused as above, and `userMessage` still carries the debug log. |
| No dealer, served pincode | CRM assigns the dealer itself (debug log still in `userMessage`) |
| The PDF's sample ids (`1441684…`) | Not valid in this sandbox (ids there start `1456765…`) |
| Dealer sent on a test ride | **Stored in `Dealer_Name` since 5 Nov**; correct in every test. `Branch` stays empty. The ride has no field for colour or help topics. |
| Dealer sent on Create Lead | Stored as `Preferred_Aggregator_Dealer` (a bare id). An unknown id falls back to the CRM's default for the pincode. Greaves assign the lead once they qualify it; until then its `Dealer` field is empty. |
| `Is_There_Anything_We_Can_Help_You_With?` | A picklist. `Brochure` saves correctly on Create Lead (read back 5 Nov). A direct read of Leads is refused (`OAUTH_SCOPE_MISMATCH`), but COQL can read them. |
| Date on a test ride | Sent as `Test_Ride_Date_Time`. Stored in **`Scheduled_Date_Time`** since 5 Nov; the old field is empty on new rides and still holds the date on older ones. |
| Latency | 0.4–4 s typically, one call took 16 s. Hence background sending. |

## Website-form leads (from Zoho Flow, December 2026)

The ampere-electric.com forms belong to the main site, not this codebase.
Each posts to its own Zoho flow, which already writes the lead to Ampere's own
Zoho CRM. A second step in each flow forwards the same submission here, with
`form` added:

```
POST https://buy.ampere-electric.com/api/integrations/website-lead
Authorization: Bearer <WEBSITE_LEAD_TOKEN>
{"form":"popup","name":"…","phone":"9876543210","pincode":"560001","source":"/reo-vyb?utm_source=","submittedAt":"…","email":"…"}
```

| `form` | Zoho flow | utm_source | utm_medium | utm_layout |
|---|---|---|---|---|
| `popup` (default) | Popup Flow - Prod | `Website` | `pop-up` | `popup_<page>`, e.g. `popup_reo-vyb`, `popup_home` |
| `contact_us` | Contact us - Prod | `Website` | `website contact us page` | `contact_us` |

These are Ampere's decisions. Each lead is saved (`src` = the form, consent
notice `popup-v1` / `contact-us-v1`: transactional yes, marketing no) and
queued for Create Lead **at once**: there is no booking to wait for. From
there it is an ordinary lead job, with the same retries, duplicate handling
and dealer rules as the page's own.

- **Contact Us has no pincode field** (December 2026), and the CRM refuses a
  lead without one, so its leads are refused here (422, `pincode`) until the
  main site adds the field. The Contact us flow should forward only
  submissions that have one.
- `utm_campaign`/`content`/`term` are sent when `source` still has them; the
  popup cuts the address at 20 characters, so mostly it does not. The ad's
  own utm_source/medium are kept in `source_raw` (`ad_utm_source`…), with
  Contact Us's `department`.
- **Email and the Contact Us message** are accepted and dropped: there are no
  columns for them, and Create Lead is not known to take them.
- **Repeats:** the same number from the same form within 10 minutes (a double
  submit, or Zoho Flow re-running an execution) returns the first lead.
  Later repeats are new rows here; the CRM answers "Duplicate" and the job
  links to the existing lead, as for any returning customer.
- **Not sent** (`crm: "not_sent"`) while `OTP_REQUIRED` is on: these numbers
  are never verified. With the OTP off they go unverified, like the page's
  own leads, for Greaves' call centre to qualify.
- During a dealer pilot (`PILOT_DEALER_CRM_IDS` set), a lead no pilot dealer
  serves ends `outside_pilot`, like any other lead.

`pnpm crm status` shows them with every other job.

## Field mapping

| Greaves field | From |
|---|---|
| `Name` | lead name |
| `Phone` | decrypted in memory, `+91XXXXXXXXXX` |
| `Pincode` | lead pincode |
| `Vehicle_Model_Interested` | `crm_vehicle_models.crm_id` for the model |
| `Colour_Preference` | colour display name, e.g. "Matcha Green" (the test ride call ignores it) |
| `Dealer_Name` / `Dealer_ID` | the chosen dealer; `dealers.crm_id` |
| `Is_There_Anything_We_Can_Help_You_With?` | ticked topics: `Offers`, `Brochure` (comma, no spaces) |
| `utm_source` … `utm_term` | from the ad link |
| `utm_layout` | the ad's, else `buy_list` / `buy_variants`: which layout the customer saw |
| `Website_Lead_ID` | our lead UUID |
| `Test_Ride_Location` | `Dealer` (`Home` if home rides return) |
| `Test_Ride_Date_Time` | `dd/MM/yyyy` |
| `Time_Slot` | the slot exactly as the page shows it: `10:00 AM - 12:00 PM`, `01:00 PM - 03:00 PM`, `03:00 PM - 05:00 PM`, `05:00 PM - 08:00 PM` |
| `Zoho_CRM_Lead_ID` | the CRM lead id we hold, else empty |

Ids differ between sandbox and production, so they are **data, not code**:
`crm_vehicle_models` (filled by `pnpm crm sync-models`, which reads Greaves'
`get_products`, else the CRM's own `Vehicle_Models`) and `dealers` (filled by `pnpm crm sync-dealers`, below;
`pnpm crm link-dealer` for one-offs). The seed fills both with **sandbox** ids.

## The dealer master

Greaves' `get_dealers` function (GET, no arguments; `ZOHO_DEALERS_FUNCTION`
to rename it) lists every active dealer: `dealer_name`, `dealer_id`, `city`,
`state`, `pincode`. Nothing else yet: no street address, phone or
coordinates. On 3 Nov the sandbox listed 441 dealers in 26 states.

`pnpm crm sync-dealers [--dry-run]` (`src/lib/crm/dealers.ts`) makes our
`dealers` table match it:

- each dealer is created or updated as `GEM-<dealer_id>`, active
- its location is its pincode's centre from `pincode_geo`, good to a couple of
  km. 14 of the sandbox's 432 dealer pincodes have no location (India Post's
  own data for them is wrong or missing); those dealers are listed by the sync
  and no radius search finds them until they get a location
- the card shows "City, State PIN" until Greaves send an address, and our
  customer-care number until they send a phone. A sync never clears a phone
  or home-ride flag we set ourselves
- every other dealer, placeholders included, is retired (`active = false`),
  never deleted. A list that would retire more than half the CRM dealers we
  hold is refused as broken unless `--force`; so is a list that says it holds
  more dealers than it sent

Two pairs look like the same showroom entered twice (`JAI SHRI RAM MOTORS` and
`Jai Shri Ram Motors` at 642126; `SANDIP ENTERPRISES` and `SANDEEP ENTERPRISE`
at 736101). Both show as they are; raised with Greaves.

## Retries, and why a test ride is never sent twice blindly

The CRM has no idempotency, so a retry after a timeout could create a second
test ride. Before a test ride is sent, its job is marked *in flight*. If that
send times out, or the worker dies mid-send, the next attempt first looks the
ride up (COQL on `Test_Rides` by lead and start time, in either date field, and
in only one if the org has only one) and adopts it if it is there. If the
look-up itself fails, the ride is sent anyway. A duplicate is a nuisance for the
dealer; a lost ride is a customer turned away.

Leads need no look-up. The CRM refuses a second lead for the same mobile.

The look-up needs our copy of the CRM lead id. Since 3 Nov a "Duplicate
Lead" answer names the existing lead (`Existing_lead_id`), and we keep it, so
a returning customer's rides are sent to that lead by id and can be looked up.
If a duplicate answer ever names no lead, a ride that times out for that
customer is sent again unchecked.

## Rules the queue keeps

- **One customer's jobs never run at once.** A lead and a ride sent together
  could each create a lead. Claims take a per-customer advisory lock. A job
  that finds its sibling in flight waits up to 20 s, then leaves itself for
  the next run.
- **A changed number is a new customer.** Changing the number clears the CRM
  lead id (`save-lead.ts`), because the CRM matches customers by mobile. The
  new number gets its own job once verified. A late answer for the old number
  is never filed under the new one. A ride waits while the new number is
  unverified.
- **No token, no attempt spent.** A refused or rate-limited token request
  waits 5 minutes without using up the job's ~3 days, and stops the run. The
  refusal is remembered for 60 s, so Zoho isn't asked once per job. Only a 401
  `INVALID_TOKEN` triggers a new token; `OAUTH_SCOPE_MISMATCH` won't be fixed by one.
- **No send is cut off by the platform.** Background work and the cron finish
  by 50 s, inside the 60 s function limit. A send that can't finish isn't started.
- **Nothing is "delivered" to a fake outside development.** With
  `CRM_PROVIDER=fake`, UAT and production queue every job and send none. They
  go once `CRM_PROVIDER=zoho`. So the site can launch before Greaves' go-live
  approval without losing leads.
- **The missing-job sweep looks back 36 hours, no more.** Its only purpose is a
  request that died seconds after saving. A long window once swept a
  developer's old local test data into the sandbox.
- **CRM text is scrubbed** of long digit runs before it is stored or logged.

## Running it

```bash
# .env — never commit these
CRM_PROVIDER=zoho
ZOHO_API_URL=https://sandbox.zohoapis.in      # production host only with APP_ENV=production
ZOHO_CLIENT_ID=…  ZOHO_CLIENT_SECRET=…  ZOHO_REFRESH_TOKEN=…

pnpm crm status          # queued / retrying / dead jobs, unmapped models and dealers, pilot dealers
pnpm crm send            # send everything due now
pnpm crm requeue [id…]   # dead jobs get a fresh run, once the cause is fixed
pnpm crm sync-models     # read vehicle ids from the CRM (get_products), and colour mismatches
pnpm crm sync-dealers    # make our dealers match the CRM's dealer master (--dry-run first)
pnpm crm link-dealer AMP-S-001 1456765000001717131
pnpm crm smoke           # sandbox only: one real lead + ride + look-up
```

The app **refuses to start** if production points at the sandbox, or anything
else points at the live CRM. Production with the fake CRM starts, but logs a
warning on every boot.

## Test data in the sandbox

Every record we created has the name **"TEST Ampere Website (ignore)"**, a
mobile in the **+91 90000 xxxxx** range, and `utm_campaign` of
`sandbox_integration_test`, `crm_e2e`, `sandbox_retest_3nov`, `crm_e2e_3nov`,
`sandbox_retest_5nov` or `crm_e2e_5nov`. Greaves can delete them by any of those.
(Greaves deleted the 2 Nov records on 3 Nov.) The 5 Nov tests also left `999999`
in the sandbox's `Postal_Codes`, from the check that the fallback adds anything.
