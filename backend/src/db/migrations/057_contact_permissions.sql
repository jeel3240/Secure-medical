-- Who may be texted or called - F01, 2026-12-26. docs/PERMISSIONS.md;
-- docs/MISSED-CALLS.md, "Who may be texted or called"; docs/SCHEMA.md,
-- `contact_permissions`.
--
-- Every phone the app holds gets its permissions - `call`, `text` - each with
-- where it came from and when (Jeel, 2026-12-26): a lead from EZ Texting may be
-- called and texted; a customer on an uploaded list called; a list customer who
-- pressed 2 texted, from then; someone who called us called. The client decided
-- that only leads from EZ Texting are texted. The DNC list still says no to both.
--
-- Add-only (docs/AUDIT.md): a grant is written once, by the event that gives it,
-- in that event's transaction, and never changed or deleted - the trigger refuses
-- both. Each names its event: an arrival, a list customer, or the call a 2 was
-- pressed on.
--
-- Filled here for everything already held: every arrival (028 gave every lead
-- one), every list customer with a phone, every 2 pressed - each grant dated by
-- its event. Nothing reads the table yet: texts are checked from F02, automated
-- calls from F04. The code before this deploy writes no grant, so a lead or list
-- taken in between it and F01's code has none until the code runs; F01's code
-- deploys with it.

CREATE TABLE contact_permissions (
  id               BIGSERIAL PRIMARY KEY,
  phone            TEXT NOT NULL,
  kind             TEXT NOT NULL,
  source           TEXT NOT NULL,
  arrival_id       BIGINT REFERENCES bucket_arrivals (id),
  list_customer_id INTEGER REFERENCES list_customers (id),
  call_id          INTEGER REFERENCES calls (id),
  granted_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contact_permissions_kind_known CHECK (kind IN ('call', 'text')),
  CONSTRAINT contact_permissions_source_known CHECK (source IN ('ezt_arrival', 'list_upload', 'pressed_2', 'called_us')),
  -- Each source names its own event, and only it.
  CONSTRAINT contact_permissions_names_its_event CHECK (
    CASE source
      WHEN 'ezt_arrival' THEN arrival_id IS NOT NULL AND list_customer_id IS NULL AND call_id IS NULL
      WHEN 'called_us'   THEN arrival_id IS NOT NULL AND list_customer_id IS NULL AND call_id IS NULL
      WHEN 'list_upload' THEN list_customer_id IS NOT NULL AND arrival_id IS NULL AND call_id IS NULL
      WHEN 'pressed_2'   THEN call_id IS NOT NULL AND arrival_id IS NULL AND list_customer_id IS NULL
    END
  ),
  -- What each source gives: EZ Texting both; an upload and a call to us a call; a 2 a text.
  CONSTRAINT contact_permissions_source_gives_kind CHECK (
    source = 'ezt_arrival'
    OR (source IN ('list_upload', 'called_us') AND kind = 'call')
    OR (source = 'pressed_2' AND kind = 'text')
  )
);

-- One grant of a kind per event.
CREATE UNIQUE INDEX contact_permissions_once_per_arrival ON contact_permissions (arrival_id, kind) WHERE arrival_id IS NOT NULL;
CREATE UNIQUE INDEX contact_permissions_once_per_customer ON contact_permissions (list_customer_id, kind) WHERE list_customer_id IS NOT NULL;
CREATE UNIQUE INDEX contact_permissions_once_per_call ON contact_permissions (call_id, kind) WHERE call_id IS NOT NULL;
-- How every check reads it: a phone, a kind.
CREATE INDEX contact_permissions_phone_idx ON contact_permissions (phone, kind);

CREATE TRIGGER contact_permissions_add_only BEFORE UPDATE OR DELETE ON contact_permissions
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- The fill, oldest first. An arrival from EZ Texting - any source but `called_in` -
-- gives both; one a call made (`called_in`, E04) a call.
INSERT INTO contact_permissions (phone, kind, source, arrival_id, granted_at)
SELECT l.phone, k.kind, CASE WHEN a.source = 'called_in' THEN 'called_us' ELSE 'ezt_arrival' END, a.id, a.arrived_at
FROM bucket_arrivals a
JOIN leads l ON l.id = a.lead_id
CROSS JOIN (VALUES ('call'), ('text')) AS k(kind)
WHERE a.source IS DISTINCT FROM 'called_in' OR k.kind = 'call'
ORDER BY a.id, k.kind;

INSERT INTO contact_permissions (phone, kind, source, list_customer_id, granted_at)
SELECT c.phone, 'call', 'list_upload', c.id, l.created_at
FROM list_customers c
JOIN call_lists l ON l.id = c.list_id
WHERE c.phone IS NOT NULL
ORDER BY c.id;

INSERT INTO contact_permissions (phone, kind, source, call_id, granted_at)
SELECT c.phone, 'text', 'pressed_2', k.id, COALESCE(k.pressed_at, k.started_at)
FROM calls k
JOIN list_customers c ON c.id = k.list_customer_id
WHERE k.key_pressed = '2' AND c.phone IS NOT NULL
ORDER BY k.id;
