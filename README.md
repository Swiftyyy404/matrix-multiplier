<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.svg">
  <img src="docs/media/hero-light.svg" alt="Matrix Multiplier. A blue row and a yellow column light up and cross, and the green answer appears where they meet: 2×4 + 0×2 + 1×3 = 11" width="100%">
</picture>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/C%2B%2B11-exact%20engine-00599C?logo=cplusplus&logoColor=white" alt="C++11 exact engine">
  <img src="https://img.shields.io/badge/JavaScript-no%20framework-F7DF1E?logo=javascript&logoColor=black" alt="JavaScript, no framework">
  <img src="https://img.shields.io/badge/engine%20dependencies-0-6fc75f" alt="Zero engine dependencies">
  <a href="https://github.com/Swiftyyy404/matrix-multiplier/actions/workflows/site.yml"><img src="https://github.com/Swiftyyy404/matrix-multiplier/actions/workflows/site.yml/badge.svg" alt="Test and deploy status"></a>
</p>

<p align="center">
  <a href="https://swiftyyy404.github.io/matrix-multiplier/"><b>Open the app</b></a> ·
  <a href="#blue--yellow--green">The idea</a> ·
  <a href="#a-quick-tour">Tour</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#engineering-highlights">Engineering highlights</a> ·
  <a href="#run-it-yourself">Run it yourself</a> ·
  <a href="docs/guide.md">User guide</a>
</p>

Most matrix calculators hand you a grid of numbers and leave you to trust it. This one shows you where every number came from, and it never rounds behind your back: the C++ engine behind it, written from scratch, works in exact fractions.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-dark.gif">
  <img src="docs/media/demo-light.gif" alt="Typing a number and watching the answers roll, pointing at an answer to see its row, column and sum, then adding a third matrix" width="100%">
</picture>
<br><sub>The real app. There is no "calculate" button: answers change as you type.</sub>
</p>

## Blue × yellow = green

That is the whole design. The first matrix sits bottom left, the second top right, and each answer sits **exactly where its row and its column cross**. It's how you'd line it up on paper if you had the space (it's known as Falk's scheme), so the layout does the explaining and the screen needs almost no text.

Colour carries the rest. Matrices take turns being blue and yellow, and wherever two of them meet, the answer is green. Point at any answer and the app shows its working: the row and column light up, and the sum appears underneath.

## By the numbers

| Result | What it is |
|---|---|
| **0** | rounding error on a 12×12 inverse where NumPy is off by up to 0.075 ([see it](#exact-means-exact)) |
| **18 µs** | to multiply two 4×4 integer matrices exactly, or 45 µs when they're full of fractions |
| **36 ms** | to multiply a chain of eleven 8×8 fraction matrices, with answers up to 70 characters long |
| **21,857** | checks across three test suites, which compare the engine with exact arithmetic in two other languages |
| **1,235** | lines of C++ for the whole engine: big integers, fractions, expression parser, matrices and web server |
| **191 KB** | for that engine as WebAssembly, which is what runs on the website |

<sub>Speeds are medians, measured inside the engine on a Windows 11 laptop.</sub>

## A quick tour

### Type maths the way you write it

Press `/` and the number becomes a stacked fraction. Press `^` and you're writing a raised power. Type `s` and it offers `sin( )`. Roots, π, brackets and degrees or radians all work, in any cell.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/write-dark.gif">
  <img src="docs/media/write-light.gif" alt="Typing one third as a stacked fraction, five squared as a raised power, s completing to sin(30), and the square root of 2" width="680">
</picture>
</p>

### Multiply up to eleven matrices at once

Press **+** to add another. Every step along the way stays visible and labelled, so you can see where a long product went wrong. **Use as** sends the answer back into any matrix at full precision, and pointing at a letter lights up the matrix it would replace.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/chain-dark.png">
  <img src="docs/media/chain-light.png" alt="Eleven 2×2 matrices from A to K in alternating blue and yellow, with ten running products below them and the Use as picker open" width="100%">
</picture>
</p>

### The rest of it

| You can | How it works |
|---|---|
| **Resize** | Pick rows × columns on a small grid. Neighbouring matrices follow, so the product is always possible. |
| **Transform** | Transpose, exact inverse, identity, random, clear. |
| **Move things around** | Drag an answer onto a matrix. Paste straight from Excel or `[[1,2],[3,4]]`, and copy back out. |
| **Undo anything** | Every edit can be undone, and finished work is saved to a history you can restore. |
| **Show it your way** | Decimals (0 to 10 places) or exact fractions, light or dark. |
| **Skip the mouse** | The arrow keys follow the picture: right from A walks into the answer, and up from there walks into B. |

It reshapes itself for small screens too:

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/phones-dark.png">
  <img src="docs/media/phones-light.png" alt="Three phone-sized screens: an answer being explained, a matrix times its inverse giving the identity, and sin being completed" width="760">
</picture>
</p>

## How it works

```mermaid
flowchart TB
    subgraph GUI["Browser · plain JavaScript"]
        direction LR
        T(["You type"]) --> E["expr.js<br/>checks the cell"] --> L["app.js<br/>one layout function<br/>places every tile"]
    end

    subgraph ENGINE["Engine · C++11"]
        direction LR
        S["server.cpp<br/>HTTP"] --> P["expr.hpp<br/>√ sin π ^ ( )"] --> M["matrix.hpp<br/>multiply, inverse"] --> Q["rational.hpp<br/>exact fractions"] --> B["bigint.hpp<br/>integers of any size"]
    end

    GUI <-->|"matrices go down, exact answers come back"| ENGINE
```

The same C++ runs in two places. On [the website](https://swiftyyy404.github.io/matrix-multiplier/) it's compiled to WebAssembly and runs inside your browser, in a background worker so typing never waits for it. On your computer it's one small program that serves the page and does the arithmetic. Either way, nothing you type leaves your device.

The desktop version can also be used without the GUI:

```console
$ curl http://localhost:8080/api/multiply --data-binary $'2 2\n1/3 2\n0 1\n2 1\n3\n1/7'
{"ok":true,"rows":2,"cols":1,"us":11.400,"cells":[{"f":"9/7","d":"1.286","x":false,"a":false}, ...]}
```

`f` is the full value, `d` is the rounded one, `x` says whether rounding lost nothing, and `a` marks values that can't be exact, such as √2.

## Engineering highlights

### Exact means exact

Multiply a matrix by its inverse and you should get the identity: ones on the diagonal, zeros everywhere else. The [Hilbert matrix](https://en.wikipedia.org/wiki/Hilbert_matrix) (1, 1/2, 1/3, …) is famous for breaking that, because tiny rounding errors blow up. This is the first row of a 12×12 one in NumPy:

```python
>>> np.set_printoptions(precision=3, suppress=True)
>>> H = np.array([[1/(i+j+1) for j in range(12)] for i in range(12)])
>>> print((H @ np.linalg.inv(H))[0])
[ 1.    -0.     0.     0.     0.    -0.001 -0.004  0.014  0.002 -0.029
  0.003  0.001]
```

NumPy isn't doing anything wrong. That is what 16 digits of precision gets you here. This engine never rounds a fraction, so it returns `1 0 0 0 0 0 0 0 0 0 0 0`, and the same for every other row. Here is the 3×3 version in the app. Inverting B snaps the answer to the identity:

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/inverse-dark.gif">
  <img src="docs/media/inverse-light.gif" alt="Two 3×3 Hilbert matrices. Choosing Inverse on B turns the answer from messy fractions into exactly the identity matrix" width="720">
</picture>
</p>

### It knows when it can't be exact

√2 has no fraction, so pretending otherwise would be a lie. Every value carries a flag that says whether it is still exact, and the flag follows it through the whole calculation. The parser works hard to keep it:

| You type | The engine stores | |
|---|---|---|
| `sin(30)` | `1/2` | exact |
| `√(9/4)` | `3/2` | exact |
| `8^(1/3)` | `2` | exact |
| `cbrt(-27)` | `-3` | exact |
| `√2` | `1.414213562373095` | marked approximate |
| `tan(90)` | *"tan is undefined here"* | refused, and that cell turns red |

### Simplify once, not at every step

Fractions grow as you add them, so the obvious code simplifies after every step, and simplifying is the slow part. Here each answer is added up as one unsimplified fraction and simplified once at the end. Whole numbers skip that work entirely:

```cpp
// condensed from src/matrix.hpp
if (td == den)         num = num + tn;                          // same denominator: just add
else if (td.isOne())   num = num + tn * den;
else if (den.isOne())  { num = num * td + tn; den = td; }
else                   { num = num * td + tn * den; den = den * td; }
...
C.at(i, j) = Rational(num, den);                                // the only simplification
```

Against the obvious version, on the same matrices with identical answers, this is **1.7 to 3.2 times faster**.

### One function draws everything

There is no UI framework. A single `layout()` works out where every tile belongs and puts it there, and the browser animates the difference with a spring. Adding a matrix, resizing one, undoing five steps or resizing the window is all the same operation, so nothing can end up in the wrong place. With eleven 8×8 matrices on screen (1,344 tiles), a keystroke takes 12 to 19 ms.

### Tested by things that don't share its code

A calculator checking itself proves nothing, so the answers are checked against arithmetic the engine has no part in:

| Suite | Checks | How it knows the right answer |
|---|---:|---|
| [Engine](tests/test_core.cpp), C++ | 13,933 | 64-bit integer arithmetic and hand-worked cases |
| [API](tests/test_api.py), Python | 7,024 | Python's own exact `Fraction` type |
| [GUI](tests/test_gui.mjs), Node | 919 | JavaScript's `BigInt`, on what is actually on screen |

The GUI suite drives a real browser with real key presses, clicks, drags and taps. It covers all 64 shape combinations from 1×1 to 4×4 and window sizes from phone to large desktop, in about 15 seconds.

### Safe to put in front of strangers

People will type anything into a public calculator. 100,000 nested brackets used to crash the parser, and a tower of powers like `((9^256)^256)^256` would have run for ages on a number with millions of digits. Both are now refused straight away, and [tests](tests/test_core.cpp) keep it that way.

The website has no server of its own, no database, no accounts and no cookies, so there is very little to attack and nothing to leak. Visits are counted [without identifying anyone](https://swiftyyy404.github.io/matrix-multiplier/privacy.html), and a content security policy blocks scripts from anywhere else.

### Every push is tested, then goes live

[One workflow](.github/workflows/site.yml) builds the desktop app on Linux and Windows and the website with WebAssembly, runs the test suites, and scans the dependencies for known vulnerabilities. The site only updates if all of it passes.

## Run it yourself

The quickest way is [the website](https://swiftyyy404.github.io/matrix-multiplier/). To run the desktop version:

**Windows:** download the project and double-click **`run.bat`**. It builds the engine the first time and opens the app in your browser. You need `g++` ([MinGW](https://www.mingw-w64.org/)) on your PATH, and nothing else.

**Linux:** you need CMake and a C++ compiler. macOS should work the same way, but it's untested.

```sh
cmake -S . -B build && cmake --build build
./build/matrix_server
```

<details>
<summary><b>Run the tests</b></summary>

```bat
build.bat test
```

The other two need the engine running. Start it, then use a second window (Python 3 and Node 22 or newer):

```bat
build\matrix_server.exe --no-browser --port 8090
```
```bat
python tests\test_api.py 8090
node tests\test_gui.mjs 8090
```

</details>

Every shortcut, accepted input and option is in the **[user guide](docs/guide.md)**.

## Known limits

- **Irrational numbers are approximate.** Anything with √2 or π in it is computed to about 16 digits, like in most calculators. Those values are marked, never passed off as exact.
- **The GUI stops at 8×8.** The engine takes up to 64×64, but past 8×8 the picture stops being readable.

## Repository map

| Path | What's inside |
|---|---|
| [`src/`](src) | The engine: [big integers](src/bigint.hpp), [fractions](src/rational.hpp), [expressions](src/expr.hpp), [matrices](src/matrix.hpp), [requests](src/api.hpp), [web server](src/server.cpp), [WebAssembly entry](src/wasm.cpp) |
| [`web/`](web) | The GUI: [layout and interaction](web/app.js), [expression checks](web/expr.js), [styles](web/style.css) |
| [`tests/`](tests) | The three suites above |
| [`docs/`](docs) | User guide and the media on this page |
| [`site/`](site) | What only the website needs: privacy page, 404 page, icons, search and share info |
| [`tools/`](tools) | Builds the website and bundles the GUI's libraries |

---

<p align="center">
  Made by <a href="https://github.com/Swiftyyy404">Swiftyyy404</a>, free to use under the <a href="LICENSE">MIT licence</a><br>
  <sub>With <a href="https://motion.dev">Motion</a>, <a href="https://number-flow.barvian.me">NumberFlow</a>, <a href="https://floating-ui.com">Floating UI</a>, <a href="https://lucide.dev">Lucide</a> and the typeface <a href="https://fonts.google.com/specimen/Familjen+Grotesk">Familjen Grotesk</a>. Each keeps its own licence.</sub>
</p>
