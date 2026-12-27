-- TEMPLATE, not a migration - docs/ADD-A-BUCKET.md (B44).
--
-- Copy it to backend/src/db/migrations/<next number>_<bucket key>_bucket.sql
-- (WORKFLOW.md, "Migrations"), replace this header with the migration's own -
-- what it adds, the ticket, the date, where the client's words came from - and
-- change every value below to the client's: the keys, every word in quotes, the
-- points. As it is, it adds a made-up bucket, "Example";
-- `backend/scripts/bucket-template-live-check.ts` runs it so, and walks a lead
-- through its flow, so a template that no longer fits the database fails that
-- check rather than the next bucket's migration.
--
-- One migration that only inserts rows: the bucket - its missed-call text and
-- line, its call lines - and its flow, the flow's questions and their choices.
-- Everything starts off: its texts (`texts_on`) and its calls (`calls_on`) -
-- the one switch for Seri's calls since B58 - by their defaults, and no
-- knowledge pack. No robot script: a new bucket's calls are Seri's (Jeel,
-- 2026-11-27).
--
-- Not here:
-- - Its knowledge pack. `knowledge_key` is set by a migration of its own,
--   shipped with the pack's code or after it: the api refuses to start while a
--   bucket names a pack it was not built with (AI-KNOWLEDGE.md, "Packs").
-- - Its switches - a person's, by a command or on Admin > Configuration, each
--   recorded in the activity log; never a migration.
-- - Its EZ Texting groups: its main group set by `npm run bucket -- group` on
--   each environment, its in-app group found or made by the app (B21, B24).
--
-- The gate in docs/ADD-A-BUCKET.md, "Before you start", is met: Phase 8 is on
-- production since 2026-12-12 (B46).

-- 1. The bucket --------------------------------------------------------------
--
-- `key`: small letters, digits and underscores - code and the logs name it; it
-- never changes. `name`: what the screens show.
-- Every line said or texted here names the client's brand, except the stop
-- words and line, the hold and busy lines and the voice: those are antibiotics',
-- with no brand in them - change them only if the client asks.
-- Filled in when used: {first_name} in a text, {callback_number} read digit by
-- digit, {place} the lead's place in line (the database refuses a
-- `hold_place_body` without it), {called_day} the day a caller rang - "yesterday",
-- "on Friday" - in the next-day voicemail.
INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body,
                     voicemail_body, link_text, voice, hold_body, hold_next_body, hold_place_body, busy_body,
                     call_back_voicemail_body)
VALUES (
  'example',
  'Example',
  -- missed_call_text: texted to a lead whose call to us nobody answered.
  'Example Clinic: Sorry we missed your call. A team member will call you back shortly.',
  -- missed_call_speech: what that caller hears before the call ends.
  'Thank you for calling Example Clinic. Our team member is not available right now, and will call you back shortly. Goodbye.',
  -- opt_out_words, opt_out_body: words that stop a call on any step - or the
  -- key 9 - and the line said then.
  ARRAY['stop calling', 'stop', 'remove me', 'take me off', 'do not call', 'don''t call', 'unsubscribe'],
  'Okay, we will not call you again. Goodbye.',
  -- voicemail_body: left after the beep.
  'Hi, this is Seri calling from Example Clinic with a quick message about our offer. Please call us back at {callback_number}. Thanks, and have a great day!',
  -- link_text: texted on a "yes" to the link, on a call.
  'Example Clinic: Here is your link to our offer: https://www.example.com/offer Reply STOP to opt out.',
  -- voice: the voice Twilio says every line of a call in.
  'Google.en-US-Chirp3-HD-Leda',
  -- hold_body, hold_next_body, hold_place_body: a "yes" put on hold, and the
  -- lead's place in line.
  'All our agents are on other calls. Please stay on the line.',
  'You are next.',
  'You are number {place} in line.',
  -- busy_body: a "yes" nobody took, and nobody coming.
  'All our agents are busy right now. An agent will call you back shortly.',
  -- call_back_voicemail_body: left when Seri's next-day call reaches a machine (F28) -
  -- {first_name} ("Hi Ana," or, with no name, "Hi,"), {called_day}, {callback_number}
  -- (required). No offer in it.
  'Hi {first_name}, this is Seri from Example Clinic. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!'
);

-- 2. Its flow ------------------------------------------------------------------
--
-- FLOWS.md has every rule a flow keeps ("How to add one" and "Rules"). Active:
-- the bucket's only flow, the one its leads are given. Its `key` is unique among
-- all flows - the bucket's key will do.
-- The points: `responded_points` and `completed_points`, plus the best answer to
-- each question, reach exactly 100 - here 10 + 10 + 30 + 50 - and never more;
-- HOT starts at 75 (`tiers`).
INSERT INTO flows (key, name, responded_points, completed_points, review_body, is_active, bucket_id)
SELECT 'example', 'Example Clinic offer', 10, 10,
       -- review_body: sent after a second reply that is not one of the choices.
       'Thanks! An Example Clinic representative will follow up with you directly.',
       true, id
FROM buckets WHERE key = 'example';

-- Keys `q1`, `q2`... (`q1-a` for a sub-question); positions in tens, a
-- sub-question behind its parent (11). The first question introduces itself:
-- the sender, the reason for the text and the opt-out.
INSERT INTO flow_questions (flow_id, key, position, body, clarify_body, heading)
SELECT f.id, q.key, q.position, q.body, q.clarify_body, q.heading
FROM flows f, (VALUES
  ('q1', 10,
   'Example Clinic: Hi {first_name}, did you recently ask about our offer? Reply 1. Yes, 2. No. Reply STOP to opt out.',
   'Sorry, please reply 1 for Yes or 2 for No.',
   'Requested info'),
  ('q2', 20,
   'How would you like to go on? Reply 1. Talk to an agent, 2. Order online.',
   'Sorry, please reply 1 to talk to an agent or 2 to order online.',
   'Next step')
) AS q(key, position, body, clarify_body, heading)
WHERE f.key = 'example';

-- Each choice leads to a later question (`next_key`) or ends the flow
-- (`ending`: completed, offers, wants_contact or declined) - exactly one. Its
-- reply and the next question go out as one text: keep the two under 160
-- characters. `words` are also taken as the whole reply, in any case; never
-- STOP, HELP or INFO, which EZ Texting answers itself.
INSERT INTO flow_choices (flow_id, question_id, choice, label, words, points, reply_body, next_question_id, ending)
SELECT f.id, q.id, c.choice, c.label, c.words, c.points, c.reply_body, nq.id, c.ending
FROM flows f
JOIN (VALUES
  ('q1', '1', 'Yes', ARRAY['yes', 'y', 'yeah', 'yep', 'sure', 'ok', 'okay'], 30,
   'Great!', 'q2', NULL),
  ('q1', '2', 'No', ARRAY['no', 'n', 'nope', 'nah', 'no thanks', 'no thank you'], 0,
   'No problem. Thanks for your time.', NULL, 'declined'),
  ('q2', '1', 'Talk to an agent', ARRAY['agent', 'talk', 'call', 'call me', 'talk to an agent'], 50,
   'Thanks! An Example Clinic representative will contact you shortly.', NULL, 'completed'),
  ('q2', '2', 'Order online', ARRAY['online', 'order', 'order online'], 20,
   'Great! Start here: https://www.example.com/offer', NULL, 'completed')
) AS c(question, choice, label, words, points, reply_body, next_key, ending) ON true
JOIN flow_questions q ON q.flow_id = f.id AND q.key = c.question
LEFT JOIN flow_questions nq ON nq.flow_id = f.id AND nq.key = c.next_key
WHERE f.key = 'example';
