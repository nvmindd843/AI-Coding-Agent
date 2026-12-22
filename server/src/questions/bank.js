/**
 * Built-in problem bank.
 *
 * These are hand-authored problems that let the platform run with no Anthropic
 * API key. They are not a second "generator" — they are fixed content, and each
 * one is ingested through the exact same validator as an AI-generated question:
 * the reference solution is executed against every generated test to derive the
 * expected outputs, the worked examples must match what it prints, and a
 * determinism re-run must agree.
 *
 * Each entry supplies:
 *   referenceSolutionPython  — defines correctness
 *   testGeneratorPython      — prints hidden test INPUTS only, deterministically
 */

const P = (o) => o;

export const BANK = [
  P({
    topic: 'arrays',
    difficulty: 'easy',
    title: 'Maximum Subarray Sum',
    statement:
      'You are given an array of n integers. A subarray is any sequence of one or more consecutive elements. Find the largest possible sum of a subarray. The subarray may not be empty, so if every element is negative the answer is the largest single element.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat: 'Print a single integer: the largest sum obtainable from a non-empty subarray.',
    constraints: ['1 <= n <= 200000', '-1000000000 <= a[i] <= 1000000000'],
    examples: [
      { input: '5\n-2 1 -3 4 -1\n', output: '4', explanation: 'The best subarray is the single element 4.' },
      { input: '3\n-5 -2 -9\n', output: '-2', explanation: 'All elements are negative, so the largest single element wins.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Walk the array once. At each element ask a single question: is it better to extend the best subarray ending at the previous element, or to start a new one here?',
      'Do not initialise your best answer to 0. Every element may be negative, and then 0 is not the sum of any subarray at all. Start both your running total and your best answer at the first element.',
      'Keep two numbers: cur, the best sum ending at the current element, and best, the best seen anywhere. For each value v: cur = max(v, cur + v), then best = max(best, cur). One pass, no extra memory.',
    ],
    referenceSolutionPython: `import sys
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0]); a = [int(x) for x in d[1:1 + n]]
    best = cur = a[0]
    for v in a[1:]:
        cur = v if v > cur + v else cur + v
        if cur > best: best = cur
    print(best)
main()
`,
    visibleTests: [
      { input: '5\n-2 1 -3 4 -1\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '3\n-5 -2 -9\n', category: 'basic', explanation: 'Every element is negative.' },
      { input: '6\n1 2 3 4 5 6\n', category: 'normal', explanation: 'All positive, so the whole array is best.' },
    ],
    testGeneratorPython: `import random
random.seed(11)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [-2, 1, -3, 4, -1])
emit("basic", [-5, -2, -9])
emit("basic", [1, 2, 3, 4, 5, 6])
emit("boundary", [0])
emit("boundary", [-1000000000])
emit("boundary", [1000000000, 1000000000])
emit("edge", [0, 0, 0, 0])
emit("edge", [-1, -1, -1, -1, -1])
emit("edge", [5, -1000000000, 5])
for _ in range(4):
    emit("random", [random.randint(-100, 100) for _ in range(random.randint(5, 300))])
for _ in range(2):
    emit("normal", [random.randint(-10000, 10000) for _ in range(random.randint(2000, 4000))])
emit("large", [random.randint(-1000, 1000) for _ in range(60000)])
emit("stress", [random.randint(-1000000000, 1000000000) for _ in range(150000)])
`,
  }),

  P({
    topic: 'arrays',
    difficulty: 'hard',
    title: 'Trapping Rain Water',
    statement:
      'An elevation map is described by n non-negative integers, where the value at each position is the height of a bar of width one. After it rains, water collects in the dips between bars. Compute the total units of water that remain trapped.',
    inputFormat:
      'The first line contains the integer n. The second line contains n non-negative integers separated by single spaces, the heights of the bars from left to right.',
    outputFormat: 'Print a single integer: the total units of trapped water.',
    constraints: ['1 <= n <= 200000', '0 <= h[i] <= 100000'],
    examples: [
      { input: '12\n0 1 0 2 1 0 1 3 2 1 2 1\n', output: '6', explanation: 'Six units collect in the dips between the taller bars.' },
      { input: '6\n4 2 0 3 2 5\n', output: '9', explanation: 'The basin between the bars of height 4 and 5 holds nine units.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Water resting above one bar is limited by the tallest bar somewhere to its left and the tallest somewhere to its right - specifically by the smaller of those two, minus the bar\'s own height.',
      'Scanning left and right to find those two maxima for every position is O(n^2) and too slow at these limits. Either precompute both maximum arrays in advance, or move two pointers inward.',
      'Two pointers, one at each end, each remembering the tallest bar seen from its side. Always advance the side whose tallest is smaller: that side\'s water is fully determined, so add (its max - its height) and step inward.',
    ],
    referenceSolutionPython: `import sys
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0]); h = [int(x) for x in d[1:1 + n]]
    lo, hi = 0, n - 1
    lmax = rmax = 0
    total = 0
    while lo < hi:
        if h[lo] < h[hi]:
            if h[lo] > lmax: lmax = h[lo]
            else: total += lmax - h[lo]
            lo += 1
        else:
            if h[hi] > rmax: rmax = h[hi]
            else: total += rmax - h[hi]
            hi -= 1
    print(total)
main()
`,
    visibleTests: [
      { input: '12\n0 1 0 2 1 0 1 3 2 1 2 1\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '6\n4 2 0 3 2 5\n', category: 'basic', explanation: 'A single deep basin.' },
      { input: '4\n1 2 3 4\n', category: 'normal', explanation: 'Monotonically increasing, so nothing is trapped.' },
    ],
    testGeneratorPython: `import random
random.seed(12)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1])
emit("basic", [4, 2, 0, 3, 2, 5])
emit("basic", [1, 2, 3, 4])
emit("boundary", [0])
emit("boundary", [100000, 0, 100000])
emit("boundary", [0, 0])
emit("edge", [5, 5, 5, 5, 5])
emit("edge", [9, 8, 7, 6, 5])
emit("edge", [0, 100000, 0, 100000, 0])
for _ in range(4):
    emit("random", [random.randint(0, 50) for _ in range(random.randint(5, 300))])
for _ in range(2):
    emit("normal", [random.randint(0, 1000) for _ in range(random.randint(2000, 4000))])
emit("large", [random.randint(0, 100000) for _ in range(60000)])
emit("stress", [random.randint(0, 3) for _ in range(150000)])
`,
  }),

  P({
    topic: 'strings',
    difficulty: 'easy',
    title: 'Palindrome Check',
    statement:
      'A string is a palindrome when it reads the same forwards and backwards. Given a string made only of lowercase English letters, decide whether it is a palindrome.',
    inputFormat: 'A single line containing the string s.',
    outputFormat: 'Print YES if s is a palindrome, otherwise print NO. Use exactly those uppercase spellings.',
    constraints: ['1 <= length of s <= 200000', 's contains only lowercase English letters'],
    examples: [
      { input: 'racecar\n', output: 'YES', explanation: 'Reversing racecar gives racecar.' },
      { input: 'hello\n', output: 'NO', explanation: 'Reversing hello gives olleh, which differs.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Compare the first character with the last, the second with the second to last, and so on inwards. A single mismatch anywhere means it is not a palindrome.',
      'The output must be exactly YES or NO in capitals. Printing True, false or Yes is graded wrong even when the logic is perfect - this is the most common way to fail this problem.',
      'Two indices, one at 0 and one at length - 1, stepping toward each other while the characters match. Or compare the string against its reverse, which is s[::-1] in Python and one line in every language.',
    ],
    referenceSolutionPython: `import sys
def main():
    s = sys.stdin.readline().strip()
    print("YES" if s == s[::-1] else "NO")
main()
`,
    visibleTests: [
      { input: 'racecar\n', category: 'basic', explanation: 'An odd-length palindrome.' },
      { input: 'hello\n', category: 'basic', explanation: 'Not a palindrome.' },
      { input: 'abba\n', category: 'normal', explanation: 'An even-length palindrome.' },
    ],
    testGeneratorPython: `import random
random.seed(13)
def emit(c, s):
    print("###CASE " + c); print(s)
emit("basic", "racecar")
emit("basic", "hello")
emit("basic", "abba")
emit("boundary", "a")
emit("boundary", "ab")
emit("boundary", "aa")
emit("edge", "a" * 999 + "b" + "a" * 999)
emit("edge", "ab" * 500)
emit("edge", "z" * 4000)
for _ in range(4):
    n = random.randint(5, 200)
    emit("random", "".join(random.choice("abc") for _ in range(n)))
for _ in range(2):
    h = "".join(random.choice("abcde") for _ in range(1500))
    emit("normal", h + h[::-1])
emit("large", "".join(random.choice("ab") for _ in range(120000)))
emit("stress", "a" * 200000)
`,
  }),

  P({
    topic: 'strings',
    difficulty: 'medium',
    title: 'Longest Substring Without Repeating Characters',
    statement:
      'Given a string of lowercase English letters, find the length of the longest contiguous substring in which no character appears more than once.',
    inputFormat: 'A single line containing the string s.',
    outputFormat: 'Print a single integer: the length of the longest substring with all distinct characters.',
    constraints: ['1 <= length of s <= 200000', 's contains only lowercase English letters'],
    examples: [
      { input: 'abcabcbb\n', output: '3', explanation: 'The substring abc has length 3 and no repeats.' },
      { input: 'bbbbb\n', output: '1', explanation: 'Only a single b can be taken.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Keep a window over the string that never contains a repeated character. Extend it to the right one character at a time; when the new character is already inside the window, shrink it from the left until it is not.',
      'When you shrink, do not step the left edge forward one position at a time inside a nested loop - that makes it quadratic. Remember the last index of each character so you can jump the left edge straight past the earlier copy.',
      'Store the last seen index of each character in a map. For each right index, if that character was last seen at or after the left edge, set left = lastSeen + 1. The answer is the largest value of right - left + 1.',
    ],
    referenceSolutionPython: `import sys
def main():
    s = sys.stdin.readline().strip()
    last = {}
    best = 0
    start = 0
    for i, c in enumerate(s):
        p = last.get(c, -1)
        if p >= start:
            start = p + 1
        last[c] = i
        if i - start + 1 > best:
            best = i - start + 1
    print(best)
main()
`,
    visibleTests: [
      { input: 'abcabcbb\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: 'bbbbb\n', category: 'basic', explanation: 'Every character is the same.' },
      { input: 'pwwkew\n', category: 'normal', explanation: 'The answer is wke, of length 3.' },
    ],
    testGeneratorPython: `import random
random.seed(14)
def emit(c, s):
    print("###CASE " + c); print(s)
emit("basic", "abcabcbb")
emit("basic", "bbbbb")
emit("basic", "pwwkew")
emit("boundary", "a")
emit("boundary", "ab")
emit("boundary", "aa")
emit("edge", "abcdefghijklmnopqrstuvwxyz")
emit("edge", "abcdefghijklmnopqrstuvwxyz" * 200)
emit("edge", "z" * 5000)
for _ in range(4):
    n = random.randint(5, 300)
    emit("random", "".join(random.choice("abcd") for _ in range(n)))
for _ in range(2):
    emit("normal", "".join(random.choice("abcdefghij") for _ in range(3000)))
emit("large", "".join(random.choice("abcdefghijklmnop") for _ in range(120000)))
emit("stress", "".join(random.choice("ab") for _ in range(200000)))
`,
  }),

  P({
    topic: 'searching',
    difficulty: 'easy',
    title: 'First Occurrence In Sorted Array',
    statement:
      'You are given a sorted array of n integers in non-decreasing order and a target value k. Report the position of the first occurrence of k in the array, counting positions from 1. If k does not appear at all, report -1.',
    inputFormat:
      'The first line contains two integers n and k separated by a single space. The second line contains n integers in non-decreasing order, separated by single spaces.',
    outputFormat: 'Print a single integer: the 1-based position of the first occurrence of k, or -1 if k is absent.',
    constraints: ['1 <= n <= 200000', '-1000000000 <= k <= 1000000000', '-1000000000 <= a[i] <= 1000000000'],
    examples: [
      { input: '6 3\n1 2 3 3 4 5\n', output: '3', explanation: 'The first 3 sits at position 3.' },
      { input: '4 7\n1 2 3 4\n', output: '-1', explanation: '7 does not appear in the array.' },
    ],
    timeComplexity: 'O(log n)',
    spaceComplexity: 'O(1)',
    hints: [
      'The array is already sorted, so you never need to look at most of it. Halve the range you are still considering at every step.',
      'Finding any occurrence of k is not enough - the problem wants the first. When you land on k, do not stop; keep searching the left half in case an earlier copy exists.',
      'Binary search for the leftmost position whose value is greater than or equal to k. If that position actually holds k, print it as a 1-based index; otherwise print -1.',
    ],
    referenceSolutionPython: `import sys, bisect
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0]); k = int(d[1])
    a = [int(x) for x in d[2:2 + n]]
    i = bisect.bisect_left(a, k)
    print(i + 1 if i < n and a[i] == k else -1)
main()
`,
    visibleTests: [
      { input: '6 3\n1 2 3 3 4 5\n', category: 'basic', explanation: 'A duplicated target.' },
      { input: '4 7\n1 2 3 4\n', category: 'basic', explanation: 'The target is missing.' },
      { input: '5 1\n1 1 1 1 1\n', category: 'normal', explanation: 'Every element matches, so the answer is 1.' },
    ],
    testGeneratorPython: `import random
random.seed(15)
def emit(c, k, a):
    print("###CASE " + c); print(str(len(a)) + " " + str(k)); print(" ".join(map(str, a)))
emit("basic", 3, [1, 2, 3, 3, 4, 5])
emit("basic", 7, [1, 2, 3, 4])
emit("basic", 1, [1, 1, 1, 1, 1])
emit("boundary", 5, [5])
emit("boundary", 4, [5])
emit("boundary", -1000000000, [-1000000000, 1000000000])
emit("edge", 0, [-3, -2, -1, 1, 2])
emit("edge", 2, [2, 2, 2, 2, 2, 2])
emit("edge", 1000000000, [-1000000000, 0, 1000000000])
for _ in range(4):
    a = sorted(random.randint(-50, 50) for _ in range(random.randint(5, 300)))
    emit("random", random.randint(-50, 50), a)
for _ in range(2):
    a = sorted(random.randint(-5000, 5000) for _ in range(3000))
    emit("normal", random.randint(-5000, 5000), a)
a = sorted(random.randint(-100000, 100000) for _ in range(60000))
emit("large", a[len(a) // 2], a)
a = sorted(random.randint(0, 5) for _ in range(150000))
emit("stress", 3, a)
`,
  }),

  P({
    topic: 'sorting',
    difficulty: 'medium',
    title: 'Kth Smallest Element',
    statement:
      'You are given an array of n integers and an integer k. Determine the k-th smallest value in the array when the elements are considered in non-decreasing order. Duplicates count separately, so in the array 2 2 3 the second smallest value is 2.',
    inputFormat:
      'The first line contains two integers n and k separated by a single space. The second line contains n integers separated by single spaces.',
    outputFormat: 'Print a single integer: the k-th smallest value.',
    constraints: ['1 <= n <= 200000', '1 <= k <= n', '-1000000000 <= a[i] <= 1000000000'],
    examples: [
      { input: '5 2\n7 10 4 3 20\n', output: '4', explanation: 'Sorted the array is 3 4 7 10 20, so the second smallest is 4.' },
      { input: '3 2\n2 2 3\n', output: '2', explanation: 'Duplicates count separately.' },
    ],
    timeComplexity: 'O(n log n)',
    spaceComplexity: 'O(n)',
    hints: [
      'The k-th smallest value is simply the value that ends up at position k once everything is arranged in order.',
      'k is counted from 1 in the statement, but arrays are indexed from 0 in all three languages, so the answer sits at index k - 1. Duplicates count separately, so do not remove them.',
      'Sort the array and print the element at index k - 1. The built-in sort in your language is O(n log n), which is exactly the intended complexity - no cleverer algorithm is required.',
    ],
    referenceSolutionPython: `import sys
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0]); k = int(d[1])
    a = [int(x) for x in d[2:2 + n]]
    a.sort()
    print(a[k - 1])
main()
`,
    visibleTests: [
      { input: '5 2\n7 10 4 3 20\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '3 2\n2 2 3\n', category: 'basic', explanation: 'Duplicate values.' },
      { input: '5 5\n1 2 3 4 5\n', category: 'normal', explanation: 'Asking for the largest element.' },
    ],
    testGeneratorPython: `import random
random.seed(16)
def emit(c, k, a):
    print("###CASE " + c); print(str(len(a)) + " " + str(k)); print(" ".join(map(str, a)))
emit("basic", 2, [7, 10, 4, 3, 20])
emit("basic", 2, [2, 2, 3])
emit("basic", 5, [1, 2, 3, 4, 5])
emit("boundary", 1, [42])
emit("boundary", 1, [-1000000000, 1000000000])
emit("boundary", 2, [-1000000000, 1000000000])
emit("edge", 3, [5, 5, 5, 5, 5])
emit("edge", 1, [9, 8, 7, 6, 5])
emit("edge", 4, [0, 0, -1, -1, 1])
for _ in range(4):
    a = [random.randint(-100, 100) for _ in range(random.randint(5, 300))]
    emit("random", random.randint(1, len(a)), a)
for _ in range(2):
    a = [random.randint(-10000, 10000) for _ in range(3000)]
    emit("normal", random.randint(1, len(a)), a)
a = [random.randint(-1000000, 1000000) for _ in range(60000)]
emit("large", 30000, a)
a = [random.randint(0, 9) for _ in range(150000)]
emit("stress", 75000, a)
`,
  }),

  P({
    topic: 'stacks-queues',
    difficulty: 'medium',
    title: 'Balanced Brackets',
    statement:
      'A bracket string is balanced when every opening bracket is closed by the matching kind of closing bracket, and pairs are properly nested. Given a string made only of the characters ( ) [ ] { }, decide whether it is balanced.',
    inputFormat: 'A single line containing the bracket string s.',
    outputFormat: 'Print YES if the string is balanced, otherwise print NO. Use exactly those uppercase spellings.',
    constraints: ['1 <= length of s <= 200000', 's contains only the characters ( ) [ ] { }'],
    examples: [
      { input: '()[]{}\n', output: 'YES', explanation: 'Three independent pairs, each correctly closed.' },
      { input: '(]\n', output: 'NO', explanation: 'The round bracket is closed by a square bracket.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(n)',
    hints: [
      'Read the string left to right. Every closing bracket has to match the most recently opened bracket that is still unmatched. The phrase \'most recent\' is the clue about which structure to keep.',
      'Counting brackets is not enough: ([)] has the right counts and is still unbalanced. There are two further failure cases - a closing bracket when nothing is open, and openings still unmatched at the end.',
      'Push every opening bracket onto a stack. On a closing bracket, answer NO if the stack is empty or its top is not the matching opener, otherwise pop. At the end it is balanced only if the stack is empty.',
    ],
    referenceSolutionPython: `import sys
def main():
    s = sys.stdin.readline().strip()
    pairs = {")": "(", "]": "[", "}": "{"}
    stack = []
    for c in s:
        if c in "([{":
            stack.append(c)
        else:
            if not stack or stack.pop() != pairs[c]:
                print("NO"); return
    print("YES" if not stack else "NO")
main()
`,
    visibleTests: [
      { input: '()[]{}\n', category: 'basic', explanation: 'Independent pairs.' },
      { input: '(]\n', category: 'basic', explanation: 'Mismatched kinds.' },
      { input: '{[()]}\n', category: 'normal', explanation: 'Correctly nested.' },
    ],
    testGeneratorPython: `import random
random.seed(17)
def emit(c, s):
    print("###CASE " + c); print(s)
emit("basic", "()[]{}")
emit("basic", "(]")
emit("basic", "{[()]}")
emit("boundary", "(")
emit("boundary", ")")
emit("boundary", "()")
emit("edge", "(" * 1000 + ")" * 1000)
emit("edge", "(" * 1000)
emit("edge", ")" * 1000)
def balanced(n):
    out = []; stack = []
    for _ in range(n):
        if stack and random.random() < 0.5:
            out.append({"(": ")", "[": "]", "{": "}"}[stack.pop()])
        else:
            ch = random.choice("([{"); stack.append(ch); out.append(ch)
    while stack:
        out.append({"(": ")", "[": "]", "{": "}"}[stack.pop()])
    return "".join(out)
for _ in range(4):
    emit("random", "".join(random.choice("()[]{}") for _ in range(random.randint(4, 200))))
for _ in range(2):
    emit("normal", balanced(1500))
emit("large", balanced(50000))
emit("stress", "(" * 100000 + ")" * 100000)
`,
  }),

  P({
    topic: 'recursion',
    difficulty: 'easy',
    title: 'Binary Strings Without Adjacent Ones',
    statement:
      'Count how many binary strings of length n contain no two adjacent 1 characters. For n = 3 the valid strings are 000, 001, 010, 100 and 101, so the answer is 5. Because the count grows very quickly, report it modulo 1000000007.',
    inputFormat: 'A single line containing the integer n.',
    outputFormat: 'Print a single integer: the number of valid strings of length n, taken modulo 1000000007.',
    constraints: ['1 <= n <= 100000', 'the answer is reported modulo 1000000007'],
    examples: [
      { input: '1\n', output: '2', explanation: 'Both 0 and 1 are valid.' },
      { input: '3\n', output: '5', explanation: 'The five valid strings are 000, 001, 010, 100 and 101.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'Count by what the string ends with. A valid string either ends in 0, or ends in 1 - and if it ends in 1, the character before it is forced to be 0.',
      'Plain recursion recomputes the same lengths an exponential number of times and will time out. Also take the modulus at every addition rather than once at the end, or the value overflows long before you print it.',
      'Let a be the count of valid strings ending in 0 and b the count ending in 1. Then the next a is (a + b) and the next b is the old a, both mod 1000000007. It is the Fibonacci recurrence; the answer is a + b.',
    ],
    referenceSolutionPython: `import sys
def main():
    n = int(sys.stdin.readline())
    M = 1000000007
    if n == 1:
        print(2); return
    a, b = 1, 2
    for _ in range(2, n + 1):
        a, b = b, (a + b) % M
    print(b % M)
main()
`,
    visibleTests: [
      { input: '1\n', category: 'basic', explanation: 'The smallest input.' },
      { input: '3\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '5\n', category: 'normal', explanation: 'A slightly larger case.' },
    ],
    testGeneratorPython: `import random
random.seed(18)
def emit(c, n):
    print("###CASE " + c); print(n)
for v in [1, 3, 5]:
    emit("basic", v)
emit("boundary", 1)
emit("boundary", 2)
emit("boundary", 100000)
emit("edge", 10)
emit("edge", 45)
emit("edge", 90)
for _ in range(4):
    emit("random", random.randint(6, 5000))
for _ in range(2):
    emit("normal", random.randint(20000, 40000))
emit("large", 80000)
emit("stress", 100000)
`,
  }),

  P({
    topic: 'greedy',
    difficulty: 'medium',
    title: 'Activity Selection',
    statement:
      'You are given n activities, each with a start time and an end time. You can only take part in one activity at a time, but an activity may begin at exactly the moment another ends. Select as many activities as possible and report how many that is.',
    inputFormat:
      'The first line contains the integer n. Each of the next n lines contains two integers s and e separated by a single space, the start and end time of one activity.',
    outputFormat: 'Print a single integer: the largest number of activities that can be selected.',
    constraints: ['1 <= n <= 100000', '0 <= s < e <= 1000000000'],
    examples: [
      { input: '3\n1 2\n2 3\n1 3\n', output: '2', explanation: 'Taking 1-2 and then 2-3 gives two activities; 1-3 alone gives only one.' },
      { input: '1\n5 9\n', output: '1', explanation: 'A single activity is always selectable.' },
    ],
    timeComplexity: 'O(n log n)',
    spaceComplexity: 'O(n)',
    hints: [
      'Think about which activity is safest to commit to first. The one that frees you up earliest leaves the most room for everything that could follow.',
      'Sorting by start time, or by duration, both give wrong answers on some inputs. Sort by end time. Note also that an activity may begin at exactly the moment another ends, and that counts as compatible.',
      'Sort by end time. Track the end of the last activity you took, starting from minus infinity. Take every activity whose start is greater than or equal to that value, updating it each time, and count how many you took.',
    ],
    referenceSolutionPython: `import sys
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0])
    iv = []
    for i in range(n):
        s = int(d[1 + 2 * i]); e = int(d[2 + 2 * i])
        iv.append((e, s))
    iv.sort()
    count = 0
    last = -1
    for e, s in iv:
        if s >= last:
            count += 1
            last = e
    print(count)
main()
`,
    visibleTests: [
      { input: '3\n1 2\n2 3\n1 3\n', category: 'basic', explanation: 'Touching intervals are allowed.' },
      { input: '1\n5 9\n', category: 'basic', explanation: 'A single activity.' },
      { input: '4\n1 3\n2 5\n4 7\n6 9\n', category: 'normal', explanation: 'Overlapping intervals force a choice.' },
    ],
    testGeneratorPython: `import random
random.seed(19)
def emit(c, iv):
    print("###CASE " + c); print(len(iv))
    for s, e in iv: print(str(s) + " " + str(e))
emit("basic", [(1, 2), (2, 3), (1, 3)])
emit("basic", [(5, 9)])
emit("basic", [(1, 3), (2, 5), (4, 7), (6, 9)])
emit("boundary", [(0, 1)])
emit("boundary", [(0, 1000000000)])
emit("boundary", [(0, 1), (1, 2)])
emit("edge", [(1, 5)] * 6)
emit("edge", [(i, i + 1) for i in range(50)])
emit("edge", [(0, 100), (0, 100), (0, 100), (50, 60)])
def rnd(n, span):
    out = []
    for _ in range(n):
        s = random.randint(0, span); e = s + random.randint(1, max(1, span // 10))
        out.append((s, e))
    return out
for _ in range(4):
    emit("random", rnd(random.randint(5, 200), 500))
for _ in range(2):
    emit("normal", rnd(2000, 20000))
emit("large", rnd(40000, 1000000))
emit("stress", rnd(100000, 1000000000))
`,
  }),

  P({
    topic: 'dynamic-programming',
    difficulty: 'medium',
    title: 'Longest Increasing Subsequence',
    statement:
      'Given an array of n integers, find the length of the longest subsequence whose values are strictly increasing. A subsequence is obtained by deleting zero or more elements without changing the order of the remaining ones; the chosen elements need not be adjacent.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat: 'Print a single integer: the length of the longest strictly increasing subsequence.',
    constraints: ['1 <= n <= 200000', '-1000000000 <= a[i] <= 1000000000'],
    examples: [
      { input: '8\n10 9 2 5 3 7 101 18\n', output: '4', explanation: 'One longest choice is 2, 3, 7, 101.' },
      { input: '4\n7 7 7 7\n', output: '1', explanation: 'Equal values are not strictly increasing, so only one element can be taken.' },
    ],
    timeComplexity: 'O(n log n)',
    spaceComplexity: 'O(n)',
    hints: [
      'The direct dynamic programme asks, for each element, the length of the best increasing subsequence ending there. That is correct but quadratic, and too slow at these limits.',
      'The subsequence must be strictly increasing, so equal values must not extend one. That single detail decides which binary search you need - lower bound, not upper bound.',
      'Keep a list where entry i holds the smallest possible tail value of an increasing subsequence of length i + 1. For each value, binary search for the first tail greater than or equal to it and overwrite that entry, or append if there is none. The answer is the length of the list.',
    ],
    referenceSolutionPython: `import sys, bisect
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0]); a = [int(x) for x in d[1:1 + n]]
    tails = []
    for v in a:
        i = bisect.bisect_left(tails, v)
        if i == len(tails): tails.append(v)
        else: tails[i] = v
    print(len(tails))
main()
`,
    visibleTests: [
      { input: '8\n10 9 2 5 3 7 101 18\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '4\n7 7 7 7\n', category: 'basic', explanation: 'Strictly increasing excludes equal values.' },
      { input: '5\n5 4 3 2 1\n', category: 'normal', explanation: 'A decreasing array.' },
    ],
    testGeneratorPython: `import random
random.seed(20)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
emit("basic", [10, 9, 2, 5, 3, 7, 101, 18])
emit("basic", [7, 7, 7, 7])
emit("basic", [5, 4, 3, 2, 1])
emit("boundary", [0])
emit("boundary", [-1000000000, 1000000000])
emit("boundary", [1000000000, -1000000000])
emit("edge", list(range(200)))
emit("edge", list(range(200, 0, -1)))
emit("edge", [1, 1, 2, 2, 3, 3])
for _ in range(4):
    emit("random", [random.randint(-100, 100) for _ in range(random.randint(5, 300))])
for _ in range(2):
    emit("normal", [random.randint(-10000, 10000) for _ in range(3000)])
emit("large", [random.randint(-1000000, 1000000) for _ in range(60000)])
emit("stress", [random.randint(0, 20) for _ in range(150000)])
`,
  }),

  P({
    topic: 'dynamic-programming',
    difficulty: 'hard',
    title: 'Edit Distance',
    statement:
      'Given two strings a and b, compute the minimum number of single-character operations needed to turn a into b. The permitted operations are inserting a character, deleting a character, and replacing one character with another.',
    inputFormat: 'The first line contains the string a. The second line contains the string b.',
    outputFormat: 'Print a single integer: the minimum number of operations required.',
    constraints: ['1 <= length of a <= 800', '1 <= length of b <= 800', 'both strings contain only lowercase English letters'],
    examples: [
      { input: 'horse\nros\n', output: '3', explanation: 'Replace h with r, delete r, then delete e.' },
      { input: 'abc\nabc\n', output: '0', explanation: 'The strings are already equal.' },
    ],
    timeComplexity: 'O(n*m)',
    spaceComplexity: 'O(m)',
    hints: [
      'Solve it for prefixes first. If you know the cost of converting every prefix of a into every prefix of b, then the next cell follows directly from three neighbouring cells you have already filled in.',
      'The first row and column are not zeroes. Turning a prefix of length i into the empty string costs i deletions, so they count upwards from 0. Getting those wrong shifts every other answer by a constant.',
      'Let dp[i][j] be the cost for the first i characters of a and the first j of b. If the characters match, dp[i][j] = dp[i-1][j-1]; otherwise it is 1 + the minimum of dp[i][j-1] (insert), dp[i-1][j] (delete) and dp[i-1][j-1] (replace). Only the previous row is ever needed, so one row of memory is enough.',
    ],
    referenceSolutionPython: `import sys
def main():
    a = sys.stdin.readline().strip()
    b = sys.stdin.readline().strip()
    m = len(b)
    prev = list(range(m + 1))
    for i, ca in enumerate(a, 1):
        cur = [i] + [0] * m
        for j, cb in enumerate(b, 1):
            if ca == cb:
                cur[j] = prev[j - 1]
            else:
                x = prev[j - 1]
                y = prev[j]
                z = cur[j - 1]
                if y < x: x = y
                if z < x: x = z
                cur[j] = x + 1
        prev = cur
    print(prev[m])
main()
`,
    visibleTests: [
      { input: 'horse\nros\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: 'abc\nabc\n', category: 'basic', explanation: 'Identical strings need no edits.' },
      { input: 'intention\nexecution\n', category: 'normal', explanation: 'A longer pair requiring five edits.' },
    ],
    testGeneratorPython: `import random
random.seed(21)
def emit(c, a, b):
    print("###CASE " + c); print(a); print(b)
emit("basic", "horse", "ros")
emit("basic", "abc", "abc")
emit("basic", "intention", "execution")
emit("boundary", "a", "a")
emit("boundary", "a", "b")
emit("boundary", "a", "z" * 800)
emit("edge", "a" * 800, "a" * 800)
emit("edge", "a" * 800, "b" * 800)
emit("edge", "ab" * 400, "ba" * 400)
for _ in range(4):
    n = random.randint(5, 60); m = random.randint(5, 60)
    emit("random", "".join(random.choice("abc") for _ in range(n)),
                   "".join(random.choice("abc") for _ in range(m)))
for _ in range(2):
    emit("normal", "".join(random.choice("abcde") for _ in range(300)),
                   "".join(random.choice("abcde") for _ in range(300)))
emit("large", "".join(random.choice("abcdefgh") for _ in range(700)),
              "".join(random.choice("abcdefgh") for _ in range(700)))
emit("stress", "".join(random.choice("ab") for _ in range(800)),
               "".join(random.choice("ab") for _ in range(800)))
`,
  }),

  P({
    topic: 'math',
    difficulty: 'easy',
    title: 'Count Primes',
    statement:
      'A prime number is an integer greater than 1 whose only positive divisors are 1 and itself. Given an integer n, count how many prime numbers are less than or equal to n.',
    inputFormat: 'A single line containing the integer n.',
    outputFormat: 'Print a single integer: the number of primes not exceeding n.',
    constraints: ['1 <= n <= 2000000', 'n is a single integer on its own line'],
    examples: [
      { input: '10\n', output: '4', explanation: 'The primes up to 10 are 2, 3, 5 and 7.' },
      { input: '1\n', output: '0', explanation: 'There are no primes less than or equal to 1.' },
    ],
    timeComplexity: 'O(n log log n)',
    spaceComplexity: 'O(n)',
    hints: [
      'Instead of testing each number for primality on its own, work the other way round: take each prime you find and cross out all of its multiples.',
      'Trial division on every number up to a million is too slow here. Remember too that n may be below 2, which has no primes at all, and that 0 and 1 are not prime.',
      'Sieve of Eratosthenes: make a boolean array of size n + 1 set to true, mark 0 and 1 false, then for each i while i * i <= n that is still true, mark every multiple of i from i * i upwards as false. Count the entries still true.',
    ],
    referenceSolutionPython: `import sys
def main():
    n = int(sys.stdin.readline())
    if n < 2:
        print(0); return
    sieve = bytearray([1]) * (n + 1)
    sieve[0] = sieve[1] = 0
    i = 2
    while i * i <= n:
        if sieve[i]:
            sieve[i * i::i] = bytearray(len(sieve[i * i::i]))
        i += 1
    print(sum(sieve))
main()
`,
    visibleTests: [
      { input: '10\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1\n', category: 'basic', explanation: 'No primes exist at or below 1.' },
      { input: '100\n', category: 'normal', explanation: 'There are 25 primes up to 100.' },
    ],
    testGeneratorPython: `import random
random.seed(22)
def emit(c, n):
    print("###CASE " + c); print(n)
for v in [10, 1, 100]:
    emit("basic", v)
emit("boundary", 1)
emit("boundary", 2)
emit("boundary", 2000000)
emit("edge", 3)
emit("edge", 4)
emit("edge", 9973)
for _ in range(4):
    emit("random", random.randint(5, 50000))
for _ in range(2):
    emit("normal", random.randint(200000, 500000))
emit("large", 1000000)
emit("stress", 2000000)
`,
  }),

  P({
    topic: 'bit-manipulation',
    difficulty: 'easy',
    title: 'The Element That Appears Once',
    statement:
      'An array contains n integers. Every value in it appears exactly twice, except for one value which appears exactly once. Find the value that appears only once. The number of elements n is always odd.',
    inputFormat:
      'The first line contains the integer n. The second line contains n integers separated by single spaces.',
    outputFormat: 'Print a single integer: the value that appears exactly once.',
    constraints: ['1 <= n <= 200001', 'n is odd', '0 <= a[i] <= 1000000000', 'exactly one value appears once; every other value appears exactly twice'],
    examples: [
      { input: '5\n4 1 2 1 2\n', output: '4', explanation: '1 and 2 each appear twice, leaving 4.' },
      { input: '1\n99\n', output: '99', explanation: 'A single element must be the answer.' },
    ],
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    hints: [
      'There is a bitwise operation that cancels a value against an identical value, leaving nothing behind. Apply it across the whole array and only the unpaired value can survive.',
      'Counting occurrences in a hash map also works, but it uses O(n) memory while the stated target is O(1). Sorting and scanning for the odd one out is O(n log n) rather than O(n).',
      'XOR every element into one accumulator starting at 0. Because x ^ x is 0 and x ^ 0 is x, every pair vanishes regardless of order, and the accumulator is left holding the answer.',
    ],
    referenceSolutionPython: `import sys
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0])
    r = 0
    for x in d[1:1 + n]:
        r ^= int(x)
    print(r)
main()
`,
    visibleTests: [
      { input: '5\n4 1 2 1 2\n', category: 'basic', explanation: 'The example from the statement.' },
      { input: '1\n99\n', category: 'basic', explanation: 'A single element.' },
      { input: '7\n7 3 5 3 5 7 9\n', category: 'normal', explanation: 'Three pairs and the value 9.' },
    ],
    testGeneratorPython: `import random
random.seed(23)
def emit(c, a):
    print("###CASE " + c); print(len(a)); print(" ".join(map(str, a)))
def make(pairs, lone, hi):
    a = [lone]
    for _ in range(pairs):
        v = random.randint(0, hi)
        while v == lone: v = random.randint(0, hi)
        a += [v, v]
    random.shuffle(a)
    return a
emit("basic", [4, 1, 2, 1, 2])
emit("basic", [99])
emit("basic", [7, 3, 5, 3, 5, 7, 9])
emit("boundary", [0])
emit("boundary", [1000000000])
emit("boundary", [0, 1000000000, 1000000000])
emit("edge", make(3, 0, 10))
emit("edge", make(4, 1000000000, 1000))
emit("edge", [5, 5, 5])
for _ in range(4):
    emit("random", make(random.randint(3, 150), random.randint(0, 1000), 1000))
for _ in range(2):
    emit("normal", make(1500, 12345, 100000))
emit("large", make(30000, 777, 1000000))
emit("stress", make(100000, 424242, 1000000000))
`,
  }),

  P({
    topic: 'graphs',
    difficulty: 'medium',
    title: 'Connected Components',
    statement:
      'An undirected graph has n vertices numbered from 1 to n and m edges. Two vertices belong to the same connected component when a path of edges joins them. Count how many connected components the graph has. A vertex with no edges forms a component of its own.',
    inputFormat:
      'The first line contains two integers n and m separated by a single space. Each of the next m lines contains two integers u and v separated by a single space, describing an undirected edge between those vertices.',
    outputFormat: 'Print a single integer: the number of connected components.',
    constraints: ['1 <= n <= 100000', '0 <= m <= 200000', '1 <= u, v <= n', 'the graph may contain self-loops and repeated edges'],
    examples: [
      { input: '5 3\n1 2\n2 3\n4 5\n', output: '2', explanation: 'Vertices 1, 2 and 3 form one component; 4 and 5 form another.' },
      { input: '4 0\n', output: '4', explanation: 'With no edges every vertex is its own component.' },
    ],
    timeComplexity: 'O(n + m)',
    spaceComplexity: 'O(n)',
    hints: [
      'Pick any vertex you have not visited, reach everything reachable from it and mark all of that visited. That was one component. Repeat until no unvisited vertex remains.',
      'Three things catch people: vertices are numbered from 1 while arrays index from 0; a vertex with no edges is still a component of its own; and you must mark a vertex visited when you enqueue it, not when you dequeue it, or you will process it twice.',
      'Build an adjacency list, then loop over vertices 1 to n. Each time you meet an unvisited vertex, add one to the count and run a BFS or an iterative DFS from it, marking everything reachable. Use an explicit stack or queue rather than recursion, so a long path cannot overflow the call stack.',
    ],
    referenceSolutionPython: `import sys
def main():
    d = sys.stdin.buffer.read().split()
    n = int(d[0]); m = int(d[1])
    parent = list(range(n + 1))
    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    comps = n
    for i in range(m):
        u = int(d[2 + 2 * i]); v = int(d[3 + 2 * i])
        ru, rv = find(u), find(v)
        if ru != rv:
            parent[ru] = rv
            comps -= 1
    print(comps)
main()
`,
    visibleTests: [
      { input: '5 3\n1 2\n2 3\n4 5\n', category: 'basic', explanation: 'Two separate components.' },
      { input: '4 0\n', category: 'basic', explanation: 'No edges at all.' },
      { input: '3 3\n1 2\n2 3\n1 3\n', category: 'normal', explanation: 'A triangle is a single component.' },
    ],
    testGeneratorPython: `import random
random.seed(24)
def emit(c, n, edges):
    print("###CASE " + c); print(str(n) + " " + str(len(edges)))
    for u, v in edges: print(str(u) + " " + str(v))
emit("basic", 5, [(1, 2), (2, 3), (4, 5)])
emit("basic", 4, [])
emit("basic", 3, [(1, 2), (2, 3), (1, 3)])
emit("boundary", 1, [])
emit("boundary", 1, [(1, 1)])
emit("boundary", 2, [(1, 2)])
emit("edge", 6, [(1, 1), (2, 2), (3, 3)])
emit("edge", 6, [(1, 2), (1, 2), (1, 2)])
emit("edge", 100, [(i, i + 1) for i in range(1, 100)])
for _ in range(4):
    n = random.randint(5, 200)
    e = [(random.randint(1, n), random.randint(1, n)) for _ in range(random.randint(0, n))]
    emit("random", n, e)
for _ in range(2):
    n = 3000
    e = [(random.randint(1, n), random.randint(1, n)) for _ in range(2000)]
    emit("normal", n, e)
n = 50000
emit("large", n, [(random.randint(1, n), random.randint(1, n)) for _ in range(40000)])
n = 90000
emit("stress", n, [(random.randint(1, n), random.randint(1, n)) for _ in range(120000)])
`,
  }),
];
