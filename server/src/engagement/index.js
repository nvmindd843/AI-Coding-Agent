import { db, TOPICS, topicName } from '../db/index.js';

/**
 * Streaks, badges, points and the weekly study plan. Everything here is
 * derived from the submissions table, so it can never drift from what the
 * student actually did; only badge awards are stored (so "earned on" dates
 * are stable even if a rule is later tuned).
 */

const POINTS = { easy: 10, medium: 20, hard: 30 };
const DAY_MS = 86_400_000;
const dayNumber = (ymd) => Math.floor(Date.parse(`${ymd}T00:00:00Z`) / DAY_MS);

/** Practice days (UTC) on which the user submitted anything, ascending. */
async function practiceDays(userId) {
  return (
    await db.all(
      "SELECT DISTINCT to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d FROM submissions WHERE user_id = ? ORDER BY d",
      userId,
    )
  ).map((r) => r.d);
}

/**
 * Current streak counts back from today, but a streak is still alive if the
 * last practice day was yesterday -- the day isn't over yet, so it should not
 * read as broken until a full day has been missed.
 */
export async function streakFor(userId, today = new Date().toISOString().slice(0, 10)) {
  const days = (await practiceDays(userId)).map(dayNumber);
  if (days.length === 0) return { current: 0, longest: 0, lastPracticeDay: null, practicedToday: false };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i += 1) {
    run = days[i] === days[i - 1] + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }

  const last = days[days.length - 1];
  const todayN = dayNumber(today);
  let current = 0;
  if (last >= todayN - 1) {
    current = 1;
    for (let i = days.length - 1; i > 0 && days[i] === days[i - 1] + 1; i -= 1) current += 1;
  }
  return {
    current,
    longest,
    lastPracticeDay: new Date(last * DAY_MS).toISOString().slice(0, 10),
    practicedToday: last === todayN,
  };
}

async function solvedStats(userId) {
  const rows = await db.all(
    `SELECT q.id AS qid, q.difficulty, q.topic_slug AS topic
     FROM submissions s JOIN questions q ON q.id = s.question_id
     WHERE s.user_id = ? AND s.verdict = 'Accepted'
     GROUP BY q.id`,
    userId,
  );
  const byDifficulty = { easy: 0, medium: 0, hard: 0 };
  const topics = new Set();
  let points = 0;
  for (const r of rows) {
    byDifficulty[r.difficulty] = (byDifficulty[r.difficulty] ?? 0) + 1;
    topics.add(r.topic);
    points += POINTS[r.difficulty] ?? 10;
  }
  return { solved: rows.length, byDifficulty, topics: topics.size, points };
}

/** First-attempt solves: problems whose very first submission was Accepted. */
async function firstTrySolves(userId) {
  return (
    await db.get(
      `SELECT COUNT(*) AS n FROM (
         SELECT question_id, MIN(id) AS first_id FROM submissions WHERE user_id = ? GROUP BY question_id
       ) f JOIN submissions s ON s.id = f.first_id WHERE s.verdict = 'Accepted'`,
      userId,
    )
  ).n;
}

export const BADGES = [
  { id: 'first_solve', name: 'First Solve', description: 'Solve your first problem.', test: (m) => m.solved >= 1 },
  { id: 'ten_solves', name: 'Ten Down', description: 'Solve 10 different problems.', test: (m) => m.solved >= 10 },
  { id: 'fifty_solves', name: 'Fifty Club', description: 'Solve 50 different problems.', test: (m) => m.solved >= 50 },
  { id: 'streak_3', name: '3-Day Streak', description: 'Practise three days in a row.', test: (m) => m.longest >= 3 },
  { id: 'streak_7', name: 'Week Warrior', description: 'Practise seven days in a row.', test: (m) => m.longest >= 7 },
  { id: 'streak_30', name: 'Unstoppable', description: 'Practise thirty days in a row.', test: (m) => m.longest >= 30 },
  { id: 'hard_solver', name: 'Hard Mode', description: 'Solve a hard problem.', test: (m) => m.byDifficulty.hard >= 1 },
  { id: 'explorer', name: 'Explorer', description: 'Solve problems in 5 different topics.', test: (m) => m.topics >= 5 },
  { id: 'first_try', name: 'Clean Run', description: 'Solve a problem on your first attempt.', test: (m) => m.firstTry >= 1 },
];

async function metrics(userId) {
  const [s, streak, firstTry] = await Promise.all([
    solvedStats(userId),
    streakFor(userId),
    firstTrySolves(userId),
  ]);
  return { ...s, longest: streak.longest, firstTry };
}

/** Award any newly-earned badges; returns just the new ones. */
export async function awardBadges(userId) {
  const m = await metrics(userId);
  const have = new Set((await db.all('SELECT badge FROM user_badges WHERE user_id = ?', userId)).map((r) => r.badge));
  const fresh = [];
  for (const b of BADGES) {
    if (!have.has(b.id) && b.test(m)) {
      await db.run('INSERT INTO user_badges (user_id, badge) VALUES (?, ?) ON CONFLICT DO NOTHING', userId, b.id);
      fresh.push({ id: b.id, name: b.name, description: b.description });
    }
  }
  return fresh;
}

export async function achievementsFor(userId) {
  await awardBadges(userId);
  const earned = new Map(
    (await db.all('SELECT badge, awarded_at FROM user_badges WHERE user_id = ?', userId)).map((r) => [
      r.badge,
      r.awarded_at,
    ]),
  );
  const [m, streak] = await Promise.all([metrics(userId), streakFor(userId)]);
  return {
    streak,
    points: m.points,
    solved: m.solved,
    badges: BADGES.map((b) => ({
      id: b.id, name: b.name, description: b.description,
      earned: earned.has(b.id), earnedAt: earned.get(b.id) ?? null,
    })),
  };
}

/** Ranked list of class members who opted in. Everyone else is only counted, never named. */
export async function leaderboardFor(classId) {
  const members = await db.all(
    `SELECT u.id, u.display_name, u.leaderboard_optin FROM class_members m
     JOIN users u ON u.id = m.user_id WHERE m.class_id = ?`,
    classId,
  );
  const optedIn = members.filter((u) => u.leaderboard_optin);
  const entries = (
    await Promise.all(
      optedIn.map(async (u) => {
        const [s, streak] = await Promise.all([solvedStats(u.id), streakFor(u.id)]);
        return { userId: u.id, name: u.display_name, points: s.points, solved: s.solved, streak: streak.current };
      }),
    )
  ).sort((a, b) => b.points - a.points || b.solved - a.solved || a.name.localeCompare(b.name));

  // Standard competition ranking: ties share a rank.
  let rank = 0;
  entries.forEach((e, i) => {
    if (i === 0 || e.points !== entries[i - 1].points || e.solved !== entries[i - 1].solved) rank = i + 1;
    e.rank = rank;
  });
  return { entries, participants: entries.length, hidden: members.length - entries.length };
}

/** Monday 00:00 UTC of the week containing `now`, as 'YYYY-MM-DD'. */
export function weekStart(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(d.getTime() - dow * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Weekly goals built from the weakest topics the student has attempted
 * (topping up with untouched topics for newcomers), plus a consistency goal.
 */
export async function studyPlanFor(userId, now = new Date()) {
  const start = weekStart(now);
  const profiles = await db.all(
    'SELECT topic_slug, proficiency, next_difficulty FROM skill_profiles WHERE user_id = ? ORDER BY proficiency ASC',
    userId,
  );

  const picks = profiles.slice(0, 3).map((p) => ({ topic: p.topic_slug, difficulty: p.next_difficulty ?? 'easy', proficiency: p.proficiency }));
  if (picks.length < 3) {
    const seen = new Set(profiles.map((p) => p.topic_slug));
    for (const t of TOPICS) {
      if (picks.length >= 3) break;
      if (!seen.has(t.slug)) picks.push({ topic: t.slug, difficulty: 'easy', proficiency: null });
    }
  }

  // Difficulty is part of the goal ("solve 2 EASY array problems"), so it has to
  // be part of the count too -- otherwise a hard solve ticks off an easy goal
  // and the progress figure contradicts the goal's own wording.
  const goals = await Promise.all(
    picks.map(async (p) => {
      const row = await db.get(
        `SELECT COUNT(DISTINCT s.question_id) AS n FROM submissions s JOIN questions q ON q.id = s.question_id
         WHERE s.user_id = ? AND s.verdict = 'Accepted' AND q.topic_slug = ? AND q.difficulty = ?
           AND to_char(s.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') >= ?`,
        userId,
        p.topic,
        p.difficulty,
        start,
      );
      const done = row.n;
      return {
        id: `topic:${p.topic}`,
        kind: 'topic',
        topicSlug: p.topic,
        title: `Solve 2 ${p.difficulty} ${topicName(p.topic)} problems`,
        reason: p.proficiency === null ? 'A new topic to broaden your profile.' : `One of your weaker topics (proficiency ${Math.round(p.proficiency)}%).`,
        difficulty: p.difficulty,
        target: 2,
        done: Math.min(done, 2),
        complete: done >= 2,
      };
    }),
  );

  const daysDone = (
    await db.get(
      `SELECT COUNT(DISTINCT to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')) AS n
       FROM submissions WHERE user_id = ? AND to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') >= ?`,
      userId,
      start,
    )
  ).n;
  goals.push({
    id: 'consistency', kind: 'consistency', topicSlug: null,
    title: 'Practise on 4 different days', reason: 'Little and often beats a weekend cram.',
    difficulty: null, target: 4, done: Math.min(daysDone, 4), complete: daysDone >= 4,
  });

  return { weekStart: start, goals, completed: goals.filter((g) => g.complete).length, total: goals.length };
}
