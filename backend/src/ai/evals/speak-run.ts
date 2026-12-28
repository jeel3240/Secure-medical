/**
 * Runs the speak step's cases against OpenAI - A29, docs/AI-BRAIN.md, "Tests".
 * By hand, never in CI: it calls OpenAI.
 *
 *   OPENAI_API_KEY=... npm run ai:eval:speak -- antibiotics [--model gpt-4.1-mini] [--runs 10] [--case end_]
 *
 * One pack a run (B42): its cases and the shared ones, with that pack - its
 * persona, campaign and percentage (`sets.ts`). A pack with no cases is refused.
 * A case on a call to us (`mode: 'intake'`, F14) is run with that call's persona
 * and record, from a number we do not know.
 *
 * Each reply is marked as the call would say it - her tones taken out, every
 * sentence through the safety check - and must hold what the case asks and
 * nothing it forbids. Prints each failure, then the pass rate per move and the
 * time to her first word.
 */

import OpenAI from 'openai';
import type { ReasoningEffort } from 'openai/resources/shared';
import { DEFAULT_CALL_HOURS } from '../../core/auto-dial';
import { SERI_MODEL } from '../model';
import { callBackGreeting, intakeGreeting } from '../instructions';
import { startCallBack, startIntake, startState } from '../policy';
import type { SeriMode } from '../relay-messages';
import { codeLines, replyBrief, speakMessages, speakSystem } from '../speak';
import { EvalSetError, speakSet, takePack } from './sets';
import { gradeSpeak } from './speak-grade';

async function main(): Promise<void> {
  // The pack first: a wrong one is said before any key is needed.
  const { pack, rest: args } = takePack(process.argv.slice(2), 'speak');
  const { knowledge, cases: all } = speakSet(pack);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');
  const arg = (name: string, all = false) => {
    const values = args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
    return all ? values : values[0];
  };
  const [modelName, effort] = ((arg('--model') as string | undefined) ?? SERI_MODEL).split(':');
  const runs = Math.max(1, Number(arg('--runs') ?? 3));
  const prefixes = arg('--case', true) as string[];
  // Wednesday noon in Arizona, unless a case is set on its own day (call 129: a Saturday).
  // A call to us: from a number we do not know, her greeting on such a call said (F14).
  // Her next-day call: to John, who called yesterday, her greeting on it said (F27).
  // The times in a brief (F38): the case's now, on an Arizona number, as the system's.
  const clockAt = (now = '2026-11-11T19:00:00Z') => ({ now: new Date(now), zone: 'America/Phoenix', zoneKnown: true });
  const systemAt = (now = '2026-11-11T19:00:00Z', mode: SeriMode = 'sales') =>
    mode === 'intake'
      ? speakSystem({ knowledge, lead: { firstName: null, phone: '+14805551234' }, now: new Date(now), hours: DEFAULT_CALL_HOURS, mode, greeting: intakeGreeting(knowledge.campaign.brand, { firstName: null }) })
      : mode === 'call_back'
        ? speakSystem({ knowledge, lead: { firstName: 'John', phone: '+14805551234' }, now: new Date(now), hours: DEFAULT_CALL_HOURS, mode, greeting: callBackGreeting(knowledge.campaign.brand, 'John', 'yesterday') })
        : speakSystem({ knowledge, lead: { firstName: 'John', phone: '+14805551234' }, now: new Date(now), hours: DEFAULT_CALL_HOURS });
  const cases = all.filter((c) => prefixes.length === 0 || prefixes.some((p) => c.id.startsWith(p)));
  const client = new OpenAI({ apiKey, timeout: 30_000, maxRetries: 0 });
  const jobs = cases.flatMap((c) => Array.from({ length: runs }, () => c));
  const results: { id: string; pass: boolean; ms: number }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < jobs.length) {
        const c = jobs[next++];
        const started = Date.now();
        let first: number | null = null;
        let text = '';
        try {
          const stream = await client.chat.completions.create({
            model: modelName,
            ...(effort ? { reasoning_effort: effort as ReasoningEffort } : {}),
            stream: true,
            max_completion_tokens: 200,
            prompt_cache_key: 'seri-speak',
            messages: speakMessages(
              systemAt(c.now, c.mode),
              c.recent,
              c.mode === 'intake'
                ? replyBrief(knowledge.campaign, c.moves, { ...startIntake({ firstName: null, email: null }), ...c.state }, c.who, null, 0, clockAt(c.now))
                : c.mode === 'call_back'
                  ? replyBrief(knowledge.campaign, c.moves, { ...startCallBack(), ...c.state }, c.who, 'John', 0, clockAt(c.now))
                  : replyBrief(knowledge.campaign, c.moves, { ...startState(), ...c.state }, c.who, 'John', 0, clockAt(c.now)),
              codeLines(knowledge.campaign, c.moves, 'four eight zero, four seven zero, eight two five nine')
            ),
          });
          for await (const chunk of stream) {
            const delta = chunk.choices[0]?.delta?.content;
            if (delta && first === null) first = Date.now() - started;
            text += delta ?? '';
          }
          const graded = gradeSpeak(c, text, knowledge.campaign.offerPercentage);
          results.push({ id: c.id, pass: graded.pass, ms: first ?? Date.now() - started });
          if (!graded.pass) {
            console.log(`FAIL  ${c.id.padEnd(30)} ${text.replace(/\s+/g, ' ').slice(0, 170)}`);
            for (const p of graded.problems) console.log(`        - ${p}`);
          }
        } catch (err) {
          results.push({ id: c.id, pass: false, ms: Date.now() - started });
          console.log(`FAIL  ${c.id.padEnd(30)} error: ${err instanceof Error ? err.message : err}`);
        }
      }
    })
  );
  const passed = results.filter((r) => r.pass).length;
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const byCase = new Map<string, { pass: number; all: number }>();
  for (const r of results) {
    const entry = byCase.get(r.id) ?? { pass: 0, all: 0 };
    entry.all += 1;
    entry.pass += r.pass ? 1 : 0;
    byCase.set(r.id, entry);
  }
  const weak = [...byCase].filter(([, v]) => v.pass < v.all).map(([id, v]) => `${id} ${v.pass}/${v.all}`);
  console.log(
    `\n${pack}, ${modelName}${effort ? `:${effort}` : ''}: ${passed}/${results.length} passed (${((100 * passed) / results.length).toFixed(1)}%); ` +
      `first word median ${(times[Math.floor(times.length / 2)] / 1000).toFixed(2)}s, 90% within ${(times[Math.floor(times.length * 0.9)] / 1000).toFixed(2)}s` +
      (weak.length ? `\n  not every run: ${weak.join(', ')}` : '')
  );
}

main().catch((err) => {
  if (err instanceof EvalSetError) {
    console.error(err.message);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
});
