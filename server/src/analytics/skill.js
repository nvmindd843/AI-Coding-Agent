import { config } from '../config.js';
import { db, TOPICS, DIFFICULTIES } from '../db/index.js';

/**
 * Adaptive difficulty and the topic-wise skill profile.
 *
 * Proficiency is an exponentially weighted moving average of scores on that
 * topic, adjusted for the difficulty attempted: scoring 70 on a hard problem
 * demonstrates more than scoring 70 on an easy one.
 *
 * Next-question policy (per the platform spec):
 *   score ≥ 90  → step difficulty up
 *   60 ≤ score < 90 → hold difficulty
 *   score < 60  → step difficulty down and revisit the same concept
 */

const EWMA_ALPHA = 0.4;
const DIFFICULTY_FACTOR = { easy: 0.85, medium: 1.0, hard: 1.15 };

export const nextDifficulty = (current, score) => {
  const idx = DIFFICULTIES.indexOf(current);
  const at = idx === -1 ? 0 : idx;
  if (score >= 90) return DIFFICULTIES[Math.min(at + 1, DIFFICULTIES.length - 1)];
  if (score >= 60) return DIFFICULTIES[at];
  return DIFFICULTIES[Math.max(at - 1, 0)];
};

export async function getSkillProfile(userId, topicSlug) {
  return (
    (await db.get('SELECT * FROM skill_profiles WHERE user_id = ? AND topic_slug = ?', userId, topicSlug)) ?? null
  );
}

export async function updateSkillProfile({ userId, topicSlug, difficulty, score, accepted }) {
  const weighted = Math.max(0, Math.min(100, score * (DIFFICULTY_FACTOR[difficulty] ?? 1)));
  const next = nextDifficulty(difficulty, score);

  // The moving average is computed by the database from the row as it stands
  // at write time, not from an earlier read, so two submissions on the same
  // topic landing together cannot overwrite each other's update.
  const res = await db.run(
    `INSERT INTO skill_profiles
       (user_id, topic_slug, proficiency, attempts, solved, last_score, last_difficulty, next_difficulty, updated_at)
     VALUES (?,?,ROUND(CAST(? AS NUMERIC), 1),1,?,?,?,?, NOW())
     ON CONFLICT(user_id, topic_slug) DO UPDATE SET
       proficiency     = ROUND(CAST(skill_profiles.proficiency * ${1 - EWMA_ALPHA} + EXCLUDED.proficiency * ${EWMA_ALPHA} AS NUMERIC), 1),
       attempts        = skill_profiles.attempts + 1,
       solved          = skill_profiles.solved + EXCLUDED.solved,
       last_score      = EXCLUDED.last_score,
       last_difficulty = EXCLUDED.last_difficulty,
       next_difficulty = EXCLUDED.next_difficulty,
       updated_at      = NOW()
     RETURNING proficiency`,
    userId,
    topicSlug,
    weighted,
    accepted ? 1 : 0,
    score,
    difficulty,
    next,
  );
  const proficiency = round1(res.rows[0]?.proficiency ?? weighted);

  await refreshOverallSkillLevel(userId);
  return { topicSlug, proficiency, nextDifficulty: next, previousDifficulty: difficulty, score };
}

/** Coarse label shown on the dashboard, derived from all topic proficiencies. */
export async function refreshOverallSkillLevel(userId) {
  const u = await db.get('SELECT skill_level, skill_level_override FROM users WHERE id = ?', userId);
  // An instructor/admin-assigned level is never silently overwritten.
  if (u?.skill_level_override) return u.skill_level;

  const row = await db.get('SELECT AVG(proficiency) AS avg FROM skill_profiles WHERE user_id = ?', userId);
  // Repeating one easy problem must not inflate the level: count distinct
  // problems actually solved, not raw attempts.
  const attempts = (
    await db.get(
      "SELECT COUNT(DISTINCT question_id) AS n FROM submissions WHERE user_id = ? AND verdict = 'Accepted'",
      userId,
    )
  ).n;

  const avg = row?.avg ?? 0;

  const t = config.skill;
  let level = 'beginner';
  if (attempts >= t.intermediate.solved && avg >= t.intermediate.avgScore) level = 'intermediate';
  if (attempts >= t.advanced.solved && avg >= t.advanced.avgScore) level = 'advanced';
  if (attempts >= t.expert.solved && avg >= t.expert.avgScore) level = 'expert';

  await db.run('UPDATE users SET skill_level = ? WHERE id = ?', level, userId);
  return level;
}

/**
 * Recommend what to practise next. Prefers the weakest topic the user has
 * actually attempted; falls back to an untouched topic so the profile fills in.
 */
export async function recommendNext(userId, requestedTopic) {
  const profiles = await db.all('SELECT * FROM skill_profiles WHERE user_id = ?', userId);
  const byTopic = new Map(profiles.map((p) => [p.topic_slug, p]));

  if (requestedTopic) {
    const p = byTopic.get(requestedTopic);
    return {
      topicSlug: requestedTopic,
      difficulty: p?.next_difficulty ?? 'easy',
      reason: p
        ? `You last scored ${round1(p.last_score)}% on ${requestedTopic}; serving a ${p.next_difficulty} problem.`
        : 'First problem on this topic — starting at easy to calibrate.',
    };
  }

  const untouched = TOPICS.filter((t) => !byTopic.has(t.slug));
  if (profiles.length < 3 && untouched.length > 0) {
    const pick = untouched[Math.floor(Math.random() * untouched.length)];
    return {
      topicSlug: pick.slug,
      difficulty: 'easy',
      reason: 'Exploring a new topic to build your skill profile.',
    };
  }

  const weakest = [...profiles].sort((a, b) => a.proficiency - b.proficiency)[0];
  if (!weakest) {
    return { topicSlug: 'arrays', difficulty: 'easy', reason: 'Starting point for a new account.' };
  }

  // 25% of the time, explore an untouched topic instead of drilling the weakest.
  if (untouched.length > 0 && Math.random() < 0.25) {
    const pick = untouched[Math.floor(Math.random() * untouched.length)];
    return { topicSlug: pick.slug, difficulty: 'easy', reason: 'Broadening coverage with a new topic.' };
  }

  return {
    topicSlug: weakest.topic_slug,
    difficulty: weakest.next_difficulty,
    reason: `${weakest.topic_slug} is your weakest topic at ${round1(weakest.proficiency)}% — targeting it at ${weakest.next_difficulty} difficulty.`,
  };
}

/** Full profile with every topic represented, for the performance page. */
export async function fullSkillProfile(userId) {
  const rows = await db.all('SELECT * FROM skill_profiles WHERE user_id = ?', userId);
  const byTopic = new Map(rows.map((r) => [r.topic_slug, r]));

  const topics = TOPICS.map((t) => {
    const p = byTopic.get(t.slug);
    return {
      slug: t.slug,
      name: t.name,
      attempted: Boolean(p),
      proficiency: p ? round1(p.proficiency) : null,
      attempts: p?.attempts ?? 0,
      solved: p?.solved ?? 0,
      lastScore: p?.last_score ?? null,
      nextDifficulty: p?.next_difficulty ?? 'easy',
    };
  });

  const attempted = topics.filter((t) => t.attempted);
  return {
    topics,
    strong: attempted.filter((t) => t.proficiency >= 75).sort((a, b) => b.proficiency - a.proficiency),
    average: attempted.filter((t) => t.proficiency >= 50 && t.proficiency < 75).sort((a, b) => b.proficiency - a.proficiency),
    weak: attempted.filter((t) => t.proficiency < 50).sort((a, b) => a.proficiency - b.proficiency),
    unattempted: topics.filter((t) => !t.attempted).map((t) => ({ slug: t.slug, name: t.name })),
  };
}

const round1 = (n) => Math.round(Number(n ?? 0) * 10) / 10;
