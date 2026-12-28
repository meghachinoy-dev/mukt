import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { addDays, addMonthsAnchored, renewalStartDate, todayIST } from "@/lib/domain/dates";
import { calculateGst } from "@/lib/domain/gst";
import { formatInr, rupeesToPaise } from "@/lib/domain/money";
import { getMessageProvider } from "@/lib/messaging/provider";
import { loadTodaySummaryFromDb } from "@/lib/server/today-service";
import { APP_CONFIG } from "@/lib/config/app";

const schema = z.object({
  contractId: z.string().uuid(),
  upliftKind: z.enum(["keep", "plus_5", "plus_10", "custom"]).default("keep"),
  customPriceExGstRupees: z.number().min(0).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = schema.parse(await req.json());
    const today = todayIST();

    const result = await withOrgContext(session, async (client) => {
      const [cRes, orgRes, billRes] = await Promise.all([
        client.query<{
          id: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string | null;
          whatsapp_opted_out: boolean;
          site_id: string;
          site_name: string;
          site_state_code: string;
          title: string;
          end_date: string;
          price_ex_gst_paise: string;
          gst_rate_bps: number;
        }>(
          `SELECT c.id, c.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                  cu.whatsapp_opted_out, c.site_id, s.name AS site_name,
                  s.state_code AS site_state_code, c.title, c.end_date::text,
                  c.price_ex_gst_paise::text, c.gst_rate_bps
           FROM contracts c
           JOIN customers cu ON cu.id = c.customer_id
           JOIN sites s ON s.id = c.site_id
           WHERE c.id = $1 AND c.org_id = $2`,
          [body.contractId, session.orgId]
        ),
        client.query<{ state_code: string; gst_registered: boolean; name: string }>(
          `SELECT state_code, gst_registered, name FROM orgs WHERE id = $1`,
          [session.orgId]
        ),
        client.query<{
          gst_rate_bps: number;
          rounding_mode: "section_170_half_up" | "exact_paise";
          whatsapp_provider: "wa_me" | "cloud_api" | "fake";
        }>(`SELECT gst_rate_bps, rounding_mode, whatsapp_provider FROM org_billing_settings WHERE org_id = $1`, [session.orgId]),
      ]);

      const c = cRes.rows[0];
      if (!c) throw Object.assign(new Error("Contract not found."), { status: 404 });
      const org = orgRes.rows[0];
      const bill = billRes.rows[0];

      const baseExGst = Number(c.price_ex_gst_paise);
      const proposedExGst =
        body.upliftKind === "plus_5"
          ? Math.round((baseExGst * 105) / 100)
          : body.upliftKind === "plus_10"
            ? Math.round((baseExGst * 110) / 100)
            : body.upliftKind === "custom" && body.customPriceExGstRupees !== undefined
              ? rupeesToPaise(body.customPriceExGstRupees)
              : baseExGst;

      const gst = calculateGst({
        subtotalPaise: proposedExGst,
        gstRegistered: org.gst_registered,
        gstRateBps: bill.gst_rate_bps,
        supplierStateCode: org.state_code,
        placeOfSupplyStateCode: c.site_state_code,
        roundingMode: bill.rounding_mode,
      });

      const start = renewalStartDate(c.end_date, today);
      const end = addDays(addMonthsAnchored(start, 12), -1);

      const qRes = await client.query<{ id: string }>(
        `INSERT INTO quotes (
           org_id, contract_id, customer_id, site_id, uplift_kind, price_ex_gst_paise,
           gst_rate_bps, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise,
           proposed_start_date, proposed_end_date, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'sent')
         RETURNING id`,
        [
          session.orgId, c.id, c.customer_id, c.site_id, body.upliftKind,
          gst.subtotalPaise, gst.gstApplied ? bill.gst_rate_bps : 0,
          gst.cgstPaise, gst.sgstPaise, gst.igstPaise, gst.roundOffPaise,
          gst.totalPaise, start, end,
        ]
      );
      const quoteId = qRes.rows[0].id;

      // Always mint a brand-new hashed expiring public link on every share
      const rawToken = generateRandomToken(24);
      const expiresAt = new Date(
        Date.now() + APP_CONFIG.publicLinkExpiryDays.renewal_quote * 86400000
      );
      await client.query(
        `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at, created_by_member_id)
         VALUES ($1, 'renewal_quote', $2, $3, $4, $5)`,
        [session.orgId, quoteId, hashToken(rawToken), expiresAt.toISOString(), session.memberId]
      );

      const baseUrl =
        process.env.APP_BASE_URL || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
      const renewUrl = `${baseUrl}/renew/${encodeURIComponent(rawToken)}`;
      const msgText = `Hi ${c.customer_name}, your ${c.title} contract for ${c.site_name} is coming up for renewal (${formatInr(gst.totalPaise)}${gst.gstApplied ? " incl. GST" : ""}). Review last year's visits & accept in one tap: ${renewUrl}`;

      const provider = getMessageProvider(bill.whatsapp_provider, session.isDemo);
      const sendRes = c.customer_phone
        ? await provider.send({
            orgId: session.orgId,
            toPhone: c.customer_phone,
            body: msgText,
            category: "utility",
            optedOut: c.whatsapp_opted_out,
            hasConsent: true,
            isDemo: session.isDemo,
          })
        : { channel: provider.channel, status: "opened" as const, estimatedCostInr: 0, waMeUrl: undefined, blockedReason: undefined };

      if (sendRes.status !== "blocked") {
        await client.query(
          `UPDATE contracts
           SET waiting_on_customer = true,
               renewal_reminder_channel = $2,
               renewal_reminder_opened_at = CASE WHEN $3 = 'opened' THEN now() ELSE renewal_reminder_opened_at END,
               renewal_reminder_sent_at = CASE WHEN $3 IN ('sent','delivered') THEN now() ELSE renewal_reminder_sent_at END,
               touched_after_import = true,
               updated_at = now()
           WHERE id = $1 AND org_id = $4`,
          [c.id, sendRes.channel, sendRes.status, session.orgId]
        );
      }

      await client.query(
        `INSERT INTO messages (org_id, customer_id, entity_type, entity_id, channel, category, direction, status, body_preview, estimated_cost_inr, error_reason)
         VALUES ($1,$2,'quote',$3,$4,'utility','outbound',$5,$6,$7,$8)`,
        [
          session.orgId, c.customer_id, quoteId, sendRes.channel, sendRes.status,
          msgText.slice(0, 240), sendRes.estimatedCostInr, sendRes.blockedReason ?? null,
        ]
      );
      await client.query(
        `INSERT INTO activities (org_id, customer_id, site_id, actor_member_id, kind, summary, entity_type, entity_id)
         VALUES ($1,$2,$3,$4,'renewal',$5,'quote',$6)`,
        [
          session.orgId, c.customer_id, c.site_id, session.memberId,
          `Renewal quote ${formatInr(gst.totalPaise)} created (${sendRes.channel}: ${sendRes.status})`, quoteId,
        ]
      );

      const summary = await loadTodaySummaryFromDb(client, session.orgId);
      return {
        ok: true,
        quoteId,
        renewUrl,
        totalPaise: gst.totalPaise,
        channel: sendRes.channel,
        status: sendRes.status,
        waMeUrl: sendRes.waMeUrl,
        blockedReason: sendRes.blockedReason,
        summary,
      };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
