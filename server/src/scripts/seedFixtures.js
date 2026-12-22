/**
 * Seeds two fixture questions and a demo account.
 *
 * These are TEST DATA for exercising the execution, evaluation and analytics
 * pipeline without spending API calls — they are not a substitute for the
 * question generator, which is LLM-only. They go through the exact same
 * validation path as a generated question (reference solution executed,
 * examples checked, determinism verified), so this also serves as an
 * end-to-end test of the validator.
 *
 *   npm --prefix server run seed:fixtures
 */
import { db, initDb } from '../db/index.js';
import { registerUser } from '../auth/index.js';
import { ingestDraft } from '../questions/generator.js';

const DEMO = { email: 'demo@example.com', password: 'demo-password-123', displayName: 'Demo Student' };

const pairsWithTargetSum = {
  title: 'Pairs With Target Sum',
  statement:
    'You are given an array of n integers and a target value k. Count the number of index pairs (i, j) with i < j such that the sum of the two elements at those positions is exactly k. Two pairs are different if their index pairs differ, even when the values are identical.',
  inputFormat:
    'The first line contains two integers n and k separated by a single space. The second line contains n integers separated by single spaces, the elements of the array.',
  outputFormat: 'Print a single integer: the number of index pairs whose elements sum to k.',
  constraints: ['1 <= n <= 200000', '-1000000000 <= k <= 1000000000', '-1000000000 <= a[i] <= 1000000000'],
  examples: [
    {
      input: '5 6\n1 5 3 3 2\n',
      output: '2',
      explanation: 'The pairs are (1,5) at positions 1 and 2, and (3,3) at positions 3 and 4.',
    },
    {
      input: '4 100\n1 2 3 4\n',
      output: '0',
      explanation: 'No two elements sum to 100.',
    },
  ],
  difficulty: 'easy',
  topic: 'hashing',
  timeComplexity: 'O(n)',
  spaceComplexity: 'O(n)',
  referenceSolutionPython: `import sys
from collections import defaultdict

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0]); k = int(data[1])
    a = [int(x) for x in data[2:2 + n]]
    seen = defaultdict(int)
    total = 0
    for v in a:
        total += seen[k - v]
        seen[v] += 1
    sys.stdout.write(str(total))

main()
`,
  visibleTests: [
    { input: '5 6\n1 5 3 3 2\n', category: 'basic', explanation: 'The worked example from the statement.' },
    { input: '4 100\n1 2 3 4\n', category: 'basic', explanation: 'No pair reaches the target.' },
    { input: '6 0\n-3 3 0 0 -3 3\n', category: 'normal', explanation: 'Negatives, zeros and duplicates together.' },
  ],
  testGeneratorPython: `import random

random.seed(20260815)

def emit(cat, n, k, arr):
    print("###CASE " + cat)
    print(str(n) + " " + str(k))
    print(" ".join(str(x) for x in arr))

emit("basic", 5, 6, [1, 5, 3, 3, 2])
emit("basic", 4, 100, [1, 2, 3, 4])
emit("basic", 3, 4, [2, 2, 2])

emit("boundary", 1, 5, [5])
emit("boundary", 2, -2000000000, [-1000000000, -1000000000])
emit("boundary", 2, 2000000000, [1000000000, 1000000000])

emit("edge", 6, 0, [0, 0, 0, 0, 0, 0])
emit("edge", 5, 0, [-3, 3, 0, 0, 7])
emit("edge", 4, -7, [-1000000000, 1000000000, -7, 0])

for i in range(4):
    n = random.randint(10, 400)
    arr = [random.randint(-50, 50) for _ in range(n)]
    emit("random", n, random.randint(-20, 20), arr)

for i in range(2):
    n = random.randint(1000, 3000)
    arr = [random.randint(-1000, 1000) for _ in range(n)]
    emit("normal", n, random.randint(-100, 100), arr)

n = 60000
arr = [random.randint(-100000, 100000) for _ in range(n)]
emit("large", n, 0, arr)

n = 150000
arr = [random.randint(0, 3) for _ in range(n)]
emit("stress", n, 3, arr)
`,
};

const runLengthEncode = {
  title: 'Longest Run Of Equal Characters',
  statement:
    'You are given a single line containing a string s made only of lowercase English letters. A run is a maximal block of consecutive equal characters. Determine the length of the longest run in s, and the character that run is made of. If several runs share the maximum length, report the one that starts earliest in the string.',
  inputFormat: 'A single line containing the string s.',
  outputFormat:
    'Print the character of the longest run, then a single space, then the length of that run.',
  constraints: ['1 <= length of s <= 200000', 's contains only lowercase English letters'],
  examples: [
    { input: 'aabbbcc\n', output: 'b 3', explanation: 'The run of three b characters is the longest.' },
    { input: 'abcd\n', output: 'a 1', explanation: 'Every run has length 1, so the earliest one wins.' },
  ],
  difficulty: 'easy',
  topic: 'strings',
  timeComplexity: 'O(n)',
  spaceComplexity: 'O(1)',
  referenceSolutionPython: `import sys

def main():
    s = sys.stdin.readline().strip()
    best_char = s[0]
    best_len = 1
    cur_len = 1
    for i in range(1, len(s)):
        if s[i] == s[i - 1]:
            cur_len += 1
        else:
            cur_len = 1
        if cur_len > best_len:
            best_len = cur_len
            best_char = s[i]
    sys.stdout.write(best_char + " " + str(best_len))

main()
`,
  visibleTests: [
    { input: 'aabbbcc\n', category: 'basic', explanation: 'The worked example from the statement.' },
    { input: 'abcd\n', category: 'basic', explanation: 'All runs are length one.' },
    { input: 'zzzzzz\n', category: 'normal', explanation: 'The whole string is one run.' },
  ],
  testGeneratorPython: `import random

random.seed(20260815)

def emit(cat, s):
    print("###CASE " + cat)
    print(s)

emit("basic", "aabbbcc")
emit("basic", "abcd")
emit("basic", "zzzzzz")

emit("boundary", "a")
emit("boundary", "ab")
emit("boundary", "aa")

emit("edge", "aabb")
emit("edge", "abbbbba")
emit("edge", "a" * 50 + "b" * 50)

for i in range(4):
    n = random.randint(20, 500)
    emit("random", "".join(random.choice("abc") for _ in range(n)))

for i in range(2):
    n = random.randint(2000, 5000)
    emit("normal", "".join(random.choice("abcdefghij") for _ in range(n)))

emit("large", "".join(random.choice("ab") for _ in range(120000)))
emit("stress", "a" * 200000)
`,
};

async function main() {
  await initDb();
  let user = await db.get('SELECT * FROM users WHERE email = ?', DEMO.email);
  if (!user) {
    user = await registerUser(DEMO);
    console.log(`Created demo account: ${DEMO.email} / ${DEMO.password}`);
  } else {
    console.log(`Demo account already exists: ${DEMO.email}`);
  }

  for (const [draft, topic, difficulty] of [
    [pairsWithTargetSum, 'hashing', 'easy'],
    [runLengthEncode, 'strings', 'easy'],
  ]) {
    const existing = await db.get('SELECT id, public_id, created_by FROM questions WHERE title = ?', draft.title);
    if (existing) {
      // Questions are scoped to the account that owns them. If a fixture was
      // seeded under an account that no longer exists, re-attach it so the
      // demo account can still see it.
      if (existing.created_by !== user.id) {
        await db.run('UPDATE questions SET created_by = ? WHERE id = ?', user.id, existing.id);
        console.log(`Re-attached fixture to ${DEMO.email}: ${draft.title} (${existing.public_id})`);
      } else {
        console.log(`Fixture already present: ${draft.title} (${existing.public_id})`);
      }
      continue;
    }
    const q = await ingestDraft({ draft, topicSlug: topic, difficulty, userId: user.id });
    const counts = await db.get(
      'SELECT SUM(is_hidden) AS hidden, COUNT(*) - SUM(is_hidden) AS visible FROM test_cases WHERE question_id = ?',
      q.id,
    );
    console.log(`Seeded ${q.public_id} "${q.title}" — ${counts.visible} visible, ${counts.hidden} hidden tests`);
  }

  console.log('\nFixtures ready.');
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

