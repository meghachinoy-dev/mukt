-- Mukt Row Level Security migration 0002
-- Non-superuser role `mukt_app` is used for all authenticated app queries.
-- Helper functions support both Postgres session vars (app.org_id / app.member_id / app.role)
-- and Supabase JWT claims if deployed directly on Supabase.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mukt_app') THEN
    CREATE ROLE mukt_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO mukt_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mukt_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO mukt_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mukt_app;

-- Never allow mukt_app direct access to auth secrets tables
REVOKE ALL ON auth_users, magic_links, auth_sessions FROM mukt_app;

CREATE OR REPLACE FUNCTION app_org_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.org_id', true), '')::uuid,
    NULLIF(current_setting('request.jwt.claims', true)::jsonb->>'org_id', '')::uuid
  );
$$;

CREATE OR REPLACE FUNCTION app_member_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.member_id', true), '')::uuid,
    NULLIF(current_setting('request.jwt.claims', true)::jsonb->>'member_id', '')::uuid
  );
$$;

CREATE OR REPLACE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true)::jsonb->>'app_role', '')
  );
$$;

-- Helper: enable & force RLS on every business table
DO $$
DECLARE
  t text;
  all_tables text[] := ARRAY[
    'orgs', 'org_billing_settings', 'members', 'devices', 'imports',
    'customers', 'sites', 'pest_site_details', 'leads',
    'contract_templates', 'contracts', 'pest_contract_details',
    'products', 'product_batches',
    'visits', 'pest_visit_details', 'visit_products', 'visit_media',
    'certificates', 'quotes', 'invoice_counters', 'invoices', 'invoice_lines',
    'credit_notes', 'payments', 'message_templates', 'messages', 'consents',
    'activities', 'audit_log', 'holidays', 'jobs', 'public_links'
  ];
BEGIN
  FOREACH t IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────
-- ORGS (non-financial metadata readable by all members in org; writable by owner)
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS orgs_select ON orgs;
CREATE POLICY orgs_select ON orgs FOR SELECT
  USING (id = app_org_id());

DROP POLICY IF EXISTS orgs_update_owner ON orgs;
CREATE POLICY orgs_update_owner ON orgs FOR UPDATE
  USING (id = app_org_id() AND app_role() = 'owner')
  WITH CHECK (id = app_org_id() AND app_role() = 'owner');

-- ─────────────────────────────────────────────────────────────
-- OWNER & OFFICE ONLY TABLES (strictly ZERO policies for technician)
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  t text;
  staff_tables text[] := ARRAY[
    'org_billing_settings', 'imports', 'leads',
    'contract_templates', 'contracts', 'pest_contract_details',
    'quotes', 'invoice_counters', 'invoices', 'invoice_lines',
    'credit_notes', 'payments', 'message_templates', 'messages',
    'consents', 'activities', 'audit_log', 'holidays', 'jobs', 'public_links'
  ];
BEGIN
  FOREACH t IN ARRAY staff_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_staff_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL USING (org_id = app_org_id() AND app_role() IN (''owner'', ''office'')) WITH CHECK (org_id = app_org_id() AND app_role() IN (''owner'', ''office''))',
      t || '_staff_all', t
    );
  END LOOP;
END $$;

-- Audit log is append-only for office; owner/office can read/insert, no UPDATE/DELETE
DROP POLICY IF EXISTS audit_log_staff_all ON audit_log;
CREATE POLICY audit_log_read ON audit_log FOR SELECT
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY audit_log_insert ON audit_log FOR INSERT
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office', 'technician'));

-- Restrict sensitive billing settings updates to owner only (office can read)
DROP POLICY IF EXISTS org_billing_settings_staff_all ON org_billing_settings;
CREATE POLICY org_billing_settings_read ON org_billing_settings FOR SELECT
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY org_billing_settings_write ON org_billing_settings FOR ALL
  USING (org_id = app_org_id() AND app_role() = 'owner')
  WITH CHECK (org_id = app_org_id() AND app_role() = 'owner');

-- ─────────────────────────────────────────────────────────────
-- MEMBERS & DEVICES
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS members_select ON members;
CREATE POLICY members_select ON members FOR SELECT
  USING (
    org_id = app_org_id() AND (
      app_role() IN ('owner', 'office') OR id = app_member_id()
    )
  );
CREATE POLICY members_write_owner ON members FOR ALL
  USING (org_id = app_org_id() AND app_role() = 'owner')
  WITH CHECK (org_id = app_org_id() AND app_role() = 'owner');

DROP POLICY IF EXISTS devices_select ON devices;
CREATE POLICY devices_select ON devices FOR SELECT
  USING (
    org_id = app_org_id() AND (
      app_role() = 'owner' OR member_id = app_member_id()
    )
  );
CREATE POLICY devices_write_owner ON devices FOR ALL
  USING (org_id = app_org_id() AND app_role() = 'owner')
  WITH CHECK (org_id = app_org_id() AND app_role() = 'owner');

-- ─────────────────────────────────────────────────────────────
-- VISITS & FIELD TABLES (technician strictly sees own visits only)
-- ─────────────────────────────────────────────────────────────
CREATE POLICY visits_staff ON visits FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));

CREATE POLICY visits_tech_select ON visits FOR SELECT
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND (technician_member_id = app_member_id() OR completed_by_member_id = app_member_id())
  );

CREATE POLICY visits_tech_update ON visits FOR UPDATE
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND (technician_member_id = app_member_id() OR completed_by_member_id = app_member_id())
  )
  WITH CHECK (
    org_id = app_org_id() AND app_role() = 'technician'
    AND (technician_member_id = app_member_id() OR completed_by_member_id = app_member_id())
  );

-- Pest visit details
CREATE POLICY pest_visit_details_staff ON pest_visit_details FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY pest_visit_details_tech ON pest_visit_details FOR ALL
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = pest_visit_details.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  )
  WITH CHECK (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = pest_visit_details.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );

-- Visit products
CREATE POLICY visit_products_staff ON visit_products FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY visit_products_tech ON visit_products FOR ALL
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = visit_products.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  )
  WITH CHECK (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = visit_products.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );

-- Visit media
CREATE POLICY visit_media_staff ON visit_media FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY visit_media_tech ON visit_media FOR ALL
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = visit_media.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  )
  WITH CHECK (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = visit_media.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );

-- ─────────────────────────────────────────────────────────────
-- CUSTOMERS & SITES (technician sees ONLY customers/sites tied to their visits)
-- ─────────────────────────────────────────────────────────────
CREATE POLICY customers_staff ON customers FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY customers_tech_select ON customers FOR SELECT
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.customer_id = customers.id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );

CREATE POLICY sites_staff ON sites FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY sites_tech_select ON sites FOR SELECT
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.site_id = sites.id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );

CREATE POLICY pest_site_details_staff ON pest_site_details FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY pest_site_details_tech_select ON pest_site_details FOR SELECT
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.site_id = pest_site_details.site_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );

-- ─────────────────────────────────────────────────────────────
-- PRODUCTS, BATCHES, CERTIFICATES (no price columns; tech reads products/batches & own certs)
-- ─────────────────────────────────────────────────────────────
CREATE POLICY products_staff ON products FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY products_tech_select ON products FOR SELECT
  USING (org_id = app_org_id() AND app_role() = 'technician');

CREATE POLICY product_batches_staff ON product_batches FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY product_batches_tech_select ON product_batches FOR SELECT
  USING (org_id = app_org_id() AND app_role() = 'technician');
CREATE POLICY product_batches_tech_decrement ON product_batches FOR UPDATE
  USING (org_id = app_org_id() AND app_role() = 'technician')
  WITH CHECK (org_id = app_org_id() AND app_role() = 'technician');

CREATE POLICY certificates_staff ON certificates FOR ALL
  USING (org_id = app_org_id() AND app_role() IN ('owner', 'office'))
  WITH CHECK (org_id = app_org_id() AND app_role() IN ('owner', 'office'));
CREATE POLICY certificates_tech_select ON certificates FOR SELECT
  USING (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = certificates.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );
CREATE POLICY certificates_tech_insert ON certificates FOR INSERT
  WITH CHECK (
    org_id = app_org_id() AND app_role() = 'technician'
    AND EXISTS (
      SELECT 1 FROM visits v
      WHERE v.id = certificates.visit_id AND v.org_id = app_org_id()
        AND (v.technician_member_id = app_member_id() OR v.completed_by_member_id = app_member_id())
    )
  );
