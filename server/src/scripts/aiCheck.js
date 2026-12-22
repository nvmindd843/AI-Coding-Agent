/**
 * Check that the AI provider's key and the three quiz models work:
 *   npm --prefix server run ai:check
 * Generates one question with the generator model, then has both grader
 * models mark a good and a poor answer to it.
 */
import { aiSettings, aiConfigured } from '../ai/llm.js';
import { generateQuestions, gradeAnswer } from '../ai/descriptive.js';

const s = aiSettings();
console.log(`Provider: ${s.label} (${s.baseUrl || 'no URL'})`);
console.log(`Models:   generator ${s.models.generator}\n          grader A  ${s.models.graderA}\n          grader B  ${s.models.graderB}\n`);
if (!aiConfigured()) {
  console.error('No AI provider is configured: set GROQ_API_KEY (or HF_TOKEN, or AI_PROVIDER=ollama) in .env.');
  process.exit(1);
}

let ok = true;
const t0 = Date.now();
let q;
try {
  const r = await generateQuestions({ topicName: 'Binary Search', count: 1, difficulty: 'easy' });
  q = r.questions[0];
  console.log(`generator OK (${Date.now() - t0} ms)\n  Q: ${q.prompt}\n  Model answer: ${q.modelAnswer.slice(0, 160)}…\n`);
} catch (e) {
  console.error(`generator FAILED: ${e.message}`);
  q = {
    prompt: 'Explain how binary search works and state its time complexity.',
    modelAnswer: 'Binary search works on a sorted array. It compares the target with the middle element and discards half of the range each step, so it takes O(log n) time.',
    keyPoints: ['array must be sorted', 'compare with middle', 'halve the range', 'O(log n)'],
  };
  ok = false;
}
const answers = {
  good: q.modelAnswer,
  poor: 'It searches the list one element at a time from the start.',
};
for (const [label, model] of [['grader A', s.models.graderA], ['grader B', s.models.graderB]]) {
  for (const [kind, answer] of Object.entries(answers)) {
    const t = Date.now();
    try {
      const g = await gradeAnswer({ model, question: q.prompt, modelAnswer: q.modelAnswer, keyPoints: q.keyPoints, maxMarks: 10, answer });
      console.log(`${label} OK on the ${kind} answer: ${g.score}/10 (${Date.now() - t} ms) - ${g.feedback}`);
    } catch (e) {
      console.error(`${label} FAILED on the ${kind} answer: ${e.message}`);
      ok = false;
    }
  }
}
process.exit(ok ? 0 : 1);
