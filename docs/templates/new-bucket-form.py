#!/usr/bin/env python3
"""
The new bucket request form - docs/ADD-A-BUCKET.md, "Before you start".

Makes docs/templates/NEW-BUCKET-FORM.pdf: a fillable PDF the client fills in
for each new bucket and sends back, and a developer builds the bucket from it
(ADD-A-BUCKET.md, "Steps"). Run it again whenever what a bucket needs changes,
and commit the PDF with it:

    python3 -m pip install reportlab     # reportlab==4.2.5 on Python 3.9
    python3 docs/templates/new-bucket-form.py

What Seri is asked, her shared rules and her campaign's examples are read from
antibiotics' pack (backend/src/ai/knowledge/antibiotics/), so the form lists
what she knows today. The other examples are antibiotics' lines as migrations
012, 033 and 035 set them, copied here.
"""

import json
import re
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

VERSION = '2026-12-06'
HERE = Path(__file__).resolve().parent
PACK = HERE.parents[1] / 'backend' / 'src' / 'ai' / 'knowledge' / 'antibiotics'
OUT = HERE / 'NEW-BUCKET-FORM.pdf'

# Antibiotics' lines today (012_flows.sql, 033_missed_call_per_bucket.sql,
# 035_call_lines_per_bucket.sql) - shown as examples, never filled in.
ANTIBIOTICS = {
    'name': 'Antibiotics',
    'link': 'https://www.edrugstore.com/anti-ez',
    'q1': 'eDrugstore: Hi {first_name}, did you recently request more info about ordering '
          'antibiotics online? Reply 1. Yes, 2. No. Reply STOP to opt out.',
    'voicemail': "Hi, this is Seri calling from eDrugstore with a quick message - we're offering "
                 "antibiotics at 25% off right now. We'd love to connect. Please call us back at "
                 '{callback_number}. Thanks, and have a great day!',
    'link_text': 'eDrugstore: Here is your link to see our medications at discount prices: '
                 'https://www.edrugstore.com/anti-ez Reply STOP to opt out.',
    'missed_text': 'eDrugstore: Sorry we missed your call. A team member will call you back shortly.',
    'missed_speech': 'Thank you for calling eDrugstore. Our team member is not available right now, '
                     'and will call you back shortly. Goodbye.',
}

# Said the same on every bucket's calls, so the client is not asked for them:
# the introduction and the offer come from section E1, the rest are ours.
NOT_ASKED = {'why_calling', 'offer', 'medical_web', 'customer_service', 'medical_question',
             'upset', 'personal_info', 'emergency'}

QUESTIONS = 6
CHOICES = 4
PRODUCTS = 30
EXTRA_ANSWERS = 4

NAVY = HexColor('#0f2942')
INK = HexColor('#1f2933')
GREY = HexColor('#5f6b7a')
LINE = HexColor('#b8c2cf')
FILL = HexColor('#f4f7fb')
TINT = HexColor('#e6edf5')

W, H = letter
M = 48
CW = W - 2 * M
TOP = H - M
BOTTOM = M + 30
GAP = 10

STYLE = {
    'title': ParagraphStyle('title', fontName='Helvetica-Bold', fontSize=22, leading=26, textColor=NAVY),
    'subtitle': ParagraphStyle('subtitle', fontName='Helvetica', fontSize=11.5, leading=15, textColor=GREY),
    'h2': ParagraphStyle('h2', fontName='Helvetica-Bold', fontSize=12, leading=15, textColor=NAVY),
    'body': ParagraphStyle('body', fontName='Helvetica', fontSize=9.5, leading=13, textColor=INK),
    'bullet': ParagraphStyle('bullet', fontName='Helvetica', fontSize=9.5, leading=13, textColor=INK,
                             leftIndent=12, bulletIndent=2),
    'label': ParagraphStyle('label', fontName='Helvetica-Bold', fontSize=9.5, leading=12, textColor=INK),
    'rule': ParagraphStyle('rule', fontName='Helvetica', fontSize=8.5, leading=11, textColor=GREY),
    'example': ParagraphStyle('example', fontName='Helvetica-Oblique', fontSize=8.5, leading=11, textColor=GREY),
    'cell': ParagraphStyle('cell', fontName='Helvetica-Bold', fontSize=8, leading=10, textColor=NAVY),
    'small': ParagraphStyle('small', fontName='Helvetica', fontSize=8.5, leading=11, textColor=INK),
}


def load_pack():
    answers = json.loads((PACK / 'answers.json').read_text())
    campaign = json.loads((PACK / 'campaign.json').read_text())
    products = json.loads((PACK / 'products.json').read_text())
    return answers, campaign, products


def esc(text):
    return escape(text)


class Form:
    def __init__(self, path, total=None):
        self.c = canvas.Canvas(str(path), pagesize=letter)
        self.c.setTitle('New bucket request')
        self.c.setSubject('Everything we need from you to add a new bucket')
        self.c.setCreator('docs/templates/new-bucket-form.py')
        self.page = 1
        self.total = total
        self.y = TOP

    # -- the page ------------------------------------------------------------

    def footer(self):
        c = self.c
        c.setStrokeColor(LINE)
        c.setLineWidth(0.5)
        c.line(M, M + 10, W - M, M + 10)
        c.setFont('Helvetica', 8)
        c.setFillColor(GREY)
        c.drawString(M, M, f'New bucket request  ·  form version {VERSION}')
        of = f' of {self.total}' if self.total else ''
        c.drawRightString(W - M, M, f'Page {self.page}{of}')

    def new_page(self):
        self.footer()
        self.c.showPage()
        self.page += 1
        self.y = TOP

    def need(self, h):
        if self.y - h < BOTTOM:
            self.new_page()

    def finish(self):
        self.footer()
        self.c.save()
        return self.page

    # -- text ------------------------------------------------------------------

    def para(self, text, style='body', gap=4, x=M, width=CW):
        p = Paragraph(text, STYLE[style])
        _, h = p.wrap(width, 2000)
        self.need(h)
        p.drawOn(self.c, x, self.y - h)
        self.y -= h + gap

    def bullets(self, items, gap=3):
        for item in items:
            self.para(item if item.startswith('<bullet>') else f'<bullet>&bull;</bullet>{item}', 'bullet', gap)
        self.y -= 4

    def section(self, letter_, title, intro=None):
        self.need(90)
        c = self.c
        c.setFillColor(NAVY)
        c.rect(M, self.y - 24, CW, 24, stroke=0, fill=1)
        c.setFillColor(white)
        c.setFont('Helvetica-Bold', 12.5)
        c.drawString(M + 10, self.y - 16.5, f'{letter_}    {title}')
        self.y -= 34
        if intro:
            self.para(intro, gap=8)

    def subhead(self, text, keep=60):
        self.need(22 + keep)
        self.y -= 4
        self.para(text, 'h2', gap=6)

    def band(self, text, keep=60):
        self.need(20 + keep)
        c = self.c
        c.setFillColor(TINT)
        c.rect(M, self.y - 18, CW, 18, stroke=0, fill=1)
        c.setFillColor(NAVY)
        c.setFont('Helvetica-Bold', 10)
        c.drawString(M + 8, self.y - 12.5, text)
        self.y -= 26

    # -- form fields -----------------------------------------------------------

    def box(self, name, x, top, w, h, tip, multiline):
        self.c.acroForm.textfield(
            name=name, tooltip=tip, x=x, y=top - h, width=w, height=h,
            borderStyle='solid', borderWidth=0.75, borderColor=LINE, fillColor=FILL,
            textColor=INK, forceBorder=True, fontName='Helvetica',
            fontSize=9 if multiline else 9.5, fieldFlags='multiline' if multiline else '',
        )

    def tick(self, name, x, top, label, tip):
        self.c.acroForm.checkbox(
            name=name, tooltip=tip, x=x, y=top - 11, size=11, buttonStyle='check',
            borderColor=NAVY, borderWidth=0.75, fillColor=white, textColor=NAVY, forceBorder=True,
        )
        self.c.setFont('Helvetica', 8.5)
        self.c.setFillColor(INK)
        self.c.drawString(x + 15, top - 9, label)

    def dropdown(self, name, x, top, w, h, options, tip):
        self.c.acroForm.choice(
            name=name, tooltip=tip, value=' ', options=[' '] + options, x=x, y=top - h,
            width=w, height=h, fieldFlags='combo', borderStyle='solid', borderWidth=0.75,
            borderColor=LINE, fillColor=FILL, textColor=INK, forceBorder=True,
            fontName='Helvetica', fontSize=8,
        )

    def field_at(self, spec, x, top, w, draw):
        """One labelled box - its label, its rule, antibiotics' example - and its height."""
        y = top
        parts = [(spec['label'], 'label')]
        if spec.get('rule'):
            parts.append((spec['rule'], 'rule'))
        if spec.get('example'):
            parts.append((f"Antibiotics now: {spec['example']}", 'example'))
        for text, style in parts:
            p = Paragraph(text, STYLE[style])
            _, h = p.wrap(w, 2000)
            if draw:
                p.drawOn(self.c, x, y - h)
            y -= h + 2
        y -= 2
        h = spec.get('h', 20)
        if draw:
            self.box(spec['name'], x, y, w, h, spec.get('tip', re.sub('<[^>]+>', '', spec['label'])), h > 22)
        return top - (y - h)

    @staticmethod
    def widths(specs, gap=14):
        return [s.get('w', 1 / len(specs)) * (CW - gap * (len(specs) - 1)) for s in specs]

    def measure(self, *specs):
        """How tall a row of `fields` is, without drawing it."""
        return max(self.field_at(s, 0, 0, w, False) for s, w in zip(specs, self.widths(specs)))

    def fields(self, *specs):
        """Labelled boxes side by side on one row, each its share of the width (`w`, a fraction)."""
        gap = 14
        h = self.measure(*specs)
        self.need(h)
        x = M
        for s, w in zip(specs, self.widths(specs, gap)):
            self.field_at(s, x, self.y, w, True)
            x += w + gap
        self.y -= h + GAP


# -- the sections ------------------------------------------------------------------


def cover(f):
    f.para('New bucket request', 'title', gap=6)
    f.para('One form for each new bucket - a new campaign, with its own leads, texts and calls.',
           'subtitle', gap=14)
    f.para('Fill it in and send it back to us. From it we build the bucket: its text questions, '
           'what is said on its calls, and what Seri knows about it. We test it all on our test '
           'number first, and switch its texts on, then its calls, only when you tell us.', gap=10)
    f.para('<b>How to fill it in</b>', gap=4)
    f.bullets([
        'Type in the boxes - in Adobe Acrobat Reader, or Preview on a Mac - then save the file '
        'and send it back.',
        'Each box says its rule. Keeping to them saves a round trip.',
        '<i>Antibiotics now</i>, in grey, is what the antibiotics bucket says today: an example to '
        'follow.',
        'Where the lead\'s first name goes, write <b>{first_name}</b>; where our phone number is '
        'read out, <b>{callback_number}</b>. We fill both in.',
        'No prices anywhere: Seri never says one.',
    ])
    f.para('<b>The sections:</b> A About the bucket  ·  B The text questions  ·  C Calls  ·  '
           'D Missed calls  ·  E Seri', gap=14)


def section_a(f, campaign):
    f.section('A', 'About the bucket')
    f.fields(
        {'name': 'A.bucket_name', 'label': 'Bucket name',
         'rule': 'What the app calls it - a word or two.', 'example': ANTIBIOTICS['name']},
        {'name': 'A.brand', 'label': 'Brand',
         'rule': 'The name your leads know. Texts start with it, and Seri calls for it.',
         'example': campaign['brand']},
    )
    f.fields(
        {'name': 'A.product', 'label': 'What the offer is for',
         'rule': 'A word or two - Seri hears "I don\'t need antibiotics right now" as a no to it.',
         'example': campaign['product']},
        {'name': 'A.link', 'label': 'The link leads go to',
         'rule': 'Starts with https://. Sent in texts and on calls.', 'example': ANTIBIOTICS['link']},
    )
    f.fields({'name': 'A.group', 'label': 'EZ Texting group',
              'rule': 'The group its leads arrive in. Make it on the EZ Texting account first, then write '
                      'its name exactly as it is there - 16 characters at most. We make its "- In app" '
                      'group ourselves.'})


def endings():
    return ['End - finished', 'End - wants a call', 'End - offers only', 'End - not interested']


def section_b(f):
    f.new_page()
    f.section('B', 'The text questions',
              f'Up to {QUESTIONS} questions, each sent as a text. A lead replies with the number of a '
              'choice, or a word for it. The rules:')
    f.bullets([
        '<b>The first question</b> says who is texting and why, and ends with "Reply STOP to opt '
        'out." Write {first_name} where the lead\'s first name goes.',
        '<b>List the choices in the question</b> itself: "Reply 1. Yes, 2. No."',
        '<b>One text, 160 characters at most.</b> The reply to a choice and the next question go '
        'out together, so the two together count. No emojis: one cuts the limit to 70.',
        '<b>Then</b>: each choice goes on to a later question, or ends the questions - never back.',
        '<b>Points</b>: replying at all earns 10, and ending on "finished" 10 more. The best choice '
        'of each question shares the other 80, so the most a lead can score is exactly 100. '
        'HOT is 75 and up, WARM 45 to 74, LOW below 45.',
        '<b>The ends</b>: <i>finished</i> - the questions are answered, and agents call; '
        '<i>wants a call</i> - asked to hear from a rep, and agents call; <i>offers only</i> - '
        'wants offers, not a call; <i>not interested</i>. Agents do not call the last two.',
    ])
    for n in range(1, QUESTIONS + 1):
        question(f, n)


def question(f, n):
    first = n == 1
    # Ours, not asked: the question's short label (`heading`), its "Sorry, please
    # reply 1 for Yes or 2 for No." (`clarify_body`), made from its choices, and each
    # choice's other words - "yes, yeah, sure" (`words`). The flow's text after a second
    # unclear reply (`review_body`) is ours too, a standard line with the brand.
    cols = [('#', 18), ('Choice', 110), ('Points', 38), ('Our reply', 250), ('Then', 100)]
    row_h = 28
    asked = {'name': f'B.q{n}.text', 'label': 'The question',
             'rule': 'Starts with the brand, says why we text, and ends with "Reply STOP to opt out."'
                     if first else None,
             'example': ANTIBIOTICS['q1'] if first else None, 'h': 34}
    # The whole question on one page: its band, the question, its table.
    f.need(26 + f.measure(asked) + GAP + 18 + CHOICES * (row_h + 4))
    f.band(f'Question {n}' + (' - the first text' if first else ''), keep=0)
    f.fields(asked)
    # The choices: a table, a row a choice.
    c = f.c
    x = M
    c.setFillColor(TINT)
    c.rect(M, f.y - 14, CW, 14, stroke=0, fill=1)
    for title, w in cols:
        p = Paragraph(title, STYLE['cell'])
        p.wrap(w - 4, 14)
        p.drawOn(c, x + 3, f.y - 11)
        x += w
    f.y -= 18
    later = [f'Question {k}' for k in range(n + 1, QUESTIONS + 1)]
    for k in range(1, CHOICES + 1):
        x = M
        name = f'B.q{n}.c{k}'
        for title, w in cols:
            if title == '#':
                c.setFont('Helvetica-Bold', 9)
                c.setFillColor(NAVY)
                c.drawString(x + 5, f.y - 12, str(k))
            elif title == 'Then':
                f.dropdown(f'{name}.then', x, f.y, w - 2, row_h, later + endings(),
                           f'Question {n}, choice {k}: then')
            else:
                key = {'Choice': 'label', 'Points': 'points', 'Our reply': 'reply'}[title]
                f.box(f'{name}.{key}', x, f.y, w - 4, row_h, f'Question {n}, choice {k}: {title.lower()}',
                      key == 'reply')
            x += w
        f.y -= row_h + 4
    f.y -= GAP


def section_c(f):
    f.new_page()
    # Not asked: the stop words and line, the hold and busy lines and the voice - the
    # same on every bucket's calls, with no brand in them (templates/BUCKET-MIGRATION.sql).
    f.section('C', 'Calls',
              'Every call is Seri\'s. These are the lines said or texted around her calls.')
    f.fields({'name': 'C.voicemail', 'label': 'Voicemail message',
              'rule': 'Left after the beep when nobody answers. Starts "Hi, this is Seri calling from" your '
                      'brand; write {callback_number} where our number is read out.',
              'example': ANTIBIOTICS['voicemail'], 'h': 44})
    f.fields({'name': 'C.link_text', 'label': 'Link text',
              'rule': 'Texted when a lead on a call says yes to the link. Starts with the brand, has the '
                      'link, and ends with "Reply STOP to opt out." - one text, 160 characters at most.',
              'example': ANTIBIOTICS['link_text'], 'h': 34})

    f.section('D', 'Missed calls', 'When a lead calls us and nobody can answer.')
    f.fields({'name': 'D.missed_text', 'label': 'The text we send them',
              'rule': 'Starts with the brand - one text, 160 characters at most.',
              'example': ANTIBIOTICS['missed_text'], 'h': 30})
    f.fields({'name': 'D.missed_speech', 'label': 'What the caller hears',
              'rule': 'Said before the call ends.', 'example': ANTIBIOTICS['missed_speech'], 'h': 30})


def section_e(f, answers, campaign, products):
    f.new_page()
    f.section('E', 'Seri',
              'Seri is our AI agent. She calls the leads who never reply, answers their questions from '
              'what you give here, and hands those who are interested to an agent. She words her '
              'answers herself, so give her facts, not a script.')
    # Ours, not asked: her introduction (`opening_line`), from the brand and the offer,
    # and the no to the product - "I don't need <product> right now" - from section A.
    f.subhead('Her offer')
    f.fields(
        {'name': 'E.offer_line', 'label': 'The offer, as she says it',
         'rule': 'Starts with "up to" and one whole percentage - the only percentage she will ever say.',
         'example': campaign['offer_line']},
        {'name': 'E.products_line', 'label': 'What else she can offer',
         'rule': 'For a lead who does not need the main product - the other products, in a few words.',
         'example': campaign['products_line']},
    )
    shared = [r for r in answers['rules'] if '%' not in r]
    f.para('<b>These hold on every bucket\'s calls:</b>', gap=3)
    f.bullets([esc(r) for r in shared], gap=1)
    f.fields({'name': 'E.rules', 'label': 'Anything she must, or must never, say for this product',
              'h': 40})

    # What people ask her - antibiotics' answers, one row each, by topic.
    f.subhead('What people ask her', keep=120)
    f.para('The questions leads ask, and the antibiotics answer today. For each, tick <b>Same as '
           'antibiotics</b>, or give the facts for this bucket - she says them in one to three short '
           'sentences. A question that does not fit this product: write "not for this bucket".', gap=4)
    f.para('Not asked here, as they are the same on every bucket\'s calls: why she is calling and the '
           'offer (above), the name on our phone line, our phone number, medical questions, an upset '
           'caller, someone giving personal details, and an emergency.', 'rule', gap=10)
    topic = None
    left = 250
    asked = [a for a in answers['answers'] if a['id'] not in NOT_ASKED]
    topics = list(dict.fromkeys(a['topic'] for a in asked))
    for a in sorted(asked, key=lambda a: topics.index(a['topic'])):
        said = a['answer'] if a.get('status') == 'approved' else a.get('fallback_answer', a['answer'])
        q = Paragraph(f'<b>{esc(a["questions"][0])}</b>', STYLE['label'])
        now = Paragraph(f'Antibiotics now: {esc(said)}', STYLE['example'])
        qh = q.wrap(left, 500)[1]
        nh = now.wrap(left, 500)[1]
        row = max(qh + nh + 4, 16 + 40)
        if a['topic'] != topic:
            topic = a['topic']
            f.need(row + 22)
            f.para(esc(topic), 'h2', gap=4)
        f.need(row)
        top = f.y
        q.drawOn(f.c, M, top - qh)
        now.drawOn(f.c, M, top - qh - 2 - nh)
        rx = M + left + 16
        rw = CW - left - 16
        f.tick(f'E.ask.{a["id"]}.same', rx, top, 'Same as antibiotics', f'{a["questions"][0]} - same as antibiotics')
        f.box(f'E.ask.{a["id"]}.facts', rx, top - 15, rw, row - 15, f'{a["questions"][0]} - the facts for this bucket', True)
        f.y -= row + 8
        f.c.setStrokeColor(TINT)
        f.c.setLineWidth(0.5)
        f.c.line(M, f.y + 4, W - M, f.y + 4)

    f.subhead('Anything else people ask about this product?', keep=70)
    for k in range(1, EXTRA_ANSWERS + 1):
        f.fields(
            {'name': f'E.extra{k}.asks', 'label': f'{k}. How people ask it',
             'rule': 'Three ways they might say it.', 'h': 40, 'w': 0.45},
            {'name': f'E.extra{k}.facts', 'label': 'The facts', 'rule': 'What she may say.', 'h': 40, 'w': 0.55},
        )

    # The products she may name - the table runs on over pages, its header on each.
    f.subhead('The products she may name', keep=200)
    f.para(f'Every product she may mention, and one line she may say about it. No prices: she never says '
           f'one. More than {PRODUCTS}? Send a sheet with the same columns.', gap=8)
    cols = [('Product', 128, False), ('Kind', 64, False), ('Prescription?', 58, False),
            ('One line she may say about it', 156, True), ('Link', 110, False)]
    ex = products['products'][0]
    example = [ex['name'], ex['type'].replace('_', ' '), ex['rx_required'], ex['spoken_line'], ex['url']]
    products_header(f, cols, example)
    for k in range(1, PRODUCTS + 1):
        if f.y - 32 < BOTTOM:
            f.new_page()
            products_header(f, cols, None)
        x = M
        for (title, w, multi) in cols:
            key = {'Product': 'name', 'Kind': 'kind', 'Prescription?': 'rx',
                   'One line she may say about it': 'line', 'Link': 'link'}[title]
            f.box(f'E.product{k}.{key}', x, f.y, w - 4, 28, f'Product {k}: {title.lower()}', multi)
            x += w
        f.y -= 32


def products_header(f, cols, example):
    c = f.c
    c.setFillColor(TINT)
    c.rect(M, f.y - 14, CW, 14, stroke=0, fill=1)
    x = M
    for title, w, _ in cols:
        p = Paragraph(title, STYLE['cell'])
        p.wrap(w - 4, 14)
        p.drawOn(c, x + 3, f.y - 11)
        x += w
    f.y -= 18
    if example is None:
        return
    x = M
    hs = []
    for (title, w, _), text in zip(cols, example):
        p = Paragraph(esc(text), STYLE['example'])
        hs.append((p, p.wrap(w - 6, 200)[1], x))
        x += w
    h = max(ph for _, ph, _ in hs)
    for p, ph, px in hs:
        p.drawOn(c, px + 1, f.y - ph)
    f.y -= h + 2
    f.para('Above: antibiotics\' first product, as an example.', 'rule', gap=6)


def build(path, total=None):
    answers, campaign, products = load_pack()
    f = Form(path, total)
    cover(f)
    section_a(f, campaign)
    section_b(f)
    section_c(f)
    section_e(f, answers, campaign, products)
    return f.finish()


if __name__ == '__main__':
    pages = build(OUT)
    build(OUT, pages)
    print(f'{OUT.relative_to(HERE.parents[1])}: {pages} pages')
