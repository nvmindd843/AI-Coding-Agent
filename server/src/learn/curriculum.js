/**
 * The learning path.
 *
 * A bank of problems is not a curriculum. A first-year student who opens
 * "Practice" and is handed a random problem has no idea whether they are
 * stuck because the problem is hard or because they have not met the idea it
 * needs yet. This file supplies the missing ordering: nine modules, each with
 * the concept stated plainly, the syntax in all three supported languages, the
 * mistakes that actually catch people, and the problems that drill it.
 *
 * Modules are ordered but never locked. Blocking a student out of module four
 * because they skipped a problem in module three punishes curiosity; the path
 * recommends a next step instead, and lets them go anywhere.
 *
 * Problems are referenced by title. A title that is not in the database yet
 * (bank still seeding, or a problem that failed validation) is simply omitted
 * from the response rather than shown as a broken link.
 */

export const MODULES = [
  {
    id: 'io',
    title: 'Reading Input and Printing Output',
    goal: 'Get a value in, get an answer out. Everything else builds on this.',
    concept: {
      idea:
        'Your program is handed its input on standard input and is judged on what it writes to standard output. Nothing else counts: no prompts, no labels, no "Enter a number:" — the grader compares your output against the expected output character for character, so a friendly extra word is a wrong answer. Read exactly what the Input Format describes, print exactly what the Output Format describes.',
      syntax: {
        python: 'n = int(input())              # one number on its own line\na, b = map(int, input().split())   # two numbers on one line\ns = input().strip()               # a line of text\nprint(n)',
        java: 'Scanner sc = new Scanner(System.in);\nint n = sc.nextInt();\nint a = sc.nextInt(), b = sc.nextInt();\nSystem.out.println(n);',
        javascript: "const lines = require('fs').readFileSync(0, 'utf8').split('\\n');\nconst n = Number(lines[0]);\nconst [a, b] = lines[0].trim().split(/\\s+/).map(Number);\nconsole.log(n);",
      },
      mistakes: [
        'Printing a prompt such as "Enter n:" — the grader counts it as part of your answer.',
        'Forgetting to convert text to a number, so "3" + "4" becomes "34" instead of 7.',
        'Reading only the first value on a line that contains several.',
      ],
    },
    problems: ['Add Two Numbers', 'Largest of Three Numbers'],
  },

  {
    id: 'conditions',
    title: 'Conditions and Decisions',
    goal: 'Make the program choose between two answers, and cover every case.',
    concept: {
      idea:
        'An if statement asks a yes-or-no question and runs different code depending on the answer. The hard part is not the syntax, it is coverage: whenever you write a condition, ask what happens at the boundary and what happens for the values you did not picture. Zero, one, negatives and equal values are where almost every wrong answer lives.',
      syntax: {
        python: 'if n % 2 == 0:\n    print("EVEN")\nelif n > 0:\n    print("ODD POSITIVE")\nelse:\n    print("ODD NEGATIVE")',
        java: 'if (n % 2 == 0) {\n    System.out.println("EVEN");\n} else {\n    System.out.println("ODD");\n}',
        javascript: 'if (n % 2 === 0) {\n  console.log("EVEN");\n} else {\n  console.log("ODD");\n}',
      },
      mistakes: [
        'Using = (assignment) where == (comparison) was meant.',
        'Testing n % 2 == 1 for oddness: for a negative odd number many languages give -1, so the test fails. Test n % 2 == 0 instead.',
        'Conditions that do not cover equality, so the case a == b falls through to the wrong branch.',
      ],
    },
    problems: ['Even or Odd', 'Prime or Not'],
  },

  {
    id: 'loops',
    title: 'Loops and Counting',
    goal: 'Repeat work a controlled number of times, and accumulate a result.',
    concept: {
      idea:
        'A loop repeats a block of code. Almost every loop you write for these problems follows one pattern: set up an accumulator before the loop, update it once per iteration, print it after. The accumulator starts at 0 for a sum and at 1 for a product — starting a product at 0 leaves it at 0 forever. Check your loop bounds every single time: off-by-one at the last iteration is the most common bug in programming.',
      syntax: {
        python: 'total = 0\nfor i in range(1, n + 1):   # 1 to n inclusive; range(1, n) stops at n-1\n    total += i\nprint(total)',
        java: 'long total = 0;\nfor (int i = 1; i <= n; i++) {\n    total += i;\n}\nSystem.out.println(total);',
        javascript: 'let total = 0;\nfor (let i = 1; i <= n; i++) {\n  total += i;\n}\nconsole.log(total);',
      },
      mistakes: [
        'Python: range(1, n) excludes n. You almost always want range(1, n + 1).',
        'Declaring the accumulator inside the loop, so it resets every iteration.',
        'A while loop whose variable is never updated, which runs forever and is graded as a Time Limit Exceeded.',
      ],
    },
    problems: [
      'Sum of the First N Natural Numbers',
      'Multiplication Table',
      'Count the Digits',
      'Factorial',
    ],
  },

  {
    id: 'numbers',
    title: 'Digits and Number Theory',
    goal: 'Take numbers apart with division and remainder, and spot when brute force is too slow.',
    concept: {
      idea:
        'Two operators let you dismantle any number: n % 10 gives its last digit, and n // 10 removes that digit. A loop over those two steps walks the digits from right to left. This module is also where efficiency first bites: testing every possible divisor up to n is fine when n is small and hopeless when n is a billion. Testing only up to the square root of n, or using Euclid\'s algorithm for a greatest common divisor, turns an impossible loop into about thirty steps.',
      syntax: {
        python: '# walk the digits\nwhile n > 0:\n    digit = n % 10\n    n //= 10        # integer division: use // not /\n\n# gcd by Euclid\nwhile b:\n    a, b = b, a % b',
        java: 'while (n > 0) {\n    int digit = n % 10;\n    n /= 10;      // integer division on ints already truncates\n}\n\nwhile (b != 0) { int t = b; b = a % b; a = t; }',
        javascript: 'while (n > 0) {\n  const digit = n % 10;\n  n = Math.floor(n / 10);   // / gives a fraction, so floor it\n}\n\nwhile (b) { [a, b] = [b, a % b]; }',
      },
      mistakes: [
        'Using / instead of // in Python, or forgetting Math.floor in JavaScript: the value becomes a fraction and the loop never ends.',
        'A "while n > 0" digit loop prints nothing for n = 0. Handle zero before the loop.',
        'Looping to n instead of to the square root of n when testing for primality — correct, but far too slow at the stated limits.',
      ],
    },
    problems: ['Reverse the Digits', 'Greatest Common Divisor'],
  },

  {
    id: 'strings',
    title: 'Strings and Patterns',
    goal: 'Walk a string character by character, and build multi-line output.',
    concept: {
      idea:
        'A string is a sequence you can index and loop over just like a list, with positions counting from zero. The last character sits at position length - 1. Pattern-printing problems are really nested-loop problems: the outer loop counts the lines, the inner loop builds one line. Be precise about where your newlines go — printing a newline per character instead of per line is the classic pattern bug.',
      syntax: {
        python: 'for ch in s:\n    if ch in "aeiou":\n        count += 1\n\nprint(s[::-1])         # reversed\nprint("*" * i)         # i asterisks',
        java: 'for (int i = 0; i < s.length(); i++) {\n    char ch = s.charAt(i);\n}\nnew StringBuilder(s).reverse().toString();\n"*".repeat(i);',
        javascript: 'for (const ch of s) { /* ... */ }\ns.split("").reverse().join("");\n"*".repeat(i);',
      },
      mistakes: [
        'Forgetting to strip the trailing newline from the line you read, so it counts as a character.',
        'Indexing up to s.length() instead of s.length() - 1 and running off the end.',
        'Adding a space between pattern characters when the expected output has none.',
      ],
    },
    problems: ['Count the Vowels', 'Reverse the String', 'Right Triangle of Stars', 'Palindrome Check'],
  },

  {
    id: 'arrays',
    title: 'Arrays',
    goal: 'Store many values, then make one pass to compute what you need.',
    concept: {
      idea:
        'An array holds n values you can reach by position. The standard shape of these problems is: read n, read n values, then walk them once while keeping a running result. When you need a maximum or a minimum, initialise it to the first element — never to zero, because if every value is negative then zero is not one of them and cannot be the answer. Most array problems need exactly one pass, and noticing that is the difference between a fast solution and a slow one.',
      syntax: {
        python: 'd = input().split()\na = [int(x) for x in d]\n\nbest = a[0]              # not 0!\nfor v in a[1:]:\n    if v > best:\n        best = v',
        java: 'int[] a = new int[n];\nfor (int i = 0; i < n; i++) a[i] = sc.nextInt();\n\nint best = a[0];\nfor (int v : a) if (v > best) best = v;',
        javascript: 'const a = lines[1].trim().split(/\\s+/).map(Number);\n\nlet best = a[0];\nfor (const v of a) if (v > best) best = v;',
      },
      mistakes: [
        'Initialising a maximum to 0, which breaks on all-negative input.',
        'Reading n values but looping to a hard-coded size, or looping to n when only n-1 were read.',
        'Two nested loops over the whole array when one pass would do — correct, but it times out once the input gets large.',
      ],
    },
    problems: [
      'Sum of Array Elements',
      'Largest Element in an Array',
      'Count Even and Odd',
      'Maximum Subarray Sum',
    ],
  },

  {
    id: 'search-sort',
    title: 'Searching and Sorting',
    goal: 'Find things, order things, and see why halving beats scanning.',
    concept: {
      idea:
        'Linear search checks every element and costs O(n). Binary search repeatedly halves a sorted range and costs O(log n) — for a million elements that is twenty steps instead of a million, and it is the first time the difference between two correct algorithms becomes dramatic. Binary search only works on sorted data, which is half the reason sorting matters. Write a bubble sort once to understand what sorting is, then use your language\'s built-in sort forever after.',
      syntax: {
        python: 'a.sort()                  # in place\nb = sorted(a)             # new list\n\nlo, hi = 0, len(a) - 1\nwhile lo <= hi:\n    mid = (lo + hi) // 2\n    if a[mid] == x: break\n    if a[mid] < x: lo = mid + 1\n    else: hi = mid - 1',
        java: 'Arrays.sort(a);\nint i = Arrays.binarySearch(a, x);',
        javascript: 'a.sort((x, y) => x - y);   // without the comparator it sorts as TEXT,\n                           // which puts 10 before 9',
      },
      mistakes: [
        'JavaScript: calling a.sort() with no comparator sorts numbers as strings.',
        'Binary search on data that is not sorted — it returns nonsense, not an error.',
        'Computing mid as (lo + hi) / 2 without integer division, or writing a loop whose bounds never shrink, which hangs.',
      ],
    },
    problems: ['Linear Search', 'Sort the Array', 'First Occurrence In Sorted Array', 'Kth Smallest Element'],
  },

  {
    id: 'recursion-dp',
    title: 'Recursion and Dynamic Programming',
    goal: 'Let a function call itself, then learn to stop it repeating work.',
    concept: {
      idea:
        'A recursive function solves a big case by calling itself on smaller ones, and needs a base case that stops the descent. The catch is repetition: the naive recursive Fibonacci recomputes the same values an exponential number of times, and for n = 40 it crawls. Dynamic programming is the fix and it is not complicated — either remember answers you have already computed, or build them up from the bottom in a loop. That is the entire idea.',
      syntax: {
        python: '# naive: exponential, recomputes everything\ndef fib(n):\n    if n < 2: return n           # base case\n    return fib(n-1) + fib(n-2)\n\n# bottom-up: linear\na, b = 0, 1\nfor _ in range(n):\n    a, b = b, a + b',
        java: 'static int fib(int n) {\n    if (n < 2) return n;\n    return fib(n - 1) + fib(n - 2);\n}\n\nint[] dp = new int[n + 1];\ndp[1] = 1;\nfor (int i = 2; i <= n; i++) dp[i] = dp[i-1] + dp[i-2];',
        javascript: 'function fib(n) {\n  if (n < 2) return n;\n  return fib(n - 1) + fib(n - 2);\n}\n\nlet [a, b] = [0, 1];\nfor (let i = 0; i < n; i++) [a, b] = [b, a + b];',
      },
      mistakes: [
        'No base case, or a base case the recursion can skip past — the result is a stack overflow, reported as a runtime error.',
        'Recursing on a value that does not actually get smaller, which never terminates.',
        'Using naive recursion where the limits demand memoisation: the answer is right and the submission still times out.',
      ],
    },
    problems: ['Fibonacci Series', 'Binary Strings Without Adjacent Ones', 'Longest Increasing Subsequence'],
  },

  {
    id: 'beyond',
    title: 'Beyond the Basics',
    goal: 'Hash maps, stacks, greedy choices and graphs — the second-year toolkit.',
    concept: {
      idea:
        'Once one pass over an array is comfortable, the next step is choosing the right container. A hash map turns "have I seen this before?" from a scan into a single step, and that one substitution is what collapses a nested loop into a single pass. A stack solves anything with nesting, such as matching brackets. A graph traversal visits everything reachable from a starting point. These are the tools the remaining problems are about, and each one is worth learning as a pattern rather than as a trick.',
      syntax: {
        python: 'seen = {}                 # hash map\nif x in seen: ...\nseen[x] = i\n\nstack = []\nstack.append(ch)\ntop = stack.pop()',
        java: 'Map<Integer,Integer> seen = new HashMap<>();\nif (seen.containsKey(x)) { ... }\nseen.put(x, i);\n\nDeque<Character> stack = new ArrayDeque<>();',
        javascript: 'const seen = new Map();\nif (seen.has(x)) { ... }\nseen.set(x, i);\n\nconst stack = [];\nstack.push(ch); stack.pop();',
      },
      mistakes: [
        'Scanning an array to check membership when a hash map would answer in one step.',
        'Popping from an empty stack — check it is non-empty first.',
        'Revisiting already-visited nodes in a graph traversal, which loops forever.',
      ],
    },
    problems: [
      'Balanced Brackets',
      'Longest Substring Without Repeating Characters',
      'The Element That Appears Once',
      'Count Primes',
      'Activity Selection',
      'Connected Components',
      'Trapping Rain Water',
      'Edit Distance',
    ],
  },
];

/** Total problems referenced by the path, for progress denominators. */
export const curriculumProblemTitles = () => MODULES.flatMap((m) => m.problems);
