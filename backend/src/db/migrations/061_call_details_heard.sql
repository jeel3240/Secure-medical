-- What Seri heard on a call - F13, 2026-12-26. docs/AI-AGENT.md, "What she keeps";
-- docs/MISSED-CALLS.md, "What is saved"; docs/SCHEMA.md, `call_details_heard`.
--
-- On a call to us nobody took, Seri takes down what we do not hold - a name, an
-- email, and from a hidden number a number (F12) - each kept the moment she hears
-- it, while the call goes on: one row per detail, with whether she read it back and
-- they confirmed it. A detail heard again - spelled differently, then confirmed -
-- is a new row; nothing is changed or deleted (docs/AUDIT.md): what she heard is
-- kept as she heard it, whatever a lead's own fields say (F15 fills only empty ones).
--
-- Nothing writes it until Seri answers a call to us (F19). No other row changes.

CREATE TABLE call_details_heard (
  id         BIGSERIAL PRIMARY KEY,
  call_id    INTEGER NOT NULL CONSTRAINT call_details_heard_call_fk REFERENCES calls (id),
  field      TEXT NOT NULL CONSTRAINT call_details_heard_field_known
               CHECK (field IN ('first_name', 'last_name', 'email', 'callback_number')),
  value      TEXT NOT NULL CONSTRAINT call_details_heard_value_length CHECK (length(value) BETWEEN 1 AND 200),
  confirmed  BOOLEAN NOT NULL DEFAULT false,
  heard_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX call_details_heard_call_idx ON call_details_heard (call_id, id);

CREATE TRIGGER call_details_heard_add_only BEFORE UPDATE OR DELETE ON call_details_heard
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
