/**
 * Beginner problem bank — first- and second-year fundamentals.
 *
 * The original bank starts at roughly interview-easy (binary search, Kadane's
 * algorithm, palindromes over 200k characters). That is the wrong first rung
 * for a first-year student who has just met loops, so this file adds the rung
 * below it: reading input, arithmetic, a single loop, one array, one string.
 *
 * These go through the identical validator as every other problem — the
 * reference solution is executed against every generated test to derive the
 * expected output, and the worked examples must match what it prints.
 *
 * Two deliberate constraints run through the whole file:
 *
 *   - Value bounds are chosen so a 32-bit `int` is enough in Java wherever
 *     that is possible, because silent integer overflow is a miserable first
 *     debugging experience. Where the answer genuinely needs a 64-bit type
 *     (Factorial), the Output Format says so explicitly.
 *   - Input sizes stay small enough that the obvious O(n^2) beginner solution
 *     still passes. Efficiency is taught by the later problems, not by
 *     failing someone's first bubble sort.
 */

const P = (o) => ({ ...o, tier: 'beginner' });

export const BEGINNER_BANK = [
  /* ================= Input, output and arithmetic ================= */

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Add Two Numbers',
    statement:
      'This problem is about reading input and printing a result, which every later problem depends on. You are given two integers on a single line, separated by a space. Read them, add them together, and print the total. Nothing else should be printed — no prompts, no labels, no extra text.',
    inputFormat: 'A single line containing two integers a and b, separated by one space.',
    outputFormat: 'Print a single integer: the value of a + b.',
    constraints: ['-100000000 <= a <= 100000000', '-100000000 <= b <= 100000000'],
    examples: [
      { input: '3 4\n', output: '7', explanation: '3 + 4 is 7.' },
      { input: '-10 4\n', output: '-6', explanation: 'Adding a negative number moves the total down.' },
    ],
    timeComplexity: 'O(1)',
    spaceComplexity: 'O(1)',
    hints: [
      'Read the whole line first, then split it into two pieces. In Python that is a, b = map(int, input().split()).',
      'Both values arrive as text. Convert each to an integer before adding, or you will join the two strings instead of summing them.',
      'The whole solution is three steps: read the line, split and convert, print a + b. Print only the number.',
    ],
    referenceSolutionPython: `import sys
a, b = map(int, sys.stdin.read().split()[:2])
print(a + b)
`,
    visibleTests: [
      { input: '3 4\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '-10 4\n', category: 'basic', explanation: 'A negative operand.' },
      { input: '0 0\n', category: 'normal', explanation: 'Both zero.' },
    ],
    testGeneratorPython: `import random
random.seed(101)
def emit(c, a, b):
    print("###CASE " + c); print(str(a) + " " + str(b))
emit("basic", 3, 4)
emit("basic", -10, 4)
emit("basic", 0, 0)
emit("boundary", 100000000, 100000000)
emit("boundary", -100000000, -100000000)
emit("boundary", 100000000, -100000000)
emit("edge", 0, -1)
emit("edge", 1, -1)
for _ in range(6):
    emit("random", random.randint(-100000000, 100000000), random.randint(-100000000, 100000000))
for _ in range(2):
    emit("normal", random.randint(-1000, 1000), random.randint(-1000, 1000))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Even or Odd',
    statement:
      'An integer is even when it is exactly divisible by two, and odd otherwise. Given an integer n, decide which it is. This problem introduces the remainder operator and printing one of two fixed words, so pay close attention to the exact spelling the output format asks for.',
    inputFormat: 'A single line containing the integer n.',
    outputFormat: 'Print EVEN if n is even, or ODD if n is odd. Use exactly those uppercase spellings.',
    constraints: ['-1000000000 <= n <= 1000000000', 'n may be negative or zero'],
    examples: [
      { input: '4\n', output: 'EVEN', explanation: '4 divided by 2 leaves no remainder.' },
      { input: '7\n', output: 'ODD', explanation: '7 divided by 2 leaves a remainder of 1.' },
    ],
    timeComplexity: 'O(1)',
    spaceComplexity: 'O(1)',
    hints: [
      'The remainder operator (% in Python, Java and JavaScript) gives what is left over after a division. n % 2 is 0 for even numbers.',
      'Careful with negative numbers: in some languages -7 % 2 is -1 rather than 1. Comparing n % 2 == 0 is safe; comparing n % 2 == 1 is not.',
      'Structure: read n, test whether n % 2 == 0, and print EVEN or ODD accordingly. The words are uppercase with no full stop.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
print("EVEN" if n % 2 == 0 else "ODD")
`,
    visibleTests: [
      { input: '4\n', category: 'basic', explanation: 'An even number.' },
      { input: '7\n', category: 'basic', explanation: 'An odd number.' },
      { input: '0\n', category: 'normal', explanation: 'Zero is even.' },
    ],
    testGeneratorPython: `import random
random.seed(102)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 4)
emit("basic", 7)
emit("basic", 0)
emit("boundary", 1000000000)
emit("boundary", -1000000000)
emit("edge", -7)
emit("edge", -8)
emit("edge", 1)
emit("edge", -1)
for _ in range(6):
    emit("random", random.randint(-1000000000, 1000000000))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Largest of Three Numbers',
    statement:
      'Given three integers, print the largest of them. Two or even all three of the values may be equal, in which case that value is the largest. This problem is about comparing values and about being careful that your conditions cover every case rather than only the ones you happened to think of first.',
    inputFormat: 'A single line containing three integers a, b and c, separated by single spaces.',
    outputFormat: 'Print a single integer: the largest of the three values.',
    constraints: ['-1000000000 <= a <= 1000000000', '-1000000000 <= b <= 1000000000', '-1000000000 <= c <= 1000000000'],
    examples: [
      { input: '3 9 4\n', output: '9', explanation: '9 is greater than both 3 and 4.' },
      { input: '5 5 2\n', output: '5', explanation: 'The two largest values are equal, so that value is the answer.' },
    ],
    timeComplexity: 'O(1)',
    spaceComplexity: 'O(1)',
    hints: [
      'Start by assuming the first value is the largest, then compare it against the other two and update your answer when you find something bigger.',
      'Using >= instead of > changes nothing here, because equal values give the same answer either way. Test with all three equal to be sure.',
      'Most languages have a built-in maximum function you can nest: max(a, max(b, c)). Writing it out with if statements first is worth doing once.',
    ],
    referenceSolutionPython: `import sys
a, b, c = map(int, sys.stdin.read().split()[:3])
print(max(a, b, c))
`,
    visibleTests: [
      { input: '3 9 4\n', category: 'basic', explanation: 'The middle value is largest.' },
      { input: '5 5 2\n', category: 'basic', explanation: 'A tie for the largest.' },
      { input: '-3 -9 -4\n', category: 'normal', explanation: 'All negative.' },
    ],
    testGeneratorPython: `import random
random.seed(103)
def emit(c, t):
    print("###CASE " + c); print(" ".join(map(str, t)))
emit("basic", (3, 9, 4))
emit("basic", (5, 5, 2))
emit("basic", (-3, -9, -4))
emit("boundary", (1000000000, 1000000000, 1000000000))
emit("boundary", (-1000000000, -1000000000, -1000000000))
emit("edge", (7, 7, 7))
emit("edge", (1, 2, 2))
emit("edge", (0, -1, 1))
for _ in range(6):
    emit("random", tuple(random.randint(-1000000000, 1000000000) for _ in range(3)))
for _ in range(2):
    emit("normal", tuple(random.randint(-50, 50) for _ in range(3)))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Count the Digits',
    statement:
      'Given a non-negative integer n, print how many digits it has when written in the usual decimal notation without leading zeros. The number zero is written as a single digit, so its answer is one. This is a first exercise in repeated division: each division by ten removes one digit from the end of a number.',
    inputFormat: 'A single line containing the non-negative integer n.',
    outputFormat: 'Print a single integer: the number of decimal digits in n.',
    constraints: ['0 <= n <= 1000000000', 'n is written without leading zeros'],
    examples: [
      { input: '12345\n', output: '5', explanation: '12345 is written with five digits.' },
      { input: '0\n', output: '1', explanation: 'Zero is written as the single digit 0.' },
    ],
    timeComplexity: 'O(log n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Dividing an integer by 10 and discarding the remainder removes its last digit. Keep doing that in a loop and count how many times you can.',
      'Zero is the case that breaks the obvious loop: if you write "while n > 0" and start with n = 0, the loop body never runs and you print 0 instead of 1. Handle it before the loop.',
      'An alternative is to read the number as text and print its length — but only because the input has no leading zeros or sign. The division loop is the technique worth learning.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
if n == 0:
    print(1)
else:
    count = 0
    while n > 0:
        n //= 10
        count += 1
    print(count)
`,
    visibleTests: [
      { input: '12345\n', category: 'basic', explanation: 'A five-digit number.' },
      { input: '0\n', category: 'basic', explanation: 'Zero has one digit.' },
      { input: '7\n', category: 'normal', explanation: 'A single-digit number.' },
    ],
    testGeneratorPython: `import random
random.seed(104)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 12345)
emit("basic", 0)
emit("basic", 7)
emit("boundary", 1000000000)
emit("boundary", 999999999)
emit("edge", 9)
emit("edge", 10)
emit("edge", 100)
for p in range(1, 10):
    emit("normal", 10 ** p - 1)
for _ in range(4):
    emit("random", random.randint(0, 1000000000))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Sum of the First N Natural Numbers',
    statement:
      'Given a positive integer n, compute the sum of every whole number from one up to and including n. Writing this with a loop is the point of the exercise, and comparing your loop against the closed-form formula afterwards is a good way to see why both matter: one is obvious, the other is instant.',
    inputFormat: 'A single line containing the positive integer n.',
    outputFormat: 'Print a single integer: the sum 1 + 2 + ... + n.',
    constraints: ['1 <= n <= 30000', 'the answer always fits in a 32-bit signed integer'],
    examples: [
      { input: '5\n', output: '15', explanation: '1 + 2 + 3 + 4 + 5 is 15.' },
      { input: '1\n', output: '1', explanation: 'The sum of just the number one.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Keep a running total that starts at 0, then loop a variable i from 1 to n inclusive and add i to the total each time.',
      'Watch the loop bounds. In Python, range(1, n) stops at n - 1 — you need range(1, n + 1) to include n itself.',
      'There is also a formula: n * (n + 1) / 2. Use integer division so the result prints without a decimal point.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
print(n * (n + 1) // 2)
`,
    visibleTests: [
      { input: '5\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1\n', category: 'basic', explanation: 'The smallest allowed input.' },
      { input: '100\n', category: 'normal', explanation: 'A round mid-sized value.' },
    ],
    testGeneratorPython: `import random
random.seed(105)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 5)
emit("basic", 1)
emit("basic", 100)
emit("boundary", 30000)
emit("boundary", 2)
emit("edge", 3)
emit("edge", 10)
for _ in range(6):
    emit("random", random.randint(1, 30000))
emit("large", 29999)
emit("normal", 1000)
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Multiplication Table',
    statement:
      'Given an integer n, print its multiplication table from one to ten. Each line shows the multiplication being performed and its result, in the exact layout described below. This problem is about producing multi-line output and about matching a required format character for character, which is a skill every later problem needs.',
    inputFormat: 'A single line containing the integer n.',
    outputFormat:
      'Print exactly ten lines. The i-th line must read "n x i = p", where p is n multiplied by i, with single spaces around the x and the equals sign.',
    constraints: ['1 <= n <= 1000', 'exactly ten lines must be printed'],
    examples: [
      {
        input: '3\n',
        output: '3 x 1 = 3\n3 x 2 = 6\n3 x 3 = 9\n3 x 4 = 12\n3 x 5 = 15\n3 x 6 = 18\n3 x 7 = 21\n3 x 8 = 24\n3 x 9 = 27\n3 x 10 = 30',
        explanation: 'Ten lines, one for each multiplier from 1 to 10.',
      },
      {
        input: '1\n',
        output: '1 x 1 = 1\n1 x 2 = 2\n1 x 3 = 3\n1 x 4 = 4\n1 x 5 = 5\n1 x 6 = 6\n1 x 7 = 7\n1 x 8 = 8\n1 x 9 = 9\n1 x 10 = 10',
        explanation: 'The table of one.',
      },
    ],
    timeComplexity: 'O(1)',
    spaceComplexity: 'O(1)',
    hints: [
      'Loop i from 1 to 10 and print one line each time round the loop.',
      'Build the line by joining the pieces: the value of n, the literal text " x ", the value of i, the literal text " = ", and the product. A formatted string makes this easier to read.',
      'The separators are single spaces and the multiplication sign is a lowercase letter x, not the multiplication symbol. Copy the spacing from the example exactly.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
for i in range(1, 11):
    print(str(n) + " x " + str(i) + " = " + str(n * i))
`,
    visibleTests: [
      { input: '3\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1\n', category: 'basic', explanation: 'The table of one.' },
      { input: '12\n', category: 'normal', explanation: 'A two-digit multiplier.' },
    ],
    testGeneratorPython: `import random
random.seed(106)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 3)
emit("basic", 1)
emit("basic", 12)
emit("boundary", 1000)
emit("boundary", 2)
emit("edge", 10)
emit("edge", 100)
emit("edge", 999)
for _ in range(6):
    emit("random", random.randint(1, 1000))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Factorial',
    statement:
      'The factorial of a non-negative integer n, written n!, is the product of every whole number from one to n. By definition the factorial of zero is one. Given n, print n!. Note that factorials grow extremely quickly, so the answer can be far larger than the largest value a 32-bit integer can hold.',
    inputFormat: 'A single line containing the non-negative integer n.',
    outputFormat:
      'Print a single integer: the value of n!. The answer can exceed 2147483647, so in Java or C use a 64-bit type such as long.',
    constraints: ['0 <= n <= 15', 'the answer can exceed 2147483647, so a 64-bit integer type is required'],
    examples: [
      { input: '5\n', output: '120', explanation: '1 x 2 x 3 x 4 x 5 is 120.' },
      { input: '0\n', output: '1', explanation: 'The factorial of zero is defined as one.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Start a running product at 1, not at 0 — anything multiplied by zero stays zero. Then multiply it by each i from 1 to n.',
      'Because the product starts at 1, the case n = 0 works without any special handling: the loop simply never runs and 1 is printed.',
      'In Java, declare the product as long rather than int. 13! already exceeds the range of a 32-bit int, and the overflow is silent — you get a wrong answer with no error.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
result = 1
for i in range(2, n + 1):
    result *= i
print(result)
`,
    visibleTests: [
      { input: '5\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '0\n', category: 'basic', explanation: 'The factorial of zero.' },
      { input: '10\n', category: 'normal', explanation: 'A mid-sized factorial.' },
    ],
    testGeneratorPython: `import random
random.seed(107)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 5)
emit("basic", 0)
emit("basic", 10)
emit("boundary", 15)
emit("boundary", 1)
emit("edge", 2)
emit("edge", 12)
emit("edge", 13)
for n in range(3, 12):
    emit("normal", n)
for _ in range(3):
    emit("random", random.randint(0, 15))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Reverse the Digits',
    statement:
      'Given a non-negative integer n, print the number formed by writing its digits in the opposite order. Any zeros that end up at the front simply disappear, because a number is never written with leading zeros — reversing 1200 gives 21, not 0021. This combines the remainder and division tricks into one loop.',
    inputFormat: 'A single line containing the non-negative integer n.',
    outputFormat: 'Print a single integer: n with its digits reversed, written without leading zeros.',
    constraints: ['0 <= n <= 1000000000', 'the reversed value is printed without leading zeros'],
    examples: [
      { input: '12345\n', output: '54321', explanation: 'The digits are written back to front.' },
      { input: '1200\n', output: '21', explanation: 'Reversing gives 0021, which as a number is 21.' },
    ],
    timeComplexity: 'O(log n)',
    spaceComplexity: 'O(1)',
    hints: [
      'n % 10 gives the last digit of n, and n // 10 removes it. A loop that repeats those two steps walks the digits from right to left.',
      'Build the answer as a number rather than as text: each time round the loop, set result = result * 10 + digit. Multiplying by ten shifts what you have already collected one place left.',
      'The leading-zero rule needs no special code — building the result arithmetically drops them automatically, since 0 * 10 + 2 is just 2.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
result = 0
while n > 0:
    result = result * 10 + n % 10
    n //= 10
print(result)
`,
    visibleTests: [
      { input: '12345\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1200\n', category: 'basic', explanation: 'Trailing zeros vanish.' },
      { input: '7\n', category: 'normal', explanation: 'A single digit reverses to itself.' },
    ],
    testGeneratorPython: `import random
random.seed(108)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 12345)
emit("basic", 1200)
emit("basic", 7)
emit("boundary", 0)
emit("boundary", 1000000000)
emit("edge", 10)
emit("edge", 1000)
emit("edge", 1001)
emit("edge", 999999999)
for _ in range(6):
    emit("random", random.randint(0, 1000000000))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Prime or Not',
    statement:
      'A prime number is a whole number greater than one whose only positive divisors are one and itself. Given an integer n, decide whether it is prime. The numbers zero and one are not prime. Testing divisors only up to the square root of n is the key idea here, and it is worth understanding why that is enough.',
    inputFormat: 'A single line containing the integer n.',
    outputFormat: 'Print PRIME if n is a prime number, otherwise print NOT PRIME. Use exactly those uppercase spellings.',
    constraints: ['0 <= n <= 1000000', '0 and 1 are not prime numbers'],
    examples: [
      { input: '7\n', output: 'PRIME', explanation: 'Nothing between 2 and 6 divides 7.' },
      { input: '9\n', output: 'NOT PRIME', explanation: '9 is divisible by 3.' },
    ],
    timeComplexity: 'O(sqrt n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Deal with the small cases first: anything less than 2 is not prime. Then look for a divisor.',
      'You only need to test divisors i while i * i <= n. If n had a divisor larger than its square root, the matching co-divisor would be smaller than the square root and you would have found it already.',
      'As soon as you find one divisor you can stop and answer NOT PRIME. Only after the loop finishes without finding anything is the answer PRIME.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
if n < 2:
    print("NOT PRIME")
else:
    i = 2
    prime = True
    while i * i <= n:
        if n % i == 0:
            prime = False
            break
        i += 1
    print("PRIME" if prime else "NOT PRIME")
`,
    visibleTests: [
      { input: '7\n', category: 'basic', explanation: 'A prime.' },
      { input: '9\n', category: 'basic', explanation: 'A composite number.' },
      { input: '2\n', category: 'normal', explanation: 'The smallest prime.' },
    ],
    testGeneratorPython: `import random
random.seed(109)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 7)
emit("basic", 9)
emit("basic", 2)
emit("boundary", 0)
emit("boundary", 1)
emit("boundary", 1000000)
emit("edge", 4)
emit("edge", 25)
emit("edge", 999983)
emit("edge", 999979)
for _ in range(6):
    emit("random", random.randint(0, 1000000))
emit("large", 999999)
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Greatest Common Divisor',
    statement:
      'The greatest common divisor of two positive integers is the largest number that divides both of them exactly. Given two positive integers a and b, print their greatest common divisor. Euclid\'s algorithm solves this in a handful of steps by repeatedly replacing the larger number with the remainder of dividing it by the smaller one.',
    inputFormat: 'A single line containing two positive integers a and b, separated by one space.',
    outputFormat: 'Print a single integer: the greatest common divisor of a and b.',
    constraints: ['1 <= a <= 1000000000', '1 <= b <= 1000000000'],
    examples: [
      { input: '12 18\n', output: '6', explanation: '6 divides both 12 and 18, and nothing larger does.' },
      { input: '7 13\n', output: '1', explanation: 'The two numbers share no factor other than one.' },
    ],
    timeComplexity: 'O(log n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Euclid\'s algorithm: while b is not zero, replace the pair (a, b) with (b, a % b). When b reaches zero, a holds the answer.',
      'You do not need to work out which of the two is larger first — one round of the loop swaps them for you automatically.',
      'Testing every number from 1 up to the smaller value also works and is a fine first attempt, but with values up to a billion it is far too slow. Euclid finishes in about 30 steps.',
    ],
    referenceSolutionPython: `import sys
a, b = map(int, sys.stdin.read().split()[:2])
while b:
    a, b = b, a % b
print(a)
`,
    visibleTests: [
      { input: '12 18\n', category: 'basic', explanation: 'A shared factor of 6.' },
      { input: '7 13\n', category: 'basic', explanation: 'Coprime values.' },
      { input: '100 100\n', category: 'normal', explanation: 'Equal values.' },
    ],
    testGeneratorPython: `import random
random.seed(110)
def emit(c, a, b):
    print("###CASE " + c); print(str(a) + " " + str(b))
emit("basic", 12, 18)
emit("basic", 7, 13)
emit("basic", 100, 100)
emit("boundary", 1, 1)
emit("boundary", 1000000000, 1000000000)
emit("boundary", 1, 1000000000)
emit("edge", 1000000000, 999999999)
emit("edge", 36, 6)
emit("edge", 6, 36)
for _ in range(6):
    emit("random", random.randint(1, 1000000000), random.randint(1, 1000000000))
for _ in range(2):
    k = random.randint(2, 1000)
    emit("normal", k * random.randint(1, 1000), k * random.randint(1, 1000))
`,
  }),

  /* ================= Strings ================= */

  P({
    topic: 'strings',
    difficulty: 'easy',
    title: 'Right Triangle of Stars',
    statement:
      'Given a positive integer n, print a right-angled triangle made of asterisks. The first line has one asterisk, the second has two, and so on down to the n-th line which has n of them. There are no spaces anywhere in the output. Nested loops are the usual way to draw any pattern like this.',
    inputFormat: 'A single line containing the positive integer n.',
    outputFormat: 'Print n lines. The i-th line must contain exactly i asterisk characters and nothing else.',
    constraints: ['1 <= n <= 50', 'exactly n lines must be printed, with no spaces'],
    examples: [
      { input: '4\n', output: '*\n**\n***\n****', explanation: 'Four lines, growing by one asterisk each time.' },
      { input: '1\n', output: '*', explanation: 'A single line with one asterisk.' },
    ],
    timeComplexity: 'O(n^2)',
    spaceComplexity: 'O(1)',
    hints: [
      'Use an outer loop for the lines, running i from 1 to n, and print one line per pass.',
      'Inside that loop you need i asterisks. Either use an inner loop that runs i times printing one character without a newline, or build the string directly — in Python, "*" * i.',
      'The most common mistake is a stray space between the asterisks, or a newline after every character instead of after every line. Compare your output against the example exactly.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
for i in range(1, n + 1):
    print("*" * i)
`,
    visibleTests: [
      { input: '4\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1\n', category: 'basic', explanation: 'The smallest triangle.' },
      { input: '7\n', category: 'normal', explanation: 'A taller triangle.' },
    ],
    testGeneratorPython: `import random
random.seed(111)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 4)
emit("basic", 1)
emit("basic", 7)
emit("boundary", 50)
emit("boundary", 2)
emit("edge", 3)
emit("edge", 49)
for _ in range(6):
    emit("random", random.randint(1, 50))
for n in (10, 20, 30):
    emit("normal", n)
`,
  }),

  P({
    topic: 'strings',
    difficulty: 'easy',
    title: 'Count the Vowels',
    statement:
      'Given a line of lowercase English letters, count how many of them are vowels. The vowels are a, e, i, o and u; every other letter is a consonant. This is a first exercise in walking through a string one character at a time and testing each character against a set of possibilities.',
    inputFormat: 'A single line containing the string s, made only of lowercase English letters.',
    outputFormat: 'Print a single integer: the number of vowels in s.',
    constraints: ['1 <= length of s <= 1000', 's contains only lowercase English letters'],
    examples: [
      { input: 'programming\n', output: '3', explanation: 'The vowels are o, a and i.' },
      { input: 'xyz\n', output: '0', explanation: 'There are no vowels in this string.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Keep a counter at 0 and loop over the characters of the string one at a time, adding 1 to the counter whenever the character is a vowel.',
      'Rather than writing five separate comparisons joined by or, test membership in a collection of the five vowels — in Python, if ch in "aeiou".',
      'Remember to strip the newline from the end of the line you read, or you may count characters that are not part of the string.',
    ],
    referenceSolutionPython: `import sys
s = sys.stdin.readline().strip()
print(sum(1 for ch in s if ch in "aeiou"))
`,
    visibleTests: [
      { input: 'programming\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: 'xyz\n', category: 'basic', explanation: 'No vowels at all.' },
      { input: 'aeiou\n', category: 'normal', explanation: 'Every character is a vowel.' },
    ],
    testGeneratorPython: `import random, string
random.seed(112)
def emit(c, s):
    print("###CASE " + c); print(s)
emit("basic", "programming")
emit("basic", "xyz")
emit("basic", "aeiou")
emit("boundary", "a")
emit("boundary", "z")
emit("boundary", "a" * 1000)
emit("edge", "bcdfg")
emit("edge", "aaaaa")
for _ in range(6):
    n = random.randint(1, 200)
    emit("random", "".join(random.choice(string.ascii_lowercase) for _ in range(n)))
emit("large", "".join(random.choice(string.ascii_lowercase) for _ in range(1000)))
`,
  }),

  P({
    topic: 'strings',
    difficulty: 'easy',
    title: 'Reverse the String',
    statement:
      'Given a line of lowercase English letters, print the same characters in the opposite order. Doing this by hand with a loop that walks the string from the last character back to the first is worth doing once, even in a language that offers a one-line way to reverse a string.',
    inputFormat: 'A single line containing the string s, made only of lowercase English letters.',
    outputFormat: 'Print the characters of s in reverse order, on a single line.',
    constraints: ['1 <= length of s <= 1000', 's contains only lowercase English letters'],
    examples: [
      { input: 'hello\n', output: 'olleh', explanation: 'The characters are printed from last to first.' },
      { input: 'a\n', output: 'a', explanation: 'A single character reversed is itself.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(n)',
    hints: [
      'Index the string from the end: the last character is at position length - 1, and the first is at position 0. Loop downwards between those two.',
      'Build the answer into a new string as you go, then print it once at the end. Printing each character separately also works, as long as you do not add newlines between them.',
      'Python has a slice that does this in one step: s[::-1]. Java has new StringBuilder(s).reverse().toString(). Write the loop first, then compare.',
    ],
    referenceSolutionPython: `import sys
s = sys.stdin.readline().strip()
print(s[::-1])
`,
    visibleTests: [
      { input: 'hello\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: 'a\n', category: 'basic', explanation: 'A single character.' },
      { input: 'abcdef\n', category: 'normal', explanation: 'An even-length string.' },
    ],
    testGeneratorPython: `import random, string
random.seed(113)
def emit(c, s):
    print("###CASE " + c); print(s)
emit("basic", "hello")
emit("basic", "a")
emit("basic", "abcdef")
emit("boundary", "z" * 1000)
emit("boundary", "ab")
emit("edge", "aaaa")
emit("edge", "racecar")
for _ in range(6):
    n = random.randint(1, 200)
    emit("random", "".join(random.choice(string.ascii_lowercase) for _ in range(n)))
emit("large", "".join(random.choice(string.ascii_lowercase) for _ in range(1000)))
`,
  }),

  /* ================= Arrays ================= */

  P({
    topic: 'arrays',
    difficulty: 'easy',
    title: 'Sum of Array Elements',
    statement:
      'You are given a list of n integers. Add them all together and print the total. This is the standard shape of almost every array problem you will meet: read a count, read that many values, then walk through them once while keeping a running result.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat: 'Print a single integer: the sum of all n values.',
    constraints: ['1 <= n <= 1000', '-1000000 <= a[i] <= 1000000'],
    examples: [
      { input: '5\n1 2 3 4 5\n', output: '15', explanation: 'The five values add up to 15.' },
      { input: '3\n-1 5 -4\n', output: '0', explanation: 'The negatives cancel the positives exactly.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Read n from the first line, then read the second line and split it into n separate numbers.',
      'Start a total at 0 and add each value to it as you loop through the list. You do not actually need to store the array at all for this problem.',
      'A frequent mistake is reading only the first number of the second line. Make sure you split that whole line, not just convert it once.',
    ],
    referenceSolutionPython: `import sys
d = sys.stdin.read().split()
n = int(d[0])
print(sum(int(x) for x in d[1:1 + n]))
`,
    visibleTests: [
      { input: '5\n1 2 3 4 5\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '3\n-1 5 -4\n', category: 'basic', explanation: 'Mixed signs summing to zero.' },
      { input: '1\n42\n', category: 'normal', explanation: 'A single element.' },
    ],
    testGeneratorPython: `import random
random.seed(114)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [1, 2, 3, 4, 5])
emit("basic", [-1, 5, -4])
emit("basic", [42])
emit("boundary", [1000000] * 1000)
emit("boundary", [-1000000] * 1000)
emit("boundary", [0])
emit("edge", [0, 0, 0, 0])
emit("edge", [-1000000, 1000000])
for _ in range(6):
    emit("random", [random.randint(-1000000, 1000000) for _ in range(random.randint(2, 300))])
emit("large", [random.randint(-1000, 1000) for _ in range(1000)])
`,
  }),

  P({
    topic: 'arrays',
    difficulty: 'easy',
    title: 'Largest Element in an Array',
    statement:
      'You are given a list of n integers. Print the largest value in the list. The values may be negative, which is what makes the obvious shortcut of starting your answer at zero wrong — a list of negative numbers has a negative maximum.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat: 'Print a single integer: the largest of the n values.',
    constraints: ['1 <= n <= 1000', '-1000000000 <= a[i] <= 1000000000'],
    examples: [
      { input: '5\n3 9 2 9 1\n', output: '9', explanation: 'The value 9 is the largest, and appearing twice changes nothing.' },
      { input: '3\n-5 -2 -9\n', output: '-2', explanation: 'All values are negative, so the largest is the one closest to zero.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Start your answer at the first element of the list, then compare every remaining element against it and keep the larger one.',
      'Do not start your answer at 0. If every value is negative, 0 is larger than all of them and you would print 0, which is not even in the list.',
      'One pass through the list is enough. Sorting the list and taking the last element also works but does more work than the problem needs.',
    ],
    referenceSolutionPython: `import sys
d = sys.stdin.read().split()
n = int(d[0])
a = [int(x) for x in d[1:1 + n]]
best = a[0]
for v in a[1:]:
    if v > best:
        best = v
print(best)
`,
    visibleTests: [
      { input: '5\n3 9 2 9 1\n', category: 'basic', explanation: 'A repeated maximum.' },
      { input: '3\n-5 -2 -9\n', category: 'basic', explanation: 'All negative values.' },
      { input: '1\n7\n', category: 'normal', explanation: 'A single element.' },
    ],
    testGeneratorPython: `import random
random.seed(115)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [3, 9, 2, 9, 1])
emit("basic", [-5, -2, -9])
emit("basic", [7])
emit("boundary", [1000000000])
emit("boundary", [-1000000000] * 1000)
emit("boundary", [-1000000000, 1000000000])
emit("edge", [5, 5, 5, 5])
emit("edge", [0, -1, -2])
for _ in range(6):
    emit("random", [random.randint(-1000000000, 1000000000) for _ in range(random.randint(2, 300))])
emit("large", [random.randint(-1000, 1000) for _ in range(1000)])
`,
  }),

  P({
    topic: 'arrays',
    difficulty: 'easy',
    title: 'Count Even and Odd',
    statement:
      'You are given a list of n integers. Count how many of them are even and how many are odd, and print both counts on one line separated by a space. Keeping two counters in a single pass is the pattern here, and it extends to any problem that needs several tallies at once.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat:
      'Print two integers separated by one space: first the count of even values, then the count of odd values.',
    constraints: ['1 <= n <= 1000', '-1000000000 <= a[i] <= 1000000000'],
    examples: [
      { input: '5\n1 2 3 4 5\n', output: '2 3', explanation: 'Two even values (2 and 4) and three odd ones.' },
      { input: '3\n-2 -4 -6\n', output: '3 0', explanation: 'Negative numbers are even or odd in the same way positive ones are.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Keep two counters, both starting at 0, and increase exactly one of them for each value in the list.',
      'Test evenness with value % 2 == 0. Avoid testing value % 2 == 1, because in several languages a negative odd number gives -1 rather than 1.',
      'The two counts must always add up to n. That is a quick way to check your own answer before submitting.',
    ],
    referenceSolutionPython: `import sys
d = sys.stdin.read().split()
n = int(d[0])
even = odd = 0
for x in d[1:1 + n]:
    if int(x) % 2 == 0:
        even += 1
    else:
        odd += 1
print(str(even) + " " + str(odd))
`,
    visibleTests: [
      { input: '5\n1 2 3 4 5\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '3\n-2 -4 -6\n', category: 'basic', explanation: 'Negative even values.' },
      { input: '1\n0\n', category: 'normal', explanation: 'Zero counts as even.' },
    ],
    testGeneratorPython: `import random
random.seed(116)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [1, 2, 3, 4, 5])
emit("basic", [-2, -4, -6])
emit("basic", [0])
emit("boundary", [1000000000] * 1000)
emit("boundary", [-999999999])
emit("edge", [-1, -3, -5])
emit("edge", [2, 2, 2, 2])
emit("edge", [0, 0, 1])
for _ in range(6):
    emit("random", [random.randint(-1000000000, 1000000000) for _ in range(random.randint(2, 300))])
emit("large", [random.randint(-1000, 1000) for _ in range(1000)])
`,
  }),

  /* ================= Searching and sorting ================= */

  P({
    topic: 'searching',
    difficulty: 'easy',
    title: 'Linear Search',
    statement:
      'You are given a list of n integers and a target value x. Find the position of the first occurrence of x in the list, counting positions from one. If x does not appear at all, print minus one. Searching a list from front to back until you find what you want is the simplest search there is, and every faster search is measured against it.',
    inputFormat:
      'The first line contains two integers n and x, separated by one space. The second line contains n integers separated by single spaces.',
    outputFormat:
      'Print a single integer: the one-based position of the first occurrence of x, or -1 if x is not in the list.',
    constraints: ['1 <= n <= 1000', '-1000000 <= x <= 1000000', '-1000000 <= a[i] <= 1000000'],
    examples: [
      { input: '5 3\n7 1 3 9 3\n', output: '3', explanation: 'The first 3 sits in the third position.' },
      { input: '4 8\n1 2 3 4\n', output: '-1', explanation: 'The value 8 never appears, so the answer is -1.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Walk through the list from the first element to the last, and stop the moment you find a value equal to x.',
      'Positions are counted from one, not from zero. If you loop with a zero-based index i, the answer to print is i + 1.',
      'Only print -1 after the whole loop has finished without a match. Printing it inside the loop reports failure on the very first mismatch.',
    ],
    referenceSolutionPython: `import sys
d = sys.stdin.read().split()
n = int(d[0]); x = int(d[1])
a = d[2:2 + n]
answer = -1
for i in range(n):
    if int(a[i]) == x:
        answer = i + 1
        break
print(answer)
`,
    visibleTests: [
      { input: '5 3\n7 1 3 9 3\n', category: 'basic', explanation: 'The first of two matches.' },
      { input: '4 8\n1 2 3 4\n', category: 'basic', explanation: 'No match at all.' },
      { input: '1 5\n5\n', category: 'normal', explanation: 'A single element that matches.' },
    ],
    testGeneratorPython: `import random
random.seed(117)
def emit(c, x, a):
    print("###CASE " + c); print(str(len(a)) + " " + str(x)); print(" ".join(map(str, a)))
emit("basic", 3, [7, 1, 3, 9, 3])
emit("basic", 8, [1, 2, 3, 4])
emit("basic", 5, [5])
emit("boundary", 1000000, [1000000] * 1000)
emit("boundary", -1000000, [-1000000])
emit("edge", 4, [4, 4, 4, 4])
emit("edge", 1, [2, 3, 4, 1])
emit("edge", 0, [1, 2, 3])
for _ in range(6):
    a = [random.randint(-50, 50) for _ in range(random.randint(2, 300))]
    emit("random", random.randint(-50, 50), a)
emit("large", 999, [random.randint(-1000, 1000) for _ in range(1000)])
`,
  }),

  P({
    topic: 'sorting',
    difficulty: 'easy',
    title: 'Sort the Array',
    statement:
      'You are given a list of n integers. Print the same values arranged from smallest to largest, separated by single spaces on one line. Values may repeat, and every copy must appear in the output. Writing a simple sort by hand once is valuable even though every language ships with a faster one built in.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat:
      'Print the n values in non-decreasing order on a single line, separated by single spaces.',
    constraints: ['1 <= n <= 1000', '-1000000 <= a[i] <= 1000000'],
    examples: [
      { input: '5\n5 2 9 1 5\n', output: '1 2 5 5 9', explanation: 'Both copies of 5 appear, next to each other.' },
      { input: '3\n-1 -5 0\n', output: '-5 -1 0', explanation: 'Negative values sort below zero.' },
    ],
    timeComplexity: 'O(n log n)',
    spaceComplexity: 'O(n)',
    hints: [
      'The simplest correct approach is a bubble sort: repeatedly walk the list and swap any neighbouring pair that is in the wrong order, until a full pass makes no swaps. With n up to 1000 this is fast enough here.',
      'When printing, join the values with single spaces. A trailing space at the end of the line is tolerated, but a missing space between two values is not.',
      'Your language\'s built-in sort is the right choice in real code: sorted(a) in Python, Arrays.sort(a) in Java, a.sort((x, y) => x - y) in JavaScript. Note that JavaScript sorts as text by default, which puts 10 before 9.',
    ],
    referenceSolutionPython: `import sys
d = sys.stdin.read().split()
n = int(d[0])
a = sorted(int(x) for x in d[1:1 + n])
print(" ".join(map(str, a)))
`,
    visibleTests: [
      { input: '5\n5 2 9 1 5\n', category: 'basic', explanation: 'Duplicate values.' },
      { input: '3\n-1 -5 0\n', category: 'basic', explanation: 'Negative values.' },
      { input: '1\n7\n', category: 'normal', explanation: 'A single element is already sorted.' },
    ],
    testGeneratorPython: `import random
random.seed(118)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [5, 2, 9, 1, 5])
emit("basic", [-1, -5, 0])
emit("basic", [7])
emit("boundary", [1000000, -1000000])
emit("boundary", [0] * 1000)
emit("edge", [3, 3, 3, 3])
emit("edge", list(range(1, 51)))
emit("edge", list(range(50, 0, -1)))
for _ in range(6):
    emit("random", [random.randint(-1000000, 1000000) for _ in range(random.randint(2, 300))])
emit("large", [random.randint(-1000, 1000) for _ in range(1000)])
`,
  }),

  /* ================= A first taste of dynamic programming ================= */

  P({
    topic: 'dynamic-programming',
    difficulty: 'easy',
    title: 'Fibonacci Series',
    statement:
      'The Fibonacci series starts with 0 and 1, and every later term is the sum of the two before it: 0, 1, 1, 2, 3, 5, 8 and so on. Given n, print the first n terms separated by single spaces. Building the series forwards while remembering only the last two values is the first and clearest example of why storing earlier results beats recomputing them.',
    inputFormat: 'A single line containing the positive integer n.',
    outputFormat: 'Print the first n Fibonacci terms on a single line, separated by single spaces, starting from 0.',
    constraints: ['1 <= n <= 45', 'the series begins 0, 1, so the first term is 0'],
    examples: [
      { input: '7\n', output: '0 1 1 2 3 5 8', explanation: 'Each term after the first two is the sum of its two predecessors.' },
      { input: '1\n', output: '0', explanation: 'The series starts at 0.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(n)',
    hints: [
      'Keep two variables for the previous two terms, starting at 0 and 1. Each step, print the first, then shift: the new pair is (second, first + second).',
      'The first two terms are special only in that they are given rather than computed. Handle n = 1 and n = 2 correctly — printing an extra term is the usual slip.',
      'Solving this by a recursive function that calls itself twice per term recomputes the same values enormously often. Try it for n = 40 and watch it crawl — that contrast is the whole lesson of dynamic programming.',
    ],
    referenceSolutionPython: `import sys
n = int(sys.stdin.read().split()[0])
out = []
a, b = 0, 1
for _ in range(n):
    out.append(str(a))
    a, b = b, a + b
print(" ".join(out))
`,
    visibleTests: [
      { input: '7\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1\n', category: 'basic', explanation: 'The shortest series.' },
      { input: '10\n', category: 'normal', explanation: 'Ten terms.' },
    ],
    testGeneratorPython: `import random
random.seed(119)
def emit(c, n):
    print("###CASE " + c); print(str(n))
emit("basic", 7)
emit("basic", 1)
emit("basic", 10)
emit("boundary", 45)
emit("boundary", 2)
emit("edge", 3)
emit("edge", 44)
for _ in range(6):
    emit("random", random.randint(1, 45))
for n in (20, 30, 40):
    emit("normal", n)
`,
  }),
];
