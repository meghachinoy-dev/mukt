import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireOwner, requireStaff, handleApiError } from "@/lib/auth/session";
import { todayIST } from "@/lib/domain/dates";

export async function GET() {
  try {
    const session = await requireStaff();
    const today = todayIST();
    const products = await withOrgContext(session, async (client) => {
      const res = await client.query<{
        id: string;
        name: string;
        active_ingredient: string | null;
        registration_number: string;
        label_colour_class: "red" | "yellow" | "blue" | "green";
        unit: string;
        low_stock_threshold: string;
        label_safety_notes: string;
        batch_id: string | null;
        batch_number: string | null;
        expiry_date: string | null;
        quantity_on_hand: string | null;
      }>(
        `SELECT pr.id, pr.name, pr.active_ingredient, pr.registration_number,
                pr.label_colour_class, pr.unit, pr.low_stock_threshold::text,
                pr.label_safety_notes, b.id AS batch_id, b.batch_number,
                b.expiry_date::text, b.quantity_on_hand::text
         FROM products pr
         LEFT JOIN product_batches b ON b.product_id = pr.id AND b.org_id = pr.org_id
         WHERE pr.org_id = $1 AND pr.is_active = true
         ORDER BY pr.name ASC`,
        [session.orgId]
      );
      return res.rows.map((p) => {
        const qty = Number(p.quantity_on_hand ?? 0);
        const low = Number(p.low_stock_threshold ?? 0);
        return {
          ...p,
          low_stock_threshold: low,
          quantity_on_hand: qty,
          isExpired: Boolean(p.expiry_date && p.expiry_date < today),
          isLowStock: qty <= low,
        };
      });
    });
    return NextResponse.json({ products });
  } catch (err) {
    return handleApiError(err);
  }
}

const createProductSchema = z.object({
  name: z.string().min(1).max(160),
  activeIngredient: z.string().max(160).default(""),
  registrationNumber: z.string().max(100).default(""), // Strictly owner-entered; blank allowed
  labelColourClass: z.enum(["red", "yellow", "blue", "green"]),
  unit: z.string().min(1).max(30).default("ml"),
  lowStockThreshold: z.number().min(0).default(100),
  labelSafetyNotes: z.string().max(500).default(""), // Strictly owner-entered from label
  batchNumber: z.string().min(1).max(60),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantityOnHand: z.number().min(0).default(0),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireOwner();
    const body = createProductSchema.parse(await req.json());
    const created = await withOrgContext(session, async (client) => {
      const pRes = await client.query<{ id: string }>(
        `INSERT INTO products (org_id, name, active_ingredient, registration_number, label_colour_class, unit, low_stock_threshold, label_safety_notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          session.orgId, body.name, body.activeIngredient, body.registrationNumber,
          body.labelColourClass, body.unit, body.lowStockThreshold, body.labelSafetyNotes,
        ]
      );
      await client.query(
        `INSERT INTO product_batches (org_id, product_id, batch_number, expiry_date, quantity_on_hand, in_van)
         VALUES ($1,$2,$3,$4,$5,true)`,
        [session.orgId, pRes.rows[0].id, body.batchNumber, body.expiryDate, body.quantityOnHand]
      );
      return pRes.rows[0];
    });
    return NextResponse.json({ ok: true, id: created.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
