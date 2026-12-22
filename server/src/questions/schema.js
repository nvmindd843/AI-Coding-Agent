// zod v4 specifically: the Anthropic SDK's zodOutputFormat converts schemas via
// zod v4's toJSONSchema, which cannot read a v3 schema object. The rest of the
// server validates request bodies with the v3 API from 'zod'; the two versions
// coexist as separate modules and their objects are never mixed.
import { z } from 'zod/v4';

/**
 * The contract the model must satisfy. This is enforced twice:
 *   1. by the API, via structured outputs (`output_config.format`)
 *   2. by zod on our side, because a schema-conformant response can still be
 *      semantically wrong (empty strings, zero examples, and so on)
 *
 * Structured outputs does not support string length or numeric constraints, so
 * the `.min()` calls below are validated client-side by the SDK/zod rather than
 * by the API. That is fine — they are a second line of defence, not the first.
 */

export const DIFFICULTY = z.enum(['easy', 'medium', 'hard']);

export const questionDraftSchema = z.object({
  title: z.string().min(3).max(120),
  statement: z
    .string()
    .min(120)
    .describe('The full problem statement in plain prose. No markdown headings, no solution hints.'),
  inputFormat: z.string().min(10).describe('Exactly how stdin is structured, line by line.'),
  outputFormat: z.string().min(5).describe('Exactly what must be written to stdout.'),
  // Array counts are NOT expressed as minItems/maxItems: structured outputs
  // rejects array-size constraints, and unlike string bounds the SDK does not
  // strip them. The required counts are stated in the descriptions instead and
  // enforced by the validator in generator.js.
  constraints: z
    .array(z.string().min(3))
    .describe('Between 2 and 8 explicit numeric bounds, e.g. "1 <= n <= 100000".'),
  examples: z
    .array(
      z.object({
        input: z.string().min(1).describe('Literal stdin text for this example.'),
        output: z.string().min(1).describe('Literal expected stdout for this example.'),
        explanation: z.string().min(5),
      }),
    )
    .describe('Between 1 and 3 worked examples.'),
  difficulty: DIFFICULTY,
  topic: z.string().min(2),
  timeComplexity: z.string().min(2).describe('Intended complexity, e.g. "O(n log n)".'),
  spaceComplexity: z.string().min(2).describe('Intended auxiliary space, e.g. "O(n)".'),

  referenceSolutionPython: z
    .string()
    .min(30)
    .describe(
      'A complete, correct, deterministic Python 3 program that reads the described input from stdin and writes the described output to stdout. It must be efficient enough to satisfy the stated complexity on the largest allowed input.',
    ),

  visibleTests: z
    .array(
      z.object({
        input: z.string().min(1),
        category: z.enum(['basic', 'normal']),
        explanation: z.string().min(3),
      }),
    )
    .describe('Between 2 and 4 sample tests shown to the user. Expected outputs are derived by running the reference solution — do not supply them.'),

  testGeneratorPython: z
    .string()
    .min(50)
    .describe(
      'A Python 3 program that prints hidden test INPUTS only (never outputs). For each case it prints a line "###CASE <category>" where <category> is one of basic, normal, boundary, edge, large, stress, random, followed by the exact stdin text for that case. It must be deterministic (seed any RNG with a fixed value) and must produce at least 12 cases covering at least 5 distinct categories.',
    ),
});

/** Categories the generator is allowed to emit. */
export const CATEGORIES = ['basic', 'normal', 'boundary', 'edge', 'large', 'stress', 'random'];
