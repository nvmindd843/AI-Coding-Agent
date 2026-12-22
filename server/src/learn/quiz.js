/**
 * Understanding checks for the learning path.
 *
 * The platform only ever asked students to write code. Reading it is the other
 * half of the skill, and it is the half that catches misconceptions — someone
 * can pass "reverse a string" while still believing 7 / 2 is 3 in Python.
 *
 * Two kinds of item, and the difference between them matters:
 *
 *   predict_output — a complete, short program. The correct answer is NOT
 *     stored here. It is derived by executing the snippet at load time and
 *     re-executing it to confirm determinism, exactly as a problem's expected
 *     outputs are derived from its reference solution. That means an item
 *     cannot ship with a wrong answer key: if what I believed a snippet
 *     printed disagrees with what it actually prints, the machine wins.
 *
 *   mcq — a judgement no program can settle (a complexity class, a design
 *     choice). The answer here IS authored, so these are held to a different
 *     standard: the answer must be uncontroversial, and the explanation has to
 *     say why the near-miss options are wrong.
 *
 * `expect` on a predict_output item is my prediction, kept only so the loader
 * can flag a disagreement loudly instead of silently accepting whatever ran.
 */

const PREDICT = (o) => ({ ...o, kind: 'predict_output' });
const MCQ = (o) => ({ ...o, kind: 'mcq' });

export const QUIZ = [
  /* ================= Module: io ================= */
  PREDICT({
    moduleId: 'io',
    prompt: 'Both values were read as text rather than converted. What does this print?',
    language: 'python',
    snippet: `a = "3"
b = "4"
print(a + b)`,
    expect: '34',
    explanation:
      'The + operator joins two strings instead of adding two numbers, so you get 34 rather than 7. This is the single most common first-week bug: input() always hands you text, and you have to convert it with int() before doing arithmetic.',
  }),

  PREDICT({
    moduleId: 'io',
    prompt: 'What does this print, exactly?',
    language: 'python',
    snippet: `print("Sum:", 2 + 3)`,
    expect: 'Sum: 5',
    explanation:
      'print() separates its arguments with a single space, so the output is "Sum: 5" and not "Sum:5". Worth knowing precisely, because on these problems an unexpected space is the difference between Accepted and Wrong Answer.',
  }),

  MCQ({
    moduleId: 'io',
    prompt:
      'A problem says: "Print a single integer." Your logic is perfect and your program prints "Answer: 42". What verdict do you get?',
    options: ['Accepted', 'Wrong Answer', 'Runtime Error', 'Compilation Error'],
    answer: 'Wrong Answer',
    explanation:
      'The grader compares your entire output against the expected output. "Answer: 42" is not "42", so it is a Wrong Answer — the program ran fine, which is why it is not a Runtime Error, and it compiled fine, which is why it is not a Compilation Error. Never print labels or prompts.',
  }),

  /* ================= Module: conditions ================= */
  PREDICT({
    moduleId: 'conditions',
    prompt: 'Careful — this is Python. What does it print?',
    language: 'python',
    snippet: `print(-7 % 2)`,
    expect: '1',
    explanation:
      'Python gives 1, because its remainder always takes the sign of the divisor. Java, C and JavaScript give -1 for the same expression. That is exactly why testing oddness with "n % 2 == 1" is unsafe: it is true in Python for negative odd numbers but false in Java. Comparing "n % 2 != 0" works everywhere.',
  }),

  PREDICT({
    moduleId: 'conditions',
    prompt: 'How many lines does this print?',
    language: 'python',
    snippet: `x = 5
if x > 3:
    print("big")
if x > 1:
    print("also big")`,
    expect: 'big\nalso big',
    explanation:
      'Both, because these are two independent if statements and each is tested on its own. Had the second been elif, it would have been skipped once the first matched. Two ifs and an if/elif behave differently and the difference is easy to miss.',
  }),

  MCQ({
    moduleId: 'conditions',
    prompt: 'Which test correctly identifies an odd number in Python, Java and JavaScript alike?',
    options: ['n % 2 == 1', 'n % 2 != 0', 'n / 2 != 0', 'n % 2 > 0'],
    answer: 'n % 2 != 0',
    explanation:
      'For a negative odd number, Java and JavaScript give n % 2 == -1, so both "== 1" and "> 0" fail there. "n / 2 != 0" is not a parity test at all. Only "!= 0" is correct in every one of the three languages.',
  }),

  /* ================= Module: loops ================= */
  PREDICT({
    moduleId: 'loops',
    prompt: 'What does this print?',
    language: 'python',
    snippet: `for i in range(1, 4):
    print(i)`,
    expect: '1\n2\n3',
    explanation:
      'range(1, 4) stops before 4, so it yields 1, 2, 3. To include n you need range(1, n + 1). This off-by-one is the most frequent loop error there is.',
  }),

  PREDICT({
    moduleId: 'loops',
    prompt: 'The accumulator starts at the wrong value. What does this print?',
    language: 'python',
    snippet: `p = 0
for i in range(1, 5):
    p *= i
print(p)`,
    expect: '0',
    explanation:
      'Zero. A running product must start at 1 — anything multiplied by 0 stays 0 forever, so the loop runs four times and changes nothing. A running sum starts at 0; a running product starts at 1.',
  }),

  PREDICT({
    moduleId: 'loops',
    prompt: 'What is the final total?',
    language: 'python',
    snippet: `total = 0
for i in range(5):
    total += i
print(total)`,
    expect: '10',
    explanation:
      'range(5) gives 0, 1, 2, 3, 4, which sum to 10 — not 15. Starting from 0 rather than 1 is the other half of the range trap.',
  }),

  MCQ({
    moduleId: 'loops',
    prompt: 'Two loops, each running n times, one nested inside the other. How does the running time grow?',
    options: ['O(1)', 'O(n)', 'O(n log n)', 'O(n^2)'],
    answer: 'O(n^2)',
    explanation:
      'The inner loop runs n times for each of the n outer passes, so the body executes n x n times. Nesting multiplies; running two loops one after the other would only add, giving O(n).',
  }),

  /* ================= Module: numbers ================= */
  PREDICT({
    moduleId: 'numbers',
    prompt: 'What does this print?',
    language: 'python',
    snippet: `n = 1234
print(n % 10, n // 10)`,
    expect: '4 123',
    explanation:
      '% 10 gives the last digit and // 10 removes it. Repeating those two operations in a loop is how you walk the digits of a number from right to left.',
  }),

  PREDICT({
    moduleId: 'numbers',
    prompt: 'Two kinds of division. What are the two lines?',
    language: 'python',
    snippet: `print(7 / 2)
print(7 // 2)`,
    expect: '3.5\n3',
    explanation:
      'In Python, / always produces a float and // truncates toward negative infinity. Printing 3.5 where an integer was required is a Wrong Answer, so use // whenever the answer is a whole number. JavaScript has no // and needs Math.floor().',
  }),

  MCQ({
    moduleId: 'numbers',
    prompt: 'You test whether n is prime by trying every divisor from 2 up to the square root of n. How does that grow?',
    options: ['O(1)', 'O(log n)', 'O(sqrt n)', 'O(n)'],
    answer: 'O(sqrt n)',
    explanation:
      'The loop runs about sqrt(n) times, so the cost is O(sqrt n). Testing every divisor up to n would be O(n) — correct but far too slow at a limit of a million. The square root is enough because any divisor above it pairs with one below it.',
  }),

  /* ================= Module: strings ================= */
  PREDICT({
    moduleId: 'strings',
    prompt: 'What does this print?',
    language: 'python',
    snippet: `s = "hello"
print(s[0], s[-1], len(s))`,
    expect: 'h o 5',
    explanation:
      'Indexing starts at 0, so s[0] is the first character. A negative index counts from the end, so s[-1] is the last — which is also s[len(s) - 1]. Java and JavaScript have no negative indexing and need that longer form.',
  }),

  PREDICT({
    moduleId: 'strings',
    prompt: 'What does this slice produce?',
    language: 'python',
    snippet: `s = "abc"
print(s[::-1])`,
    expect: 'cba',
    explanation:
      'A step of -1 walks the string backwards, so this is the shortest way to reverse one in Python. Java needs new StringBuilder(s).reverse().toString() and JavaScript needs split-reverse-join.',
  }),

  PREDICT({
    moduleId: 'strings',
    prompt: 'What shape does this print?',
    language: 'python',
    snippet: `for i in range(1, 4):
    print("*" * i)`,
    expect: '*\n**\n***',
    explanation:
      'Multiplying a string repeats it, and each print() ends the line, giving a growing triangle. The usual pattern bug is a newline after every character instead of after every row.',
  }),

  /* ================= Module: arrays ================= */
  PREDICT({
    moduleId: 'arrays',
    prompt: 'What does this print?',
    language: 'python',
    snippet: `a = [3, 1, 4]
print(a[0], len(a), sum(a))`,
    expect: '3 3 8',
    explanation:
      'a[0] is the first element, len(a) counts them, and sum(a) adds them. Note len(a) is 3 while the largest valid index is 2 — reaching for a[len(a)] is how you get an index error.',
  }),

  PREDICT({
    moduleId: 'arrays',
    prompt: 'This is meant to find the largest value. What does it actually print?',
    language: 'python',
    snippet: `a = [-5, -2, -9]
best = 0
for v in a:
    if v > best:
        best = v
print(best)`,
    expect: '0',
    explanation:
      'It prints 0, which is not even in the array. Initialising a maximum to 0 only works when some value is positive; here every value is below 0, so nothing ever replaces it. Always start from the first element instead. The correct answer is -2.',
  }),

  MCQ({
    moduleId: 'arrays',
    prompt: 'Which approach finds the largest element of an array of n values in O(n) time?',
    options: [
      'Compare every pair of elements with two nested loops',
      'Sort the array, then take the last element',
      'Track the largest seen in a single pass',
      'Search the array once for each possible value',
    ],
    answer: 'Track the largest seen in a single pass',
    explanation:
      'One pass with a running maximum is O(n). Sorting first is correct but O(n log n), which is more work than the problem needs, and comparing every pair is O(n^2). Doing more work than necessary is not wrong, but it is what makes large tests time out.',
  }),

  /* ================= Module: search-sort ================= */
  PREDICT({
    moduleId: 'search-sort',
    prompt: 'This is JavaScript, and the result surprises most people. What does it print?',
    language: 'javascript',
    snippet: `const a = [10, 9, 2];
a.sort();
console.log(a.join(","));`,
    expect: '10,2,9',
    explanation:
      'JavaScript sorts by converting values to strings unless you supply a comparator, and as text "10" comes before "2". You need a.sort((x, y) => x - y) for numbers. Python and Java sort numerically by default, so this trap is specific to JavaScript.',
  }),

  PREDICT({
    moduleId: 'search-sort',
    prompt: 'A binary search step. What are the two values printed?',
    language: 'python',
    snippet: `lo, hi = 0, 9
mid = (lo + hi) // 2
print(mid, (0 + 9) / 2)`,
    expect: '4 4.5',
    explanation:
      'Integer division gives 4, the index you can actually use; plain division gives 4.5, which is not a valid index. Every binary search needs the truncating form — // in Python, Math.floor in JavaScript.',
  }),

  MCQ({
    moduleId: 'search-sort',
    prompt: 'Roughly how many comparisons does a binary search need on a sorted array of 1,000,000 elements?',
    options: ['About 20', 'About 1,000', 'About 20,000', 'About 1,000,000'],
    answer: 'About 20',
    explanation:
      'Each step halves the range, so the count is log2(1,000,000), which is just under 20. A linear scan would need up to a million. That gap — 20 against 1,000,000 — is the clearest demonstration of why algorithm choice matters more than micro-optimisation.',
  }),

  /* ================= Module: recursion-dp ================= */
  PREDICT({
    moduleId: 'recursion-dp',
    prompt: 'What does this print?',
    language: 'python',
    snippet: `def f(n):
    if n <= 1:
        return n
    return f(n - 1) + f(n - 2)
print(f(7))`,
    expect: '13',
    explanation:
      'This is Fibonacci with f(0) = 0 and f(1) = 1, so the sequence is 0, 1, 1, 2, 3, 5, 8, 13 and f(7) is 13. The answer is right, but the method recomputes the same values over and over — which the next question is about.',
  }),

  PREDICT({
    moduleId: 'recursion-dp',
    prompt: 'The counter shows how much work the naive version repeats. What does it print?',
    language: 'python',
    snippet: `calls = 0
def f(n):
    global calls
    calls += 1
    if n <= 1:
        return n
    return f(n - 1) + f(n - 2)
f(20)
print(calls)`,
    expect: '21891',
    explanation:
      'Nearly twenty-two thousand calls to compute a single value that a loop gets in twenty steps. The exact count is 2 x Fib(n+1) - 1, and it roughly doubles for every increase of 1 in n — which is what exponential growth means in practice, and precisely why memoising, or building the answer up in a loop, is not an optimisation but a necessity.',
  }),

  MCQ({
    moduleId: 'recursion-dp',
    prompt: 'What is missing from a recursive function that causes a stack overflow?',
    options: [
      'A return type',
      'A base case that stops the recursion',
      'A loop inside the function',
      'A global variable',
    ],
    answer: 'A base case that stops the recursion',
    explanation:
      'Without a base case — or with one the recursion can step straight past, such as testing n == 0 while n decreases by 2 — the calls never stop and the call stack fills up. The platform reports that as a Runtime Error.',
  }),

  /* ================= Module: beyond ================= */
  PREDICT({
    moduleId: 'beyond',
    prompt: 'A frequency count. What does this print?',
    language: 'python',
    snippet: `seen = {}
for ch in "abca":
    seen[ch] = seen.get(ch, 0) + 1
print(seen["a"], len(seen))`,
    expect: '2 3',
    explanation:
      '"a" occurs twice and there are three distinct keys (a, b, c). get(ch, 0) supplies a default so the first occurrence does not raise a KeyError — the usual way this loop is written wrongly.',
  }),

  PREDICT({
    moduleId: 'beyond',
    prompt: 'A stack. What does this print?',
    language: 'python',
    snippet: `st = []
for ch in "abc":
    st.append(ch)
print(st.pop(), st.pop())`,
    expect: 'c b',
    explanation:
      'A stack returns items in the reverse of the order they went in — last in, first out. That property is exactly what matching brackets needs, because a closing bracket always pairs with the most recent unmatched opening one.',
  }),

  MCQ({
    moduleId: 'beyond',
    prompt: 'What does replacing a "scan the array to check membership" loop with a hash map change?',
    options: [
      'Each lookup goes from O(n) to O(1) on average',
      'Each lookup goes from O(1) to O(n)',
      'Nothing changes, it is only tidier',
      'It makes the program use less memory',
    ],
    answer: 'Each lookup goes from O(n) to O(1) on average',
    explanation:
      'A hash map answers "have I seen this?" in constant time on average, instead of scanning. Inside a loop over n elements, that turns O(n^2) into O(n). It costs extra memory rather than saving it — that trade, memory for speed, is the whole point.',
  }),
];

/** Items belonging to one curriculum module, in authored order. */
export const quizForModule = (moduleId) => QUIZ.filter((q) => q.moduleId === moduleId);
