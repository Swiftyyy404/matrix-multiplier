# Matrix Multiplier

A fast matrix multiplier with an interactive GUI. Multiply a chain of up to **six matrices
(five multiplications)** at once, A·B·C·D·E·F, and type expressions such as `√2`, `sin(30)`,
`cos(pi/3)` or `2π` into any cell. Results are shown rounded to **3 decimal places**.

The C++ engine keeps rational values as **exact fractions**, so `1/3 × 3` is exactly `1` and
`sin(30°)` is exactly `1/2`. Irrational values (`√2`, `sin 1`, `π`) are computed in double
precision. Only the display is rounded to 3 places: feeding an answer back into a matrix uses the full value.

## Run it (Windows)

1. Double-click **`run.bat`**, or run this in a terminal from this folder:

   ```bat
   run.bat
   ```

2. Your browser opens at **http://localhost:8080**. Leave the console window open,
   because it is the engine. Close it or press `Ctrl+C` to stop.

`run.bat` builds the engine the first time. You need `g++` (MinGW) on your PATH.
To rebuild after editing the C++ code:

```bat
build.bat
```

Options: `build\matrix_server.exe --port 9000` (another port) and `--no-browser`.
If port 8080 is busy, the server tries 8081, 8082, … and prints the URL it picked.

### Other platforms / CMake

```sh
cmake -S . -B build && cmake --build build
./build/matrix_server          # then open http://localhost:8080
```

On Linux or macOS you can also build with
`g++ -std=c++11 -O2 -o build/matrix_server src/server.cpp`.

## Using the GUI

| Do this | How |
|---|---|
| Enter numbers fast | Type a number, then press `Space`, `,`, `Enter` or `Tab` to move on. The cursor runs through A, then B, then C, and so on. |
| Multiply more matrices | Press **+ × C** after the last matrix to add another one, up to F (5 multiplications). **✕** on a card removes that matrix. |
| √, sin, cos, tan, π | Type them (`sqrt(2)`, `√2`, `sin(30)`) or use the **Insert** keypad under the matrices. With text selected, the keypad wraps it: select `30` and press **sin** to get `sin(30)`. Cells with an expression or a fraction show their value, rounded to 3 places, underneath. |
| Degrees or radians | The **DEG / RAD** switch sets the unit for sin, cos and tan. `30°` always means degrees. |
| Multiply | Results update **live** as you type. `Ctrl+Enter`, the **Multiply** button, or `Enter` on the last cell also saves the calculation to History. |
| Move around | Arrow keys. `Shift+Enter` goes back, and `Backspace` on an empty cell jumps to the previous cell. |
| Resize | Click the `2 × 3 ▾` badge and pick a size on the grid, or use the `rows`/`cols` +/− buttons. Each matrix's columns are linked (⇄) to the next one's rows, so the product is always defined. |
| Reuse the answer | Click a letter after **Use as** under the result (or press `Alt+A` … `Alt+F`). The full value is copied, not the 3-place rounding: exact fractions, or 15 decimal places for irrational results. |
| Reuse an older answer | Each History card has **→ A B …** and **Restore**, which reloads the matrices that produced it. |
| Paste a whole matrix | Paste into the first cell: Excel/Sheets ranges, `1 2; 3 4`, or `[[1,2],[3,4]]`. The matrix resizes to fit. |
| See how a cell was computed | Hover a result cell. Its row of the first matrix and column of the last light up, and the calculation is written out below. The tooltip shows the full value. Click a cell to copy it. |
| Rounding | Every result is shown to 3 decimal places. A value marked `≈` was rounded. |
| Undo | `↶` button or `Alt+Z` undoes clears, pastes, resizes, and answer loads. |
| Help | `?` button. |

Accepted cell entries:

| Kind | Examples |
|---|---|
| Numbers | `7`, `-2.5`, `.5`, `1/3`, `-3/4`, `1.5e-3`, `2.5/0.5` |
| Roots | `√2`, `sqrt(2)`, `root(2)`, `3√2`, `√(1/2)`, `cbrt(-27)`, `8^(1/3)` |
| Trig | `sin(30)`, `cos(60°)`, `tan(45)`, `sin(pi/6)`, `2sin(30)` |
| Other | `π` or `pi`, powers `2^3` and `2^-1`, brackets, `*`, implicit multiplication `2π` |

Empty cells count as 0. Letters that can't be part of a function name are blocked as you type, and a
bad entry (including `√-1` or `tan(90°)`) turns red. Sizes go from 1×1 to 8×8 in the GUI (the engine accepts up to 64×64).

## How it works

```
web/ (HTML/CSS/JS GUI)  ──HTTP POST /api/multiply[?angle=deg]──▶  matrix_server.exe (C++)
                         ◀── full values + 3-place decimals + timing (JSON)
```

- `src/bigint.hpp`: arbitrary-precision integers, so numbers never overflow.
- `src/rational.hpp`: fractions always kept in lowest terms. Parses ints, decimals, scientific notation and `a/b`.
- `src/expr.hpp`: evaluates cell expressions (√, sin, cos, tan, π, ^). The result stays an exact fraction
  whenever the value is rational (`√(9/4)`, `sin 30°`, `8^(1/3)`). Otherwise it is computed in double precision and flagged as inexact.
- `src/matrix.hpp`: the multiply. A chain is multiplied left to right. Each dot product is accumulated as one unreduced fraction and reduced once at the end. Integer-only matrices never compute a GCD.
- `src/server.cpp`: a tiny dependency-free HTTP server (`select()` loop) that also serves the GUI.

A 4×4 multiply takes a few microseconds for integers and about 30 µs for messy fractions.
The whole browser → C++ → browser round trip is under 1 ms. Live timings are shown next to the Multiply button.

## Tests

```bat
build.bat test                                   :: C++ unit tests (13,600+ checks)

build\matrix_server.exe --no-browser --port 8090
python tests\test_api.py 8090                    :: HTTP API vs Python's exact Fraction
node tests\test_gui.mjs 8090                     :: drives the real GUI in headless Edge/Chrome
```

What is covered:
- **Every shape** (m×n)·(n×p) for m, n, p ∈ {1, 2, 3, 4} (all 64 combinations). The tests mix integers,
  fractions, decimals and scientific notation, and check results against independent exact
  arithmetic (C++ int64, Python `Fraction`, JS `BigInt`).
- **Answer reuse:** results fed back into A and into B, chained repeatedly, still exact. For example,
  the 4×4 Hilbert matrix times its inverse is exactly the identity.
- **Chains** of 2 to 6 matrices against pairwise multiplication, and rejection of a 7th matrix.
- **Expressions:** exact cases (`sin 30° = 1/2`, `cbrt(-27) = -3`), irrational ones rounded to 3 places,
  DEG/RAD switching, and errors such as `√-1` and `tan 90°`.
- **GUI:** real key presses for entry and navigation, Enter-to-compute, history, Use as A/B,
  paste (`[[…]]` and Excel TSV), undo, blocked letters, division-by-zero errors with recovery,
  adding and removing matrices up to six, the Insert keypad, value previews, and the DEG/RAD switch.
