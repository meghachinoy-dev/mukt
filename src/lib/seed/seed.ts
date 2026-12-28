import crypto from "node:crypto";
import { withServiceContext, type DbClient } from "@/lib/db";
import { addDays, generateContractVisits, todayIST, startOfMonthIST } from "@/lib/domain/dates";
import { calculateGst } from "@/lib/domain/gst";
import { hashPin, hashToken } from "@/lib/auth/crypto";
import { APP_CONFIG } from "@/lib/config/app";
import { DEFAULT_WHATSAPP_RATE_CARD } from "@/lib/config/whatsapp-rates";
import { generateSampleFiles } from "./samples";

// Fixed deterministic UUIDs so re-running seed is cleanly idempotent
function detId(key: string): string {
  const h = crypto.createHash("sha1").update(`mukt-seed:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const DEMO_IDS = {
  orgA: detId("org:suraksha"),
  orgB: detId("org:shakti"),
  ownerA: detId("member:owner-a"),
  officeA: detId("member:office-a"),
  techsA: [
    detId("member:tech-a-1"),
    detId("member:tech-a-2"),
    detId("member:tech-a-3"),
    detId("member:tech-a-4"),
    detId("member:tech-a-5"),
    detId("member:tech-a-6"),
  ],
  ownerB: detId("member:owner-b"),
  techB: detId("member:tech-b-1"),
  demoTechPin: "123456",
  verifyTokenSeed: "suraksha-demo-verify-001",
  payTokenSeed: "suraksha-demo-pay-001",
  renewTokenSeed: "suraksha-demo-renew-001",
  enquiryTokenSeed: "suraksha-demo-enquire",
  indiamartSecretSeed: "indiamart-demo-secret-token-2026",
  genericWebhookSecretSeed: "generic-webhook-demo-secret-2026",
};

const TINY_BEFORE_SVG =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><rect width="640" height="400" fill="#E8ECEF"/><rect x="40" y="60" width="560" height="280" fill="#D4DCE2" rx="6"/><text x="320" y="195" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#334155">Before service photo (demo)</text><text x="320" y="230" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#64748B">Kitchen baseboard &amp; drainage entry point</text></svg>`
  ).toString("base64");

const TINY_AFTER_SVG =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><rect width="640" height="400" fill="#EAF4F4"/><rect x="40" y="60" width="560" height="280" fill="#D3E8E8" rx="6"/><text x="320" y="195" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#0B5C5E">After service photo (demo)</text><text x="320" y="230" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#1F4E50">Gel bait applied cleanly along joints</text></svg>`
  ).toString("base64");

const TINY_SIG_SVG =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="90" viewBox="0 0 320 90"><path d="M24 62 Q 48 16, 72 56 T 124 46 Q 154 22, 180 58 T 250 42 L 296 48" stroke="#10131A" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`
  ).toString("base64");

const TEMPLATES = [
  { code: "general_quarterly", name: "General Pest (Quarterly)", nameHi: "सामान्य पेस्ट कंट्रोल (तिमाही)", months: 12, visits: 4, cadence: "quarterly", interval: null, warranty: 3, price: 800000, terms: "annual_upfront", areas: ["Kitchen", "Bathrooms", "Living Room", "Balcony"] },
  { code: "cockroach_gel", name: "Cockroach Gel", nameHi: "कॉकरोच जेल उपचार", months: 12, visits: 4, cadence: "quarterly", interval: null, warranty: 3, price: 450000, terms: "annual_upfront", areas: ["Kitchen Cabinets", "Sink Drain", "Pantry", "Washrooms"] },
  { code: "termite_warranty", name: "Termite (Multi-Year Warranty)", nameHi: "दीमक रोकथाम (बहु-वर्षीय वारंटी)", months: 36, visits: 3, cadence: "annual", interval: null, warranty: 36, price: 2800000, terms: "annual_upfront", areas: ["Wooden Door Frames", "Skirting", "Wardrobes", "Foundation"] },
  { code: "bed_bug_followup", name: "Bed Bug (With Follow-Up)", nameHi: "खटमल नियंत्रण (फॉलो-अप सहित)", months: 3, visits: 2, cadence: "fortnightly", interval: 15, warranty: 2, price: 650000, terms: "annual_upfront", areas: ["Mattresses", "Bed Frames", "Curtains", "Sofa"] },
  { code: "commercial_kitchen", name: "Commercial Kitchen (Monthly)", nameHi: "कमर्शियल किचन (मासिक)", months: 12, visits: 12, cadence: "monthly", interval: null, warranty: 1, price: 3600000, terms: "quarterly", areas: ["Main Kitchen", "Cold Storage", "Dishwash Area", "Dry Store", "Garbage Zone"] },
  { code: "mosquito_control", name: "Mosquito Control", nameHi: "मच्छर नियंत्रण", months: 12, visits: 12, cadence: "monthly", interval: null, warranty: 1, price: 1800000, terms: "quarterly", areas: ["Garden", "Drain Covers", "Stairwell", "Terrace"] },
  { code: "rodent_control", name: "Rodent Control", nameHi: "चूहा नियंत्रण", months: 12, visits: 12, cadence: "monthly", interval: null, warranty: 1, price: 2400000, terms: "quarterly", areas: ["Perimeter Bait Stations", "Loading Bay", "False Ceiling", "Electrical Room"] },
] as const;

async function wipeOrgData(client: DbClient, orgId: string) {
  await client.query(`DELETE FROM auth_sessions WHERE org_id = $1`, [orgId]);
  await client.query(`DELETE FROM orgs WHERE id = $1`, [orgId]);
}

export async function runSeed(): Promise<void> {
  const today = todayIST();
  const monthStart = startOfMonthIST(today);
  const now = new Date();
  const samplesSummary = generateSampleFiles(today);

  await withServiceContext(async (client) => {
    // Idempotent wipe & rebuild for the two demo/test orgs only
    await wipeOrgData(client, DEMO_IDS.orgA);
    await wipeOrgData(client, DEMO_IDS.orgB);

    // 1. Auth users
    const ownerEmailA = "owner@surakshapests.demo";
    const officeEmailA = "office@surakshapests.demo";
    const ownerEmailB = "owner@shaktipests.demo";
    await client.query(
      `INSERT INTO auth_users (id, email, display_name, locale) VALUES
        ($1, $2, 'Vikram Deshmukh', 'en'),
        ($3, $4, 'Sneha Kulkarni', 'en'),
        ($5, $6, 'Arjun Nair', 'en')
       ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [detId("user:owner-a"), ownerEmailA, detId("user:office-a"), officeEmailA, detId("user:owner-b"), ownerEmailB]
    );
    const uA = (await client.query<{ id: string }>("SELECT id FROM auth_users WHERE email=$1", [ownerEmailA])).rows[0].id;
    const uOffA = (await client.query<{ id: string }>("SELECT id FROM auth_users WHERE email=$1", [officeEmailA])).rows[0].id;
    const uB = (await client.query<{ id: string }>("SELECT id FROM auth_users WHERE email=$1", [ownerEmailB])).rows[0].id;

    // 2. Orgs: Suraksha Pest Solutions (A, demo) & Shakti Pest Control (B, isolation test)
    await client.query(
      `INSERT INTO orgs (
         id, name, legal_name, slug, city, state_code, state_name, address, phone, email,
         licence_number, gst_registered, sunday_rule, holiday_rule, default_locale, is_demo, onboarding_completed_at
       ) VALUES
       ($1, 'Suraksha Pest Solutions', 'Suraksha Pest Solutions Pvt. Ltd.', 'suraksha-pest-solutions',
        'Mumbai', '27', 'Maharashtra', 'Shop 4, Laxmi Industrial Estate, Lower Parel, Mumbai 400013',
        '+915000010001', 'care@surakshapests.demo', 'MH-MUM-PC-2026-0418', true,
        'next_working_day', 'next_working_day', 'en', true, now()),
       ($2, 'Shakti Pest Control', 'Shakti Pest Control LLP', 'shakti-pest-control',
        'Pune', '27', 'Maharashtra', 'FC Road, Shivajinagar, Pune 411004',
        '+915000020001', 'care@shaktipests.demo', 'MH-PUN-PC-2026-0912', true,
        'next_working_day', 'next_working_day', 'en', true, now())`,
      [DEMO_IDS.orgA, DEMO_IDS.orgB]
    );

    await client.query(
      `INSERT INTO org_billing_settings (
         org_id, gstin, invoice_prefix, sac_code, gst_rate_bps, place_of_supply_rule,
         rounding_mode, upi_id, upi_payee_name, bank_details, renewal_reminder_days,
         whatsapp_provider, whatsapp_rate_card, indiamart_webhook_secret_hash, generic_webhook_secret, enquiry_form_token
       ) VALUES
       ($1, '27AABCS1429B1Z1', 'SRK', '998531', 1800, 'site_state', 'section_170_half_up',
        'surakshapests@upi', 'Suraksha Pest Solutions', 'HDFC Bank · A/C 50200012345678 · IFSC HDFC0000123',
        ARRAY[45, 30, 15, 7, 1, -7], 'fake', $3::jsonb, $4, $5, $6),
       ($2, '27AABCS9999B1Z9', 'SHK', '998531', 1800, 'site_state', 'section_170_half_up',
        'shaktipests@upi', 'Shakti Pest Control', 'ICICI Bank · A/C 000405001234',
        ARRAY[45, 30, 15, 7, 1, -7], 'fake', $3::jsonb, $7, $8, 'shakti-demo-enquire')`,
      [
        DEMO_IDS.orgA,
        DEMO_IDS.orgB,
        JSON.stringify(DEFAULT_WHATSAPP_RATE_CARD),
        hashToken(DEMO_IDS.indiamartSecretSeed),
        DEMO_IDS.genericWebhookSecretSeed,
        DEMO_IDS.enquiryTokenSeed,
        hashToken("shakti-im-secret"),
        "shakti-generic-secret",
      ]
    );

    // Enquiry public link for Company A
    await client.query(
      `INSERT INTO public_links (org_id, kind, token_hash, expires_at)
       VALUES ($1, 'enquiry_form', $2, now() + interval '365 days')`,
      [DEMO_IDS.orgA, hashToken(DEMO_IDS.enquiryTokenSeed)]
    );

    // 3. Members (Owner, Office, 6 Technicians — 2 prefer Hindi)
    const techs = [
      { id: DEMO_IDS.techsA[0], name: "Ramesh Pawar", phone: "+915000010101", locale: "en" },
      { id: DEMO_IDS.techsA[1], name: "Santosh Sawant", phone: "+915000010102", locale: "en" },
      { id: DEMO_IDS.techsA[2], name: "राजेश यादव", phone: "+915000010103", locale: "hi" },
      { id: DEMO_IDS.techsA[3], name: "मनोज कुमार", phone: "+915000010104", locale: "hi" },
      { id: DEMO_IDS.techsA[4], name: "Imran Shaikh", phone: "+915000010105", locale: "en" },
      { id: DEMO_IDS.techsA[5], name: "Ganesh Shinde", phone: "+915000010106", locale: "en" },
    ];

    await client.query(
      `INSERT INTO members (id, org_id, user_id, role, name, phone, email, preferred_locale) VALUES
        ($1, $2, $3, 'owner', 'Vikram Deshmukh', '+915000010001', $4, 'en'),
        ($5, $2, $6, 'office', 'Sneha Kulkarni', '+915000010002', $7, 'en'),
        ($8, $9, $10, 'owner', 'Arjun Nair', '+915000020001', $11, 'en'),
        ($12, $9, NULL, 'technician', 'Sandeep More', '+915000020101', NULL, 'en')`,
      [
        DEMO_IDS.ownerA, DEMO_IDS.orgA, uA, ownerEmailA,
        DEMO_IDS.officeA, uOffA, officeEmailA,
        DEMO_IDS.ownerB, DEMO_IDS.orgB, uB, ownerEmailB,
        DEMO_IDS.techB,
      ]
    );

    const { hash: pinHash, salt: pinSalt } = hashPin(DEMO_IDS.demoTechPin);
    for (const [idx, t] of techs.entries()) {
      await client.query(
        `INSERT INTO members (id, org_id, role, name, phone, preferred_locale)
         VALUES ($1, $2, 'technician', $3, $4, $5)`,
        [t.id, DEMO_IDS.orgA, t.name, t.phone, t.locale]
      );
      await client.query(
        `INSERT INTO devices (id, org_id, member_id, label, pin_hash, pin_salt, bound_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())`,
        [detId(`device:tech-a-${idx}`), DEMO_IDS.orgA, t.id, `${t.name} Android`, pinHash, pinSalt]
      );
    }

    // Holidays
    await client.query(
      `INSERT INTO holidays (org_id, holiday_date, name) VALUES
        ($1, '2026-01-26', 'Republic Day'),
        ($1, '2026-05-01', 'Maharashtra Day'),
        ($1, '2026-08-15', 'Independence Day'),
        ($1, '2026-10-02', 'Gandhi Jayanti'),
        ($1, '2026-11-08', 'Diwali'),
        ($1, '2026-12-25', 'Christmas'),
        ($1, '2027-01-26', 'Republic Day')`,
      [DEMO_IDS.orgA]
    );

    // 4. Contract Templates (7 required templates)
    const templateIds: Record<string, string> = {};
    for (const tpl of TEMPLATES) {
      const id = detId(`tpl:a:${tpl.code}`);
      templateIds[tpl.code] = id;
      await client.query(
        `INSERT INTO contract_templates (
           id, org_id, code, name, name_hi, default_duration_months, visits_per_year,
           interval_days, warranty_months, default_price_ex_gst_paise, default_payment_terms, default_areas
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id, DEMO_IDS.orgA, tpl.code, tpl.name, tpl.nameHi, tpl.months,
          tpl.visits, tpl.interval, tpl.warranty, tpl.price, tpl.terms, [...tpl.areas],
        ]
      );
      // Mirror template for Company B
      await client.query(
        `INSERT INTO contract_templates (
           id, org_id, code, name, name_hi, default_duration_months, visits_per_year,
           interval_days, warranty_months, default_price_ex_gst_paise, default_payment_terms, default_areas
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          detId(`tpl:b:${tpl.code}`), DEMO_IDS.orgB, tpl.code, tpl.name, tpl.nameHi, tpl.months,
          tpl.visits, tpl.interval, tpl.warranty, tpl.price, tpl.terms, [...tpl.areas],
        ]
      );
    }

    // 5. Products (8 fictional products, registration numbers BLANK, 1 expired batch, 1 low stock)
    const productsData = [
      { code: "gel_max", name: "ShieldMax Cockroach Gel", ai: "Fipronil 0.05%", cls: "blue", unit: "g", low: 100, qty: 420, exp: addDays(today, 220) },
      { code: "term_guard", name: "TermiBarrier EC", ai: "Imidacloprid 30.5% SC", cls: "yellow", unit: "ml", low: 500, qty: 1800, exp: addDays(today, 180) },
      { code: "alpha_spray", name: "ClearHome Residual Spray", ai: "Alpha-Cypermethrin 5% WP", cls: "yellow", unit: "g", low: 250, qty: 120, exp: addDays(today, 95) }, // LOW STOCK
      { code: "beta_fog", name: "MistOff Mosquito Fog", ai: "Deltamethrin 1.25% ULV", cls: "blue", unit: "ml", low: 500, qty: 1500, exp: addDays(today, -24) }, // EXPIRED BATCH
      { code: "rod_block", name: "BaitLock Wax Blocks", ai: "Bromadiolone 0.005% CB", cls: "green", unit: "blocks", low: 50, qty: 240, exp: addDays(today, 300) },
      { code: "bed_clear", name: "QuietBed Contact Spray", ai: "Propoxur 20% EC", cls: "yellow", unit: "ml", low: 300, qty: 950, exp: addDays(today, 150) },
      { code: "ant_dust", name: "EntryLine Ant Powder", ai: "Cypermethrin 0.5% Dust", cls: "blue", unit: "g", low: 200, qty: 600, exp: addDays(today, 280) },
      { code: "fly_bait", name: "KitchenTrap Fly Gel", ai: "Acetamiprid 0.5% Gel", cls: "green", unit: "g", low: 100, qty: 350, exp: addDays(today, 210) },
    ] as const;

    const productIds: { id: string; batchId: string; unit: string; name: string }[] = [];
    for (const [idx, p] of productsData.entries()) {
      const pid = detId(`prod:a:${p.code}`);
      const bid = detId(`batch:a:${p.code}`);
      await client.query(
        `INSERT INTO products (id, org_id, name, active_ingredient, registration_number, label_colour_class, unit, low_stock_threshold, label_safety_notes)
         VALUES ($1, $2, $3, $4, '', $5, $6, $7, '')`,
        [pid, DEMO_IDS.orgA, p.name, p.ai, p.cls, p.unit, p.low]
      );
      await client.query(
        `INSERT INTO product_batches (id, org_id, product_id, batch_number, expiry_date, quantity_on_hand, in_van)
         VALUES ($1, $2, $3, $4, $5, $6, true)`,
        [bid, DEMO_IDS.orgA, pid, `B26-${String(idx + 1).padStart(3, "0")}`, p.exp, p.qty]
      );
      productIds.push({ id: pid, batchId: bid, unit: p.unit, name: p.name });
    }

    // 6. Message Templates (Utility vs Marketing separated)
    await client.query(
      `INSERT INTO message_templates (org_id, key, category, provider_template_name, language, body_text, approved_by_meta) VALUES
        ($1, 'renewal_reminder_utility', 'utility', 'mukt_renewal_notice', 'en', 'Hi {{name}}, your pest control contract for {{site}} ends on {{date}}. Review your renewal: {{link}}', false),
        ($1, 'overdue_reminder_1_30', 'utility', 'mukt_payment_due_soft', 'en', 'Hi {{name}}, invoice {{invoice}} for {{amount}} was due on {{date}}. Pay easily via UPI here: {{link}}', false),
        ($1, 'overdue_reminder_31_60', 'utility', 'mukt_payment_due_followup', 'en', 'Hi {{name}}, a gentle follow-up on invoice {{invoice}} ({{amount}}), pending since {{date}}. You can pay via UPI: {{link}}', false),
        ($1, 'overdue_reminder_61_90', 'utility', 'mukt_payment_due_firm', 'en', 'Hi {{name}}, {{amount}} for invoice {{invoice}} is now over 60 days past due. Please clear it at {{link}} or reply if you need help.', false),
        ($1, 'overdue_reminder_90_plus', 'utility', 'mukt_payment_due_urgent', 'en', 'Hi {{name}}, invoice {{invoice}} ({{amount}}) has been overdue for more than 90 days. Please share a payment date or pay here: {{link}}', false),
        ($1, 'seasonal_offer', 'marketing', 'mukt_monsoon_offer', 'en', 'Hi {{name}}, monsoon termite check slots are open this week. Reply YES if you would like an inspection.', false)`,
      [DEMO_IDS.orgA]
    );

    // 7. Customers (120 customers in Company A, incl. Hindi names, 4 multi-site, 2 out-of-state Gujarat/Karnataka)
    const namedCustomers = [
      { key: "green_acres", name: "Green Acres CHS", nameHi: "ग्रीन एकर्स सीएचएस", type: "housing_society", area: "Powai", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AAATG1234F1Z2" },
      { key: "hotel_sagar", name: "Hotel Sagar", nameHi: "होटल सागर", type: "hotel", area: "Dadar West", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AABCH2233K1Z8" },
      { key: "saffron_spice", name: "Saffron Spice Kitchen", nameHi: "सैफरन स्पाइस किचन", type: "restaurant", area: "Bandra West", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AADCS7788M1Z5" },
      { key: "mahalaxmi_apt", name: "महालक्ष्मी अपार्टमेंट्स", nameHi: "महालक्ष्मी अपार्टमेंट्स", type: "housing_society", area: "Thane West", city: "Thane", state: "27", stateName: "Maharashtra", gstin: null },
      { key: "orion_tech", name: "Orion Tech Park", nameHi: "ओरियन टेक पार्क", type: "office", area: "Lower Parel", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AAACO9012L1Z1" },
      { key: "cafe_deccan", name: "Cafe Deccan", nameHi: "कैफे डेक्कन", type: "restaurant", area: "Andheri East", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AABCC5544N1Z3" },
      { key: "kaveri_diag", name: "Kaveri Diagnostics", nameHi: "कावेरी डायग्नोस्टिक्स", type: "hospital", area: "Chembur", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AAACK6677P1Z9" },
      { key: "surat_cold", name: "Narmada Cold Storage", nameHi: "नर्मदा कोल्ड स्टोरेज", type: "warehouse", area: "Hazira Road", city: "Surat", state: "24", stateName: "Gujarat", gstin: "24AAACN3344D1Z7" }, // IGST Gujarat
      { key: "bengaluru_brew", name: "Indiranagar Brew Works", nameHi: "इंदिरानगर ब्रू वर्क्स", type: "restaurant", area: "Indiranagar", city: "Bengaluru", state: "29", stateName: "Karnataka", gstin: "29AAACI8899Q1Z4" }, // IGST Karnataka
      { key: "sharma_home", name: "राजेश और मीना शर्मा", nameHi: "राजेश और मीना शर्मा", type: "home", area: "Malad West", city: "Mumbai", state: "27", stateName: "Maharashtra", gstin: null },
      { key: "bharati_hosp", name: "Bharati Care Hospital", nameHi: "भारती केयर हॉस्पिटल", type: "hospital", area: "Vashi", city: "Navi Mumbai", state: "27", stateName: "Maharashtra", gstin: "27AAACB4411E1Z6" },
      { key: "atlas_ware", name: "Atlas Logistics Warehouse", nameHi: "एटलस लॉजिस्टिक्स वेयरहाउस", type: "warehouse", area: "Bhiwandi", city: "Thane", state: "27", stateName: "Maharashtra", gstin: "27AAACA1122R1Z2" },
    ];

    const poolNames = [
      "Anand Niwas", "Lotus Residency", "Sea Breeze Towers", "Palm Grove CHS",
      "Silver Oak Villas", "Gupta Sweets", "Bombay Bakery", "Royal Tandoor",
      "Metro Dental Clinic", "Zenith Offices", "Crestline Media", "Harbour View CHS",
      "विजय अपार्टमेंट", "सुखद निवास", "आशा किरण सोसायटी", "ओम साईं भोजनालय",
      "Verma Residence", "Iyer Household", "Nair Flat 402", "Kulkarni Bungalow",
      "Patel Trading Co", "Chavan Enterprises", "Sawant Textiles", "Joshi Motors",
    ];
    const poolAreas = [
      "Andheri West", "Andheri East", "Bandra West", "Bandra East", "Dadar",
      "Powai", "Thane West", "Borivali", "Malad", "Ghatkopar", "Chembur", "Worli", "Vashi", "Kharghar",
    ];
    const siteTypesList = ["home", "housing_society", "restaurant", "hotel", "office", "warehouse", "hospital", "other"] as const;

    const customerIds: Record<string, string> = {};
    const siteIds: Record<string, string> = {};
    const customerList: { id: string; siteId: string; name: string; nameHi: string | null; siteName: string; phone: string; state: string; type: string }[] = [];

    for (let i = 0; i < 120; i++) {
      const named = namedCustomers[i];
      const cid = named ? detId(`cust:a:${named.key}`) : detId(`cust:a:${i}`);
      const sid = named ? detId(`site:a:${named.key}`) : detId(`site:a:${i}`);
      const phone = `+9150010${String(10000 + i).slice(0, 5)}`;
      const name = named ? named.name : `${poolNames[i % poolNames.length]} ${i >= 24 ? `#${i - 11}` : ""}`.trim();
      const nameHi = named ? named.nameHi : (i % 5 === 0 ? "ग्राहक परिसर" : null);
      const type = named ? named.type : siteTypesList[i % 7];
      const area = named ? named.area : poolAreas[i % poolAreas.length];
      const city = named ? named.city : area === "Thane West" ? "Thane" : area === "Vashi" || area === "Kharghar" ? "Navi Mumbai" : "Mumbai";
      const state = named ? named.state : "27";
      const stateName = named ? named.stateName : "Maharashtra";
      const gstin = named ? named.gstin : null;

      await client.query(
        `INSERT INTO customers (id, org_id, name, name_hi, phone, gstin, billing_address, billing_state_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [cid, DEMO_IDS.orgA, name, nameHi, phone, gstin, `${area}, ${city}`, state]
      );
      await client.query(
        `INSERT INTO sites (id, org_id, customer_id, name, site_type, address, area, city, state_code, state_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [sid, DEMO_IDS.orgA, cid, `${name} (${area})`, type, `Plot ${(i % 80) + 1}, ${area}, ${city}`, area, city, state, stateName]
      );
      await client.query(
        `INSERT INTO pest_site_details (site_id, org_id, area_sqft, common_pests)
         VALUES ($1, $2, $3, $4)`,
        [sid, DEMO_IDS.orgA, type === "warehouse" ? 8500 : type === "housing_society" ? 18000 : 1400, ["Cockroaches", "Ants"]]
      );

      // Grant utility WhatsApp consent to most customers
      if (i % 6 !== 5) {
        await client.query(
          `INSERT INTO consents (org_id, customer_id, channel, category, granted, source)
           VALUES ($1, $2, 'whatsapp', 'utility', true, 'owner_recorded')`,
          [DEMO_IDS.orgA, cid]
        );
      }

      const key = named ? named.key : `c_${i}`;
      customerIds[key] = cid;
      siteIds[key] = sid;
      customerList.push({ id: cid, siteId: sid, name, nameHi, siteName: `${name} (${area})`, phone, state, type });
    }

    // Add second sites for 4 multi-site customers
    for (let k = 0; k < 4; k++) {
      const parent = customerList[k + 1];
      const extraSiteId = detId(`site:a:extra-${k}`);
      await client.query(
        `INSERT INTO sites (id, org_id, customer_id, name, site_type, address, area, city, state_code, state_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'Mumbai', '27', 'Maharashtra')`,
        [extraSiteId, DEMO_IDS.orgA, parent.id, `${parent.name} — Branch 2`, parent.type, `Unit 20${k}, Worli, Mumbai`, "Worli"]
      );
    }

    // Company B customer (must NEVER be visible to Company A!)
    const custBId = detId("cust:b:0");
    const siteBId = detId("site:b:0");
    await client.query(
      `INSERT INTO customers (id, org_id, name, phone, billing_address, billing_state_code)
       VALUES ($1, $2, 'Secret Pune Towers', '+915002010001', 'Camp, Pune', '27')`,
      [custBId, DEMO_IDS.orgB]
    );
    await client.query(
      `INSERT INTO sites (id, org_id, customer_id, name, site_type, address, area, city, state_code, state_name)
       VALUES ($1, $2, $3, 'Secret Pune Towers Main', 'office', 'MG Road, Pune', 'Camp', 'Pune', '27', 'Maharashtra')`,
      [siteBId, DEMO_IDS.orgB, custBId]
    );

    // 8. Contracts (80 contracts in Company A)
    // EXACTLY 6 renewals at risk (3 within 10 days, 1 at 22 days, 2 lapsed within 30 days)
    // + 1 ending in 38 days (outside day-30 window)
    // + 1 renewed this month (outside at-risk, IN recovered this month!)
    const atRiskRenewals = [
      { key: "green_acres", tpl: "commercial_kitchen", title: "Annual Society Pest Control", endOffset: 9, inclGst: 4800000 }, // ₹48,000 in 9 days
      { key: "saffron_spice", tpl: "commercial_kitchen", title: "Commercial Kitchen (Monthly)", endOffset: 3, inclGst: 3540000 }, // ₹35,400 in 3 days
      { key: "mahalaxmi_apt", tpl: "general_quarterly", title: "General Pest (Quarterly)", endOffset: 7, inclGst: 2360000 }, // ₹23,600 in 7 days
      { key: "orion_tech", tpl: "rodent_control", title: "Rodent & General Control", endOffset: 22, inclGst: 2950000 }, // ₹29,500 in 22 days
      { key: "cafe_deccan", tpl: "commercial_kitchen", title: "Kitchen Cockroach & Rodent", endOffset: -6, inclGst: 1770000 }, // ₹17,700 lapsed 6d
      { key: "kaveri_diag", tpl: "general_quarterly", title: "Hospital Hygiene Pest AMC", endOffset: -18, inclGst: 1416000 }, // ₹14,160 lapsed 18d
    ];

    const contractIds: Record<string, string> = {};
    for (const r of atRiskRenewals) {
      const tpl = TEMPLATES.find((t) => t.code === r.tpl)!;
      const cid = detId(`contract:a:risk:${r.key}`);
      contractIds[r.key] = cid;
      const endDate = addDays(today, r.endOffset);
      const startDate = addDays(endDate, -364);
      const exGst = Math.round((r.inclGst * 100) / 118);

      await client.query(
        `INSERT INTO contracts (
           id, org_id, customer_id, site_id, template_id, title, start_date, end_date,
           visits_total, cadence, payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1800,$13,$14)`,
        [
          cid, DEMO_IDS.orgA, customerIds[r.key], siteIds[r.key], templateIds[r.tpl], r.title,
          startDate, endDate, tpl.visits, tpl.cadence, tpl.terms, exGst, r.inclGst,
          r.endOffset < 0 ? "expired" : "active",
        ]
      );
      await client.query(
        `INSERT INTO pest_contract_details (contract_id, org_id, treatment_type, treatment_type_hi, warranty_months, target_pests, default_areas)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [cid, DEMO_IDS.orgA, tpl.name, tpl.nameHi, tpl.warranty, ["Cockroaches", "Rodents"], [...tpl.areas]]
      );
    }

    // Contract #7: ends in 38 days (NOT in at risk — exercises day-30 boundary)
    const cDay38 = detId("contract:a:day38");
    await client.query(
      `INSERT INTO contracts (
         id, org_id, customer_id, site_id, template_id, title, start_date, end_date,
         visits_total, cadence, payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise, status
       ) VALUES ($1,$2,$3,$4,$5,'Annual Pest AMC',$6,$7,4,'quarterly','annual_upfront',2000000,1800,2360000,'active')`,
      [cDay38, DEMO_IDS.orgA, customerIds["atlas_ware"], siteIds["atlas_ware"], templateIds["rodent_control"], addDays(today, -326), addDays(today, 38)]
    );

    // Contract #8: Renewed this month (bharati_hosp) -> old contract marked renewed, new contract active -> counts in Recovered!
    const cRenewedOld = detId("contract:a:renewed-old");
    const cRenewedNew = detId("contract:a:renewed-new");
    const renewDate = today >= addDays(monthStart, 2) ? addDays(monthStart, 2) : today;
    await client.query(
      `INSERT INTO contracts (
         id, org_id, customer_id, site_id, template_id, title, start_date, end_date,
         visits_total, cadence, payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise,
         status, accepted_renewal_at, renewal_reminder_opened_at, renewal_reminder_channel, renewed_by_contract_id
       ) VALUES ($1,$2,$3,$4,$5,'Hospital Pest Control AMC',$6,$7,12,'monthly','quarterly',15000000,1800,17700000,'renewed',$8,$9,'wa_me',NULL)`,
      [
        cRenewedOld, DEMO_IDS.orgA, customerIds["bharati_hosp"], siteIds["bharati_hosp"], templateIds["commercial_kitchen"],
        addDays(today, -370), addDays(today, -5),
        `${renewDate}T10:30:00Z`, `${addDays(renewDate, -3)}T06:00:00Z`,
      ]
    );
    await client.query(
      `INSERT INTO contracts (
         id, org_id, customer_id, site_id, template_id, title, start_date, end_date,
         visits_total, cadence, payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise,
         status, renewed_from_contract_id
       ) VALUES ($1,$2,$3,$4,$5,'Hospital Pest Control AMC (Renewed)',$6,$7,12,'monthly','quarterly',15000000,1800,17700000,'active',$8)`,
      [
        cRenewedNew, DEMO_IDS.orgA, customerIds["bharati_hosp"], siteIds["bharati_hosp"], templateIds["commercial_kitchen"],
        addDays(today, -4), addDays(today, 360), cRenewedOld,
      ]
    );
    await client.query(`UPDATE contracts SET renewed_by_contract_id=$1 WHERE id=$2`, [cRenewedNew, cRenewedOld]);
    // Accepted quote record for recovered attribution
    await client.query(
      `INSERT INTO quotes (
         id, org_id, contract_id, customer_id, site_id, uplift_kind, price_ex_gst_paise,
         gst_rate_bps, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise,
         proposed_start_date, proposed_end_date, status, accepted_at, new_contract_id
       ) VALUES ($1,$2,$3,$4,$5,'keep',15000000,1800,1350000,1350000,0,0,17700000,$6,$7,'accepted',$8,$9)`,
      [detId("quote:a:bharati"), DEMO_IDS.orgA, cRenewedOld, customerIds["bharati_hosp"], siteIds["bharati_hosp"], addDays(today, -4), addDays(today, 360), `${renewDate}T10:30:00Z`, cRenewedNew]
    );

    // Remaining 72 active contracts (all end 60..320 days in future so exactly 6 remain at risk)
    for (let i = 0; i < 72; i++) {
      const cust = customerList[(i + 1) % customerList.length];
      const tpl = TEMPLATES[i % TEMPLATES.length];
      const cid = detId(`contract:a:reg:${i}`);
      const endOffset = 60 + ((i * 11) % 260);
      const endDate = addDays(today, endOffset);
      const startDate = addDays(endDate, -364);
      const gst = calculateGst({
        subtotalPaise: tpl.price,
        gstRegistered: true,
        gstRateBps: 1800,
        supplierStateCode: "27",
        placeOfSupplyStateCode: cust.state,
      });
      await client.query(
        `INSERT INTO contracts (
           id, org_id, customer_id, site_id, template_id, title, start_date, end_date,
           visits_total, cadence, payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1800,$13,'active')`,
        [cid, DEMO_IDS.orgA, cust.id, cust.siteId, templateIds[tpl.code], tpl.name, startDate, endDate, tpl.visits, tpl.cadence, tpl.terms, tpl.price, gst.totalPaise]
      );
      await client.query(
        `INSERT INTO pest_contract_details (contract_id, org_id, treatment_type, treatment_type_hi, warranty_months, target_pests, default_areas)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [cid, DEMO_IDS.orgA, tpl.name, tpl.nameHi, tpl.warranty, ["Cockroaches"], [...tpl.areas]]
      );
      if (cust.id === customerIds["hotel_sagar"] && !contractIds["hotel_sagar"]) {
        contractIds["hotel_sagar"] = cid;
      }
    }

    // Also store a contract for Company B
    await client.query(
      `INSERT INTO contracts (
         id, org_id, customer_id, site_id, template_id, title, start_date, end_date,
         visits_total, cadence, payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise, status
       ) VALUES ($1,$2,$3,$4,$5,'Pune Office AMC',$6,$7,4,'quarterly','annual_upfront',5000000,1800,5900000,'active')`,
      [detId("contract:b:0"), DEMO_IDS.orgB, custBId, siteBId, detId("tpl:b:general_quarterly"), addDays(today, -340), addDays(today, 25)]
    );

    // 9. Visits: 12 months history, 2 missed visits (incl. Hotel Sagar 4 of 12 yesterday),
    // 3 unassigned tomorrow, full day today for all 6 technicians, 5 warranty complaints.
    const insertVisit = async (opts: {
      id: string;
      orgId?: string;
      contractId?: string | null;
      customerId: string;
      siteId: string;
      techId: string | null;
      seq: number;
      total: number;
      date: string;
      slot: string;
      status: string;
      treatment: string;
      treatmentHi?: string;
      areas: string[];
      isWarranty?: boolean;
      origVisitId?: string | null;
      withMediaAndCert?: boolean;
      certNum?: string;
      verifyToken?: string;
    }) => {
      const orgId = opts.orgId ?? DEMO_IDS.orgA;
      const done = opts.status === "completed";
      await client.query(
        `INSERT INTO visits (
           id, org_id, contract_id, customer_id, site_id, technician_member_id, completed_by_member_id,
           sequence_number, sequence_total, scheduled_date, scheduled_slot, status,
           is_warranty_complaint, original_visit_id, started_at, completed_at,
           started_location_status, completed_location_status, signature_data_url, customer_signer_name
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [
          opts.id, orgId, opts.contractId ?? null, opts.customerId, opts.siteId, opts.techId,
          done ? opts.techId : null, opts.seq, opts.total, opts.date, opts.slot, opts.status,
          Boolean(opts.isWarranty), opts.origVisitId ?? null,
          done ? `${opts.date}T05:00:00Z` : null, done ? `${opts.date}T05:45:00Z` : null,
          done ? "recorded" : "not_recorded", done ? "recorded" : "not_recorded",
          done ? TINY_SIG_SVG : null, done ? "Site Manager" : null,
        ]
      );
      await client.query(
        `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, treatment_type_hi, areas_treated, observations)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [opts.id, orgId, opts.treatment, opts.treatmentHi ?? null, opts.areas, done ? "Light activity checked near kitchen drains." : null]
      );
      if (done && opts.withMediaAndCert) {
        const p = productIds[0];
        await client.query(
          `INSERT INTO visit_products (org_id, visit_id, product_id, batch_id, quantity_used, unit)
           VALUES ($1,$2,$3,$4,15,$5)`,
          [orgId, opts.id, p.id, p.batchId, p.unit]
        );
        await client.query(
          `INSERT INTO visit_media (org_id, visit_id, kind, mime_type, byte_size, data_url) VALUES
            ($1,$2,'before_photo','image/svg+xml',600,$3),
            ($1,$2,'after_photo','image/svg+xml',600,$4)`,
          [orgId, opts.id, TINY_BEFORE_SVG, TINY_AFTER_SVG]
        );
        const token = opts.verifyToken ?? `verify-${opts.id.slice(0, 12)}`;
        await client.query(
          `INSERT INTO certificates (
             id, org_id, visit_id, customer_id, site_id, technician_member_id, certificate_number,
             issued_date, next_service_date, treatment_summary, treatment_summary_hi, areas_treated, verify_link_token
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            detId(`cert:${opts.id}`), orgId, opts.id, opts.customerId, opts.siteId, opts.techId,
            opts.certNum ?? `CERT-${opts.id.slice(0, 6).toUpperCase()}`, opts.date,
            addDays(opts.date, 30), opts.treatment, opts.treatmentHi ?? null, opts.areas, token,
          ]
        );
        await client.query(
          `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at)
           VALUES ($1, 'certificate_verify', $2, $3, NULL)`,
          [orgId, detId(`cert:${opts.id}`), hashToken(token)]
        );
      }
    };

    // 2 missed visits
    await insertVisit({
      id: detId("visit:a:missed-1"),
      contractId: contractIds["hotel_sagar"] ?? null,
      customerId: customerIds["hotel_sagar"],
      siteId: siteIds["hotel_sagar"],
      techId: DEMO_IDS.techsA[0],
      seq: 4,
      total: 12,
      date: addDays(today, -1),
      slot: "morning",
      status: "missed",
      treatment: "Commercial Kitchen (Monthly)",
      treatmentHi: "कमर्शियल किचन (मासिक)",
      areas: ["Main Kitchen", "Cold Storage"],
    });
    await insertVisit({
      id: detId("visit:a:missed-2"),
      contractId: contractIds["cafe_deccan"],
      customerId: customerIds["cafe_deccan"],
      siteId: siteIds["cafe_deccan"],
      techId: DEMO_IDS.techsA[1],
      seq: 11,
      total: 12,
      date: addDays(today, -3),
      slot: "afternoon",
      status: "missed",
      treatment: "Cockroach Gel",
      treatmentHi: "कॉकरोच जेल उपचार",
      areas: ["Kitchen Cabinets", "Washrooms"],
    });

    // 3 unassigned visits tomorrow
    for (let u = 0; u < 3; u++) {
      const cust = customerList[u + 4];
      await insertVisit({
        id: detId(`visit:a:unassigned-tmrw-${u}`),
        customerId: cust.id,
        siteId: cust.siteId,
        techId: null,
        seq: 2,
        total: 4,
        date: addDays(today, 1),
        slot: u === 0 ? "morning" : u === 1 ? "afternoon" : "evening",
        status: "scheduled",
        treatment: "General Pest (Quarterly)",
        treatmentHi: "सामान्य पेस्ट कंट्रोल (तिमाही)",
        areas: ["Kitchen", "Bathrooms"],
      });
    }

    // Full day today for all 6 technicians (2 jobs each)
    const slots = ["morning", "afternoon"];
    for (let ti = 0; ti < 6; ti++) {
      for (let ji = 0; ji < 2; ji++) {
        const cust = customerList[(ti * 3 + ji + 1) % customerList.length];
        await insertVisit({
          id: detId(`visit:a:today-${ti}-${ji}`),
          customerId: cust.id,
          siteId: cust.siteId,
          techId: DEMO_IDS.techsA[ti],
          seq: ji + 1,
          total: 4,
          date: today,
          slot: slots[ji],
          status: "scheduled",
          treatment: ti % 2 === 0 ? "Cockroach Gel" : "General Pest (Quarterly)",
          treatmentHi: ti % 2 === 0 ? "कॉकरोच जेल उपचार" : "सामान्य पेस्ट कंट्रोल (तिमाही)",
          areas: ["Kitchen", "Bathrooms", "Store"],
        });
      }
    }

    // 12 months of completed historical visits (36 visits across past year incl. Green Acres & Hindi customer)
    const histVisitIds: string[] = [];
    for (let m = 1; m <= 12; m++) {
      for (let j = 0; j < 3; j++) {
        const cust = m <= 6 && j === 0 ? customerList[0] : m === 1 && j === 1 ? customerList[9] : customerList[(m * 5 + j * 3) % 40];
        const vId = detId(`visit:a:hist-${m}-${j}`);
        histVisitIds.push(vId);
        const withCert = j === 0 || (m === 1 && j === 1);
        await insertVisit({
          id: vId,
          contractId: m <= 6 && j === 0 ? contractIds["green_acres"] : null,
          customerId: cust.id,
          siteId: cust.siteId,
          techId: DEMO_IDS.techsA[(m + j) % 6],
          seq: 13 - m,
          total: 12,
          date: addDays(today, -(m * 28 + j * 4)),
          slot: "morning",
          status: "completed",
          treatment: j === 0 ? "Commercial Kitchen (Monthly)" : "Cockroach Gel",
          treatmentHi: j === 0 ? "कमर्शियल किचन (मासिक)" : "कॉकरोच जेल उपचार",
          areas: ["Kitchen", "Drain Covers", "Pantry"],
          withMediaAndCert: withCert,
          certNum: withCert ? `SRK-C-${String(1000 + m * 10 + j)}` : undefined,
          verifyToken: m === 1 && j === 0 ? DEMO_IDS.verifyTokenSeed : undefined,
        });
      }
    }

    // 5 warranty complaints linked to original completed visits
    for (let w = 0; w < 5; w++) {
      const cust = customerList[w];
      await insertVisit({
        id: detId(`visit:a:warranty-${w}`),
        customerId: cust.id,
        siteId: cust.siteId,
        techId: DEMO_IDS.techsA[w % 3],
        seq: 1,
        total: 1,
        date: addDays(today, -(w * 6 + 4)),
        slot: "afternoon",
        status: "completed",
        treatment: w % 2 === 0 ? "Cockroach Gel" : "Termite (Multi-Year Warranty)",
        treatmentHi: w % 2 === 0 ? "कॉकरोच जेल उपचार" : "दीमक रोकथाम (बहु-वर्षीय वारंटी)",
        areas: ["Kitchen Cabinets"],
        isWarranty: true,
        origVisitId: histVisitIds[w],
      });
    }

    // Future scheduled visits next 7 days
    for (let d = 2; d <= 6; d++) {
      const cust = customerList[d + 15];
      await insertVisit({
        id: detId(`visit:a:future-${d}`),
        customerId: cust.id,
        siteId: cust.siteId,
        techId: DEMO_IDS.techsA[d % 6],
        seq: 2,
        total: 4,
        date: addDays(today, d),
        slot: "morning",
        status: "scheduled",
        treatment: "General Pest (Quarterly)",
        areas: ["Kitchen", "Balcony"],
      });
    }

    // 1 visit for Company B
    await insertVisit({
      id: detId("visit:b:0"),
      orgId: DEMO_IDS.orgB,
      customerId: custBId,
      siteId: siteBId,
      techId: DEMO_IDS.techB,
      seq: 1,
      total: 4,
      date: today,
      slot: "morning",
      status: "scheduled",
      treatment: "General Pest (Quarterly)",
      areas: ["Lobby"],
    });

    // 10. Money: EXACTLY 9 overdue invoices spread across 1–30, 31–60, 61–90, 90+
    // Includes: partial payments, TDS short payment, credit note, "customer says paid" claim, IGST Gujarat.
    const overdueSpecs = [
      { key: "ov1", custKey: "hotel_sagar", num: "SRK/26-27/0001", dueOffset: -8, sub: 1000000, paid: 0, tds: 0, cn: 0, status: "issued", claim: true }, // 1-30d, customer says paid claim!
      { key: "ov2", custKey: "sharma_home", num: "SRK/26-27/0002", dueOffset: -14, sub: 600000, paid: 200000, tds: 0, cn: 0, status: "partially_paid", claim: false }, // 1-30d partial
      { key: "ov3", custKey: "saffron_spice", num: "SRK/26-27/0003", dueOffset: -24, sub: 1200000, paid: 0, tds: 0, cn: 0, status: "issued", claim: false }, // 1-30d
      { key: "ov4", custKey: "orion_tech", num: "SRK/26-27/0004", dueOffset: -39, sub: 1000000, paid: 600000, tds: 20000, cn: 0, status: "partially_paid", claim: false }, // 31-60d TDS short payment (₹200 TDS)
      { key: "ov5", custKey: "mahalaxmi_apt", num: "SRK/26-27/0005", dueOffset: -52, sub: 850000, paid: 0, tds: 0, cn: 0, status: "issued", claim: false }, // 31-60d
      { key: "ov6", custKey: "surat_cold", num: "SRK/26-27/0006", dueOffset: -68, sub: 2000000, paid: 0, tds: 0, cn: 0, status: "issued", claim: false, state: "24" }, // 61-90d Gujarat IGST!
      { key: "ov7", custKey: "atlas_ware", num: "SRK/26-27/0007", dueOffset: -81, sub: 1500000, paid: 0, tds: 0, cn: 300000, status: "issued", claim: false }, // 61-90d credit note
      { key: "ov8", custKey: "cafe_deccan", num: "SRK/26-27/0008", dueOffset: -97, sub: 900000, paid: 0, tds: 0, cn: 0, status: "issued", claim: false }, // 90+d
      { key: "ov9", custKey: "kaveri_diag", num: "SRK/26-27/0009", dueOffset: -115, sub: 700000, paid: 250000, tds: 0, cn: 0, status: "partially_paid", claim: false }, // 90+d partial
    ];

    for (const [idx, inv] of overdueSpecs.entries()) {
      const id = detId(`inv:a:${inv.key}`);
      const pos = inv.state ?? "27";
      const gst = calculateGst({
        subtotalPaise: inv.sub,
        gstRegistered: true,
        gstRateBps: 1800,
        supplierStateCode: "27",
        placeOfSupplyStateCode: pos,
      });
      const balance = Math.max(0, gst.totalPaise - inv.cn - inv.paid - inv.tds);
      const dueDate = addDays(today, inv.dueOffset);
      const issueDate = addDays(dueDate, -15);
      await client.query(
        `INSERT INTO invoices (
           id, org_id, customer_id, site_id, kind, invoice_number, financial_year, status,
           issue_date, due_date, place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
           gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
           total_paise, credit_notes_paise, paid_paise, tds_paise, balance_paise
         ) VALUES ($1,$2,$3,$4,'tax_invoice',$5,'26-27','draft',$6,$7,$8,$9,true,'998531',1800,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [
          id, DEMO_IDS.orgA, customerIds[inv.custKey], siteIds[inv.custKey], inv.num,
          issueDate, dueDate, pos, gst.isInterState, gst.subtotalPaise, gst.cgstPaise,
          gst.sgstPaise, gst.igstPaise, gst.roundOffPaise, gst.totalPaise,
          inv.cn, inv.paid, inv.tds, balance,
        ]
      );
      await client.query(
        `INSERT INTO invoice_lines (org_id, invoice_id, description, sac_code, quantity, unit_price_paise, taxable_paise)
         VALUES ($1,$2,'Pest Control Service','998531',1,$3,$3)`,
        [DEMO_IDS.orgA, id, gst.subtotalPaise]
      );
      await client.query(
        `UPDATE invoices SET status = $2 WHERE id = $1`,
        [id, inv.status]
      );

      if (inv.paid > 0 || inv.tds > 0) {
        await client.query(
          `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status, confirmed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',now())`,
          [
            DEMO_IDS.orgA, id, customerIds[inv.custKey], inv.paid, inv.tds,
            inv.tds > 0 ? "bank" : "upi",
            inv.tds > 0 ? "NEFT after TDS deduction" : "Partial UPI receipt",
            addDays(today, -10),
          ]
        );
      }

      if (inv.cn > 0) {
        const cnGst = calculateGst({
          subtotalPaise: Math.round((inv.cn * 100) / 118),
          gstRegistered: true,
          gstRateBps: 1800,
          supplierStateCode: "27",
          placeOfSupplyStateCode: pos,
        });
        await client.query(
          `INSERT INTO credit_notes (org_id, invoice_id, credit_note_number, financial_year, issue_date, reason, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, created_by_member_id)
           VALUES ($1,$2,'CN/26-27/0001','26-27',$3,'Revised area coverage',$4,$5,$6,$7,$8,$9,$10)`,
          [DEMO_IDS.orgA, id, addDays(today, -20), cnGst.subtotalPaise, cnGst.cgstPaise, cnGst.sgstPaise, cnGst.igstPaise, cnGst.roundOffPaise, inv.cn, DEMO_IDS.ownerA]
        );
      }

      if (inv.claim) {
        await client.query(
          `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status)
           VALUES ($1,$2,$3,$4,0,'customer_claim','UTR 636210948212 (sent on WhatsApp)',$5,'pending_confirmation')`,
          [DEMO_IDS.orgA, id, customerIds[inv.custKey], balance, today]
        );
        // Add demo pay link token for ov1
        await client.query(
          `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at)
           VALUES ($1, 'pay', $2, $3, now() + interval '30 days')`,
          [DEMO_IDS.orgA, id, hashToken(DEMO_IDS.payTokenSeed)]
        );
      }

      // Demo renewal link for Green Acres CHS
      if (idx === 0) {
        const gaQuoteId = detId("quote:a:green-acres-demo");
        const gaStart = addDays(today, 10);
        const gaEnd = addDays(gaStart, 364);
        const gaSub = Math.round((4800000 * 100) / 118);
        const gaGst = calculateGst({
          subtotalPaise: gaSub,
          gstRegistered: true,
          gstRateBps: 1800,
          supplierStateCode: "27",
          placeOfSupplyStateCode: "27",
        });
        await client.query(
          `INSERT INTO quotes (
             id, org_id, contract_id, customer_id, site_id, uplift_kind, price_ex_gst_paise,
             gst_rate_bps, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise,
             proposed_start_date, proposed_end_date, status
           ) VALUES ($1,$2,$3,$4,$5,'keep',$6,1800,$7,$8,0,$9,$10,$11,$12,'draft')`,
          [
            gaQuoteId, DEMO_IDS.orgA, contractIds["green_acres"], customerIds["green_acres"], siteIds["green_acres"],
            gaGst.subtotalPaise, gaGst.cgstPaise, gaGst.sgstPaise, gaGst.roundOffPaise, 4800000, gaStart, gaEnd,
          ]
        );
        await client.query(
          `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at)
           VALUES ($1, 'renewal_quote', $2, $3, now() + interval '21 days')`,
          [DEMO_IDS.orgA, gaQuoteId, hashToken(DEMO_IDS.renewTokenSeed)]
        );
      }
    }

    // 1 not-due Karnataka IGST invoice + 1 draft invoice
    const igstGst = calculateGst({
      subtotalPaise: 1800000,
      gstRegistered: true,
      gstRateBps: 1800,
      supplierStateCode: "27",
      placeOfSupplyStateCode: "29",
    });
    const invNotDue = detId("inv:a:notdue-ka");
    await client.query(
      `INSERT INTO invoices (
         id, org_id, customer_id, site_id, kind, invoice_number, financial_year, status,
         issue_date, due_date, place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
         gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
         total_paise, balance_paise
       ) VALUES ($1,$2,$3,$4,'tax_invoice','SRK/26-27/0010','26-27','issued',$5,$6,'29',true,true,'998531',1800,$7,0,0,$8,$9,$10,$10)`,
      [invNotDue, DEMO_IDS.orgA, customerIds["bengaluru_brew"], siteIds["bengaluru_brew"], addDays(today, -2), addDays(today, 13), igstGst.subtotalPaise, igstGst.igstPaise, igstGst.roundOffPaise, igstGst.totalPaise]
    );

    const invDraft = detId("inv:a:draft-1");
    await client.query(
      `INSERT INTO invoices (
         id, org_id, customer_id, site_id, kind, status, due_date,
         place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
         gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
         total_paise, balance_paise
       ) VALUES ($1,$2,$3,$4,'tax_invoice','draft',$5,'27',false,true,'998531',1800,1000000,90000,90000,0,0,1180000,1180000)`,
      [invDraft, DEMO_IDS.orgA, customerIds["green_acres"], siteIds["green_acres"], addDays(today, 15)]
    );
    await client.query(
      `INSERT INTO invoice_lines (org_id, invoice_id, description, sac_code, quantity, unit_price_paise, taxable_paise)
       VALUES ($1,$2,'Quarterly Pest Control','998531',1,1000000,1000000)`,
      [DEMO_IDS.orgA, invDraft]
    );

    // 2 overdue invoices paid THIS MONTH after reminders (contributes to Recovered this month!)
    const recPayDate = today >= addDays(monthStart, 1) ? addDays(monthStart, 1) : today;
    const invRec1 = detId("inv:a:recovered-wame");
    await client.query(
      `INSERT INTO invoices (
         id, org_id, customer_id, site_id, kind, invoice_number, financial_year, status,
         issue_date, due_date, place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
         gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
         total_paise, paid_paise, balance_paise, reminder_opened_at, reminder_channel
       ) VALUES ($1,$2,$3,$4,'tax_invoice','SRK/26-27/0011','26-27','paid',$5,$6,'27',false,true,'998531',1800,3000000,270000,270000,0,0,3540000,3540000,0,$7,'wa_me')`,
      [invRec1, DEMO_IDS.orgA, customerIds["hotel_sagar"], siteIds["hotel_sagar"], addDays(today, -42), addDays(today, -12), `${addDays(recPayDate, -1)}T06:00:00Z`]
    );
    await client.query(
      `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status, confirmed_at)
       VALUES ($1,$2,$3,3540000,0,'bank','NEFT cleared after WhatsApp reminder',$4,'confirmed',now())`,
      [DEMO_IDS.orgA, invRec1, customerIds["hotel_sagar"], recPayDate]
    );

    const invRec2 = detId("inv:a:recovered-cloud");
    await client.query(
      `INSERT INTO invoices (
         id, org_id, customer_id, site_id, kind, invoice_number, financial_year, status,
         issue_date, due_date, place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
         gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
         total_paise, paid_paise, balance_paise, reminder_sent_at, reminder_channel
       ) VALUES ($1,$2,$3,$4,'tax_invoice','SRK/26-27/0012','26-27','paid',$5,$6,'27',false,true,'998531',1800,2000000,180000,180000,0,0,2360000,2360000,0,$7,'cloud_api')`,
      [invRec2, DEMO_IDS.orgA, customerIds["orion_tech"], siteIds["orion_tech"], addDays(today, -36), addDays(today, -6), `${addDays(recPayDate, -1)}T05:30:00Z`]
    );
    await client.query(
      `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status, confirmed_at)
       VALUES ($1,$2,$3,2360000,0,'upi','UPI paid after reminder',$4,'confirmed',now())`,
      [DEMO_IDS.orgA, invRec2, customerIds["orion_tech"], recPayDate]
    );

    // First invoice from the renewed Bharati Hospital contract — MUST NOT be double counted in Recovered!
    const invFromRenewal = detId("inv:a:bharati-renewal-inv");
    await client.query(
      `INSERT INTO invoices (
         id, org_id, customer_id, site_id, contract_id, kind, invoice_number, financial_year, status,
         issue_date, due_date, place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
         gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
         total_paise, paid_paise, balance_paise, is_from_renewal_contract, reminder_opened_at, reminder_channel
       ) VALUES ($1,$2,$3,$4,$5,'tax_invoice','SRK/26-27/0013','26-27','paid',$6,$7,'27',false,true,'998531',1800,3750000,337500,337500,0,0,4425000,4425000,0,true,$8,'wa_me')`,
      [invFromRenewal, DEMO_IDS.orgA, customerIds["bharati_hosp"], siteIds["bharati_hosp"], cRenewedNew, renewDate, addDays(renewDate, -1), `${addDays(renewDate, -2)}T05:00:00Z`]
    );
    await client.query(
      `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status, confirmed_at)
       VALUES ($1,$2,$3,4425000,0,'bank','Renewal first installment',$4,'confirmed',now())`,
      [DEMO_IDS.orgA, invFromRenewal, customerIds["bharati_hosp"], renewDate]
    );

    // Advance invoice counter to 14 for FY 26-27
    await client.query(
      `INSERT INTO invoice_counters (org_id, financial_year, next_seq) VALUES ($1, '26-27', 14), ($1, 'CN-26-27', 2)
       ON CONFLICT (org_id, financial_year) DO UPDATE SET next_seq = EXCLUDED.next_seq`,
      [DEMO_IDS.orgA]
    );

    // 11. Leads (10 leads: Priya Andheri 14m old, Rakesh Thane 2d old, rest across pipeline)
    const leadSpecs = [
      { key: "priya", name: "Priya", area: "Andheri", pest: "Termite", phone: "+915003010001", stage: "new", source: "indiamart", ageMin: 14, replied: false, val: 2400000 },
      { key: "rakesh", name: "Rakesh", area: "Thane", pest: "Cockroach", phone: "+915003010002", stage: "new", source: "website_form", ageMin: 60 * 48, replied: false, val: 650000 },
      { key: "sunita", name: "Sunita Rao", area: "Powai", pest: "Bed Bug", phone: "+915003010003", stage: "contacted", source: "manual", ageMin: 60 * 12, replied: true, val: 850000 },
      { key: "hotel_bay", name: "Hotel Bayview", area: "Colaba", pest: "Commercial Kitchen", phone: "+915003010004", stage: "inspection", source: "indiamart", ageMin: 60 * 72, replied: true, val: 5400000 },
      { key: "kiran_bake", name: "Kiran Bakery", area: "Vashi", pest: "Rodent", phone: "+915003010005", stage: "quoted", source: "paste", ageMin: 60 * 96, replied: true, val: 1800000 },
      { key: "mehta_res", name: "Mehta Residency", area: "Borivali", pest: "Mosquito", phone: "+915003010006", stage: "quoted", source: "website_form", ageMin: 60 * 120, replied: true, val: 3200000 },
      { key: "amit_flat", name: "Amit Verma", area: "Malad", pest: "Cockroach Gel", phone: "+915003010007", stage: "contacted", source: "manual", ageMin: 60 * 30, replied: true, val: 450000 },
      { key: "neha_off", name: "Neha Studios", area: "Bandra West", pest: "General Pest", phone: "+915003010008", stage: "inspection", source: "webhook", ageMin: 60 * 40, replied: true, val: 1500000 },
      { key: "desai_won", name: "Desai Clinic", area: "Dadar", pest: "General Pest", phone: "+915003010009", stage: "won", source: "manual", ageMin: 60 * 240, replied: true, val: 1200000 },
      { key: "old_lost", name: "Metro Cafe", area: "Kurla", pest: "Cockroach", phone: "+915003010010", stage: "lost", source: "indiamart", ageMin: 60 * 300, replied: true, val: 900000 },
    ];
    for (const l of leadSpecs) {
      const created = new Date(now.getTime() - l.ageMin * 60000).toISOString();
      await client.query(
        `INSERT INTO leads (id, org_id, name, phone, area, city, pest_type, source, stage, estimated_value_paise, first_replied_at, lost_reason, created_at)
         VALUES ($1,$2,$3,$4,$5,'Mumbai',$6,$7,$8,$9,$10,$11,$12)`,
        [
          detId(`lead:a:${l.key}`), DEMO_IDS.orgA, l.name, l.phone, l.area, l.pest, l.source, l.stage,
          l.val, l.replied ? new Date(now.getTime() - (l.ageMin - 5) * 60000).toISOString() : null,
          l.stage === "lost" ? "Chose cheaper quote" : null, created,
        ]
      );
    }

    // Seed activities & messages
    await client.query(
      `INSERT INTO messages (org_id, customer_id, entity_type, entity_id, channel, category, direction, status, body_preview, sent_at) VALUES
        ($1, $2, 'contract', $3, 'wa_me', 'utility', 'outbound', 'opened', 'Renewal quote sent to Bharati Care Hospital (opened in WhatsApp)', $4),
        ($1, $5, 'invoice', $6, 'wa_me', 'utility', 'outbound', 'opened', 'Overdue reminder sent to Hotel Sagar (opened in WhatsApp)', $7),
        ($1, $8, 'invoice', $9, 'cloud_api', 'utility', 'outbound', 'delivered', 'Overdue reminder delivered to Orion Tech Park (Cloud API)', $7)`,
      [
        DEMO_IDS.orgA,
        customerIds["bharati_hosp"], cRenewedOld, `${addDays(renewDate, -3)}T06:00:00Z`,
        customerIds["hotel_sagar"], invRec1, `${addDays(recPayDate, -1)}T06:00:00Z`,
        customerIds["orion_tech"], invRec2,
      ]
    );

    await client.query(
      `INSERT INTO activities (org_id, customer_id, site_id, actor_member_id, kind, summary) VALUES
        ($1, $2, $3, $4, 'renewal', 'Bharati Care Hospital accepted annual renewal of ₹1,77,000'),
        ($1, $5, $6, $4, 'payment', 'Recorded ₹35,400 bank receipt for Hotel Sagar (SRK/26-27/0011)'),
        ($1, $7, $8, $4, 'certificate', 'Issued certificate SRK-C-1010 for Green Acres CHS')`,
      [
        DEMO_IDS.orgA,
        customerIds["bharati_hosp"], siteIds["bharati_hosp"], DEMO_IDS.ownerA,
        customerIds["hotel_sagar"], siteIds["hotel_sagar"],
        customerIds["green_acres"], siteIds["green_acres"],
      ]
    );

    // Company B invoice (for isolation tests)
    await client.query(
      `INSERT INTO invoices (
         id, org_id, customer_id, site_id, kind, invoice_number, financial_year, status,
         issue_date, due_date, place_of_supply_state_code, is_inter_state, gst_applied, sac_code,
         gst_rate_bps, subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, balance_paise
       ) VALUES ($1,$2,$3,$4,'tax_invoice','SHK/26-27/0001','26-27','issued',$5,$6,'27',false,true,'998531',1800,5000000,450000,450000,0,0,5900000,5900000)`,
      [detId("inv:b:0"), DEMO_IDS.orgB, custBId, siteBId, addDays(today, -30), addDays(today, -10)]
    );

    console.log(
      `[seed] Seeded Suraksha Pest Solutions (120 customers, 80 contracts, 6 renewals at risk, 9 overdue invoices, 2 missed visits, 3 unassigned tomorrow, 10 leads, 8 products) + Shakti Pest Control (Company B).`
    );
    console.log(
      `[seed] Sample messy 200-row file generated: ${samplesSummary.uniqueCustomers} unique customers, ${samplesSummary.duplicateRowsSkipped} duplicates, expected At-Risk = ₹${samplesSummary.expectedAtRiskRupees.toLocaleString("en-IN")}.`
    );
  });
}
