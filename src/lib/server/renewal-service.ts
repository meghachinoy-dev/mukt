import type { DbClient } from "@/lib/db";
import { addDays, generateContractVisits, todayIST } from "@/lib/domain/dates";

export interface AcceptRenewalOutcome {
  alreadyAccepted: boolean;
  newContractId: string;
  newInvoiceId: string;
  visitsCreated: number;
}

/**
 * Transactional, double-tap-safe renewal acceptance.
 * Locks the quote row `FOR UPDATE` so concurrent double-taps produce exactly ONE
 * contract, ONE set of visits, and ONE first invoice (`is_from_renewal_contract = true`).
 * Cancels all pending renewal reminder jobs for the old contract immediately.
 */
export async function acceptRenewalQuoteInTx(
  client: DbClient,
  quoteId: string
): Promise<AcceptRenewalOutcome> {
  const qRes = await client.query<{
    id: string;
    org_id: string;
    contract_id: string;
    customer_id: string;
    site_id: string;
    price_ex_gst_paise: string;
    gst_rate_bps: number;
    cgst_paise: string;
    sgst_paise: string;
    igst_paise: string;
    round_off_paise: string;
    total_paise: string;
    proposed_start_date: string;
    proposed_end_date: string;
    status: string;
    new_contract_id: string | null;
    new_invoice_id: string | null;
  }>(
    `SELECT id, org_id, contract_id, customer_id, site_id, price_ex_gst_paise, gst_rate_bps,
            cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise,
            proposed_start_date::text AS proposed_start_date,
            proposed_end_date::text AS proposed_end_date,
            status, new_contract_id, new_invoice_id
     FROM quotes WHERE id = $1 FOR UPDATE`,
    [quoteId]
  );
  const q = qRes.rows[0];
  if (!q) throw Object.assign(new Error("Quote not found."), { status: 404 });

  if (q.status === "accepted" && q.new_contract_id && q.new_invoice_id) {
    return {
      alreadyAccepted: true,
      newContractId: q.new_contract_id,
      newInvoiceId: q.new_invoice_id,
      visitsCreated: 0,
    };
  }
  if (q.status === "declined") {
    throw Object.assign(new Error("This quote was already declined."), { status: 409 });
  }

  const oldContractRes = await client.query<{
    title: string;
    template_id: string | null;
    visits_total: number;
    cadence: "fortnightly" | "monthly" | "quarterly" | "half_yearly" | "annual" | "one_time" | "custom";
    interval_days: number | null;
    payment_terms: string;
  }>(`SELECT title, template_id, visits_total, cadence, interval_days, payment_terms FROM contracts WHERE id = $1`, [q.contract_id]);
  const orgRes = await client.query<{ state_code: string; gst_registered: boolean; sunday_rule: "keep" | "next_working_day" | "previous_working_day"; holiday_rule: "keep" | "next_working_day" | "previous_working_day" }>(`SELECT state_code, gst_registered, sunday_rule, holiday_rule FROM orgs WHERE id = $1`, [q.org_id]);
  const billRes = await client.query<{ sac_code: string }>(`SELECT sac_code FROM org_billing_settings WHERE org_id = $1`, [q.org_id]);
  const siteRes = await client.query<{ state_code: string }>(`SELECT state_code FROM sites WHERE id = $1`, [q.site_id]);
  const holRes = await client.query<{ holiday_date: string }>(`SELECT holiday_date::text FROM holidays WHERE org_id = $1`, [q.org_id]);

  const oldC = oldContractRes.rows[0];
  const org = orgRes.rows[0];
  const today = todayIST();

  // 1. Create new contract
  const newCRes = await client.query<{ id: string }>(
    `INSERT INTO contracts (
       org_id, customer_id, site_id, template_id, title, start_date, end_date,
       visits_total, cadence, interval_days, payment_terms, price_ex_gst_paise,
       gst_rate_bps, value_incl_gst_paise, status, renewed_from_contract_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15)
     RETURNING id`,
    [
      q.org_id, q.customer_id, q.site_id, oldC.template_id, oldC.title,
      q.proposed_start_date, q.proposed_end_date, oldC.visits_total, oldC.cadence,
      oldC.interval_days, oldC.payment_terms, Number(q.price_ex_gst_paise),
      q.gst_rate_bps, Number(q.total_paise), q.contract_id,
    ]
  );
  const newContractId = newCRes.rows[0].id;

  // 2. Generate full term visits
  const generated = generateContractVisits({
    startDate: q.proposed_start_date,
    endDate: q.proposed_end_date,
    visitsTotal: oldC.visits_total,
    cadence: oldC.cadence,
    intervalDays: oldC.interval_days,
    sundayRule: org.sunday_rule,
    holidayRule: org.holiday_rule,
    holidays: holRes.rows.map((h) => h.holiday_date),
  });
  for (const v of generated) {
    const vRes = await client.query<{ id: string }>(
      `INSERT INTO visits (org_id, contract_id, customer_id, site_id, sequence_number, sequence_total, scheduled_date, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled') RETURNING id`,
      [q.org_id, newContractId, q.customer_id, q.site_id, v.sequenceNumber, v.sequenceTotal, v.scheduledDate]
    );
    await client.query(
      `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, areas_treated)
       VALUES ($1,$2,$3,$4)`,
      [vRes.rows[0].id, q.org_id, oldC.title, ["Kitchen", "Bathrooms"]]
    );
  }

  // 3. Create first invoice marked is_from_renewal_contract = true (never double counted in Recovered!)
  const isInterState = org.state_code !== siteRes.rows[0].state_code;
  const invRes = await client.query<{ id: string }>(
    `INSERT INTO invoices (
       org_id, customer_id, site_id, contract_id, kind, status, due_date,
       place_of_supply_state_code, is_inter_state, gst_applied, sac_code, gst_rate_bps,
       subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise,
       balance_paise, is_from_renewal_contract
     ) VALUES ($1,$2,$3,$4,'tax_invoice','draft',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16,true)
     RETURNING id`,
    [
      q.org_id, q.customer_id, q.site_id, newContractId, addDays(today, 15),
      siteRes.rows[0].state_code, isInterState, q.gst_rate_bps > 0, billRes.rows[0]?.sac_code || "998531",
      q.gst_rate_bps, Number(q.price_ex_gst_paise), Number(q.cgst_paise), Number(q.sgst_paise),
      Number(q.igst_paise), Number(q.round_off_paise), Number(q.total_paise),
    ]
  );
  const newInvoiceId = invRes.rows[0].id;
  await client.query(
    `INSERT INTO invoice_lines (org_id, invoice_id, description, sac_code, quantity, unit_price_paise, taxable_paise)
     VALUES ($1,$2,$3,$4,1,$5,$5)`,
    [q.org_id, newInvoiceId, `${oldC.title} (Renewal)`, billRes.rows[0]?.sac_code || "998531", Number(q.price_ex_gst_paise)]
  );

  // 4. Mark old contract renewed & stop all pending reminders immediately
  await client.query(
    `UPDATE contracts
     SET status = 'renewed', accepted_renewal_at = now(), renewed_by_contract_id = $2,
         waiting_on_customer = false, updated_at = now()
     WHERE id = $1`,
    [q.contract_id, newContractId]
  );
  await client.query(
    `UPDATE quotes SET status = 'accepted', accepted_at = now(), new_contract_id = $2, new_invoice_id = $3
     WHERE id = $1`,
    [q.id, newContractId, newInvoiceId]
  );
  await client.query(
    `UPDATE jobs SET status = 'cancelled', updated_at = now()
     WHERE org_id = $1 AND payload->>'contractId' = $2 AND status = 'pending'`,
    [q.org_id, q.contract_id]
  );
  await client.query(
    `INSERT INTO activities (org_id, customer_id, site_id, kind, summary, entity_type, entity_id)
     VALUES ($1,$2,$3,'renewal',$4,'contract',$5)`,
    [q.org_id, q.customer_id, q.site_id, `Renewal accepted for ${oldC.title}`, newContractId]
  );

  return {
    alreadyAccepted: false,
    newContractId,
    newInvoiceId,
    visitsCreated: generated.length,
  };
}
