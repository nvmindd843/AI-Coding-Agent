import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { config, hasAnthropicKey, hasExplicitApiKey } from '../config.js';
import { questionDraftSchema } from './schema.js';
import { topicName } from '../db/index.js';

/**
 * The only place the platform talks to a language model.
 *
 * The model authors the *problem*; it never decides whether a submission is
 * correct. Expected outputs are derived by executing the reference solution it
 * supplies (see generator.js), so grading stays deterministic.
 */

let client = null;
function getClient() {
  if (!hasAnthropicKey()) {
    const err = new Error(
      'No Anthropic credentials found. Add ANTHROPIC_API_KEY to the .env file at the project root and restart the server.',
    );
    err.status = 503;
    err.code = 'missing_api_key';
    throw err;
  }
  // With no explicit key, let the SDK run its own resolution chain
  // (ANTHROPIC_AUTH_TOKEN, then an `ant auth login` profile).
  client ??= hasExplicitApiKey() ? new Anthropic({ apiKey: config.anthropic.apiKey }) : new Anthropic();
  return client;
}

const SYSTEM = `You are an experienced competitive-programming problem setter for an automated assessment platform.

You write problems that are graded by an execution engine, so precision matters more than prose:

- The problem must be solvable from the statement alone. State every rule explicitly; never rely on a convention the reader has to guess.
- Input is read from standard input and output is written to standard output. Describe both formats exactly, including the order of values and whether counts precede the data.
- Output must be uniquely determined by the input. Never write a problem where several different outputs would be acceptable (no "print any valid answer", no unordered output, no floating-point answers unless you fix the exact number of decimal places and the rounding rule).
- The reference solution you supply is the definition of correctness. It must be a complete, deterministic Python 3 program, correct for every input allowed by your constraints, and fast enough to run the largest case within about two seconds.
- The test generator you supply prints INPUTS ONLY, never expected outputs. Expected outputs are computed by running your reference solution. Seed any randomness with a fixed constant so the same generator always produces the same tests.
- Every test input the generator prints must satisfy the constraints you stated.
- Do not include the solution, the algorithm name, or a strategy hint anywhere in the statement, the input/output format, or the constraints.

Test generator output format — print exactly this, with no extra commentary:

###CASE basic
<the stdin text for this case>
###CASE boundary
<the stdin text for this case>

Cover the smallest legal input, the largest legal input, values at the exact constraint limits, degenerate shapes (all equal, all negative, single element, empty collection where the constraints permit one), and a few randomised medium cases.`;

function buildPrompt({ topicSlug, difficulty, skillLevel, language, recentTitles, performance }) {
  const lines = [
    `Write one programming problem to the following specification.`,
    ``,
    `Topic: ${topicName(topicSlug)} (${topicSlug})`,
    `Difficulty: ${difficulty}`,
    `The candidate's overall skill level: ${skillLevel}`,
    `The candidate will most likely solve it in: ${language}`,
  ];

  if (performance?.proficiency != null) {
    lines.push(
      `The candidate's measured proficiency on this topic is ${Math.round(performance.proficiency)}% across ${performance.attempts} attempt(s).`,
    );
  }
  if (performance?.lastScore != null) {
    lines.push(`Their most recent score on this topic was ${Math.round(performance.lastScore)}%.`);
    if (performance.lastScore < 60) {
      lines.push(
        `They struggled last time, so target the same underlying concept but make the problem noticeably more approachable: fewer moving parts and smaller bounds.`,
      );
    } else if (performance.lastScore >= 90) {
      lines.push(`They found the last problem easy, so push the difficulty up within the stated level.`);
    }
  }

  if (recentTitles?.length) {
    lines.push(
      ``,
      `Do not reuse or lightly reskin any of these problems they have already seen:`,
      ...recentTitles.slice(0, 12).map((t) => `- ${t}`),
    );
  }

  lines.push(
    ``,
    `Difficulty calibration:`,
    `- easy: one clear idea, n up to about 10^5, solvable with a single pass, sort, or hash map.`,
    `- medium: two ideas combined, n up to about 10^5-10^6, needs a non-obvious observation.`,
    `- hard: a genuine algorithmic insight, tight bounds where a naive solution times out.`,
    ``,
    `Set the "topic" field to exactly "${topicSlug}" and the "difficulty" field to exactly "${difficulty}".`,
  );

  return lines.join('\n');
}

/**
 * Ask the model for one problem draft.
 * @returns {Promise<import('zod').infer<typeof questionDraftSchema>>}
 */
/**
 * Server-side refusal fallback is a beta. If this deployment's account or model
 * does not accept it, we drop it and continue rather than failing generation —
 * losing the fallback is much better than losing the feature.
 */
let fallbackSupported = true;

const isFallbackRejection = (err) =>
  err?.status === 400 && /fallback|beta/i.test(String(err?.message ?? ''));

export async function generateDraft(params) {
  const anthropic = getClient();

  const request = {
    model: config.anthropic.model,
    max_tokens: 32000,
    system: SYSTEM,
    output_config: {
      effort: 'high',
      format: zodOutputFormat(questionDraftSchema, 'programming_question'),
    },
    messages: [{ role: 'user', content: buildPrompt(params) }],
  };

  let message;
  try {
    // Opus 5's safety classifiers can decline a request; "default" routes the
    // retry to Anthropic's recommended fallback model, server-side.
    message = await anthropic.beta.messages
      .stream(
        fallbackSupported
          ? { ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }
          : request,
      )
      .finalMessage();
  } catch (err) {
    if (!fallbackSupported || !isFallbackRejection(err)) throw err;
    console.warn('[questions] server-side fallbacks rejected, continuing without them:', err.message);
    fallbackSupported = false;
    message = await anthropic.beta.messages.stream(request).finalMessage();
  }

  if (message.stop_reason === 'refusal') {
    const err = new Error(
      `The model declined to generate this question (${message.stop_details?.category ?? 'unspecified'}).`,
    );
    err.status = 502;
    err.code = 'model_refusal';
    throw err;
  }

  const text = message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');

  if (!text.trim()) {
    const err = new Error('The model returned an empty response.');
    err.status = 502;
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const err = new Error('The model returned malformed JSON.');
    err.status = 502;
    throw err;
  }

  return questionDraftSchema.parse(parsed);
}

/**
 * Optional conceptual review of a submission. Never used to decide correctness
 * — that is already settled deterministically before this is called.
 */
export async function reviewSubmission({ question, language, code, feedback, revealSolution }) {
  const anthropic = getClient();

  const instruction = revealSolution
    ? 'The user has explicitly asked to see a worked solution, so include one, with a short explanation of the idea behind it.'
    : 'Do NOT provide a complete working solution. Point at the flaw and the concept to revisit, and let them write the code themselves.';

  const message = await anthropic.beta.messages.create({
    model: config.anthropic.model,
    max_tokens: 4000,
    ...(fallbackSupported ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    output_config: { effort: 'low' },
    system: `You are a patient programming coach reviewing an already-graded submission on an assessment platform.

The grading is final and was produced by executing the code against hidden tests — never dispute it, and never claim the code is correct when the results say otherwise.
You have not been shown the hidden test data, so do not invent specific failing inputs.
Write two or three short paragraphs of plain prose. No headings, no bullet lists, no preamble.
${instruction}`,
    messages: [
      {
        role: 'user',
        content: [
          `Problem: ${question.title}`,
          `Topic: ${question.topic_slug} | Difficulty: ${question.difficulty}`,
          `Intended complexity: ${question.time_complexity} time, ${question.space_complexity} space`,
          ``,
          `Statement:`,
          question.statement,
          ``,
          `Grading result: ${feedback.verdict} — ${feedback.passed}/${feedback.total} tests passed (score ${feedback.score}).`,
          feedback.failedCategories.length
            ? `Failing categories: ${feedback.failedCategories.map((c) => c.summary).join('; ')}.`
            : `No failing categories.`,
          feedback.errorExcerpt ? `Runtime output: ${feedback.errorExcerpt}` : '',
          feedback.compileOutput ? `Compiler output: ${feedback.compileOutput}` : '',
          `Measured complexity: ${feedback.complexity.time} time, ${feedback.complexity.space} space.`,
          ``,
          `The candidate's ${language} submission:`,
          '```',
          code.slice(0, 12000),
          '```',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ],
  });

  if (message.stop_reason === 'refusal') return null;

  return (
    message.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim() || null
  );
}
