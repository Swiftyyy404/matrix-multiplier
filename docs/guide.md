# User guide

[← Back to the README](../README.md)

## Starting it

Double-click `run.bat`. Leave the console window open, because it is the engine. Close it or press `Ctrl+C` to stop.
After changing the C++ code, rebuild with `build.bat`.

Options: `build\matrix_server.exe --port 9000` (another port) and `--no-browser`.
If port 8080 is busy, the server tries 8081, 8082, … and prints the URL it picked.

## Everything you can do

Answers update as you type. There is no Multiply button.

| Do this | How |
|---|---|
| Enter numbers fast | Type, then `Space`, `,`, `Enter` or `Tab` for the next cell. The cursor runs through A, then B, and so on. `Shift+Enter` goes back. |
| Move around | Arrow keys follow the picture: right from A goes into the answer, up from the answer goes into B. |
| See how an answer was made | Point at it (or move to it with the arrow keys). Its row and column light up and the calculation appears below, with the exact value when the answer was rounded. |
| Resize | Press a matrix's letter and pick rows × columns on the grid. Neighbours follow, so the product is always defined. |
| Multiply more matrices | Press **+** at the right, up to K. Each step's running answer is shown and labelled, `A × B`, `A × B × C` and so on. |
| Reuse an answer | Drag it onto a matrix, point at **Use as** and pick a matrix, or `Alt+A` … `Alt+K`. The full value is used, not the rounded one. |
| Copy, paste, transpose, inverse, identity, random, clear, remove | Press **⋯** next to a matrix's letter. `Shift`+click **Random** for fractions. |
| Fractions | Type `/` after a number, or press the fraction key, and carry on in the bottom half. `Space` or `Enter` moves on, `Backspace` in an empty half undoes it. |
| Powers | Type `^`, or press the power key, and type the raised part. Press the key first and you fill in the base, then `Tab` goes up to the power. `→` comes back down to the line, `Backspace` in an empty box removes it. |
| Autocomplete | Type `s`, `c` or `t` and press `Tab` (or click the prompt) for `sin( )`, `cos( )`, `tan( )`. `sq` gives √ and `p` gives π. |
| Inverse | In the **⋯** menu, or under the size grid for square matrices. It is exact: a matrix times its inverse gives exactly the identity. |
| Settings | The gear: decimal places, answers as decimals or fractions, thousands separators, theme. |
| √, powers, π, brackets, sin, cos, tan | Type them or use the keys at the bottom. With text selected they wrap it: `30` → `sin(30)`. |
| Degrees or radians | The last key at the bottom. `30°` always means degrees. |
| Paste a whole matrix | Into the first cell: Excel/Sheets ranges, `1 2; 3 4`, or `[[1,2],[3,4]]`. The matrix resizes to fit. |
| Copy | Click an answer to copy it, or the copy icon for all of them. |
| History | Saved when you pause, press `Enter` on the last cell, or `Ctrl+Enter`. Click an entry to bring its matrices back. |
| Undo / redo | `Ctrl+Z` / `Ctrl+Y` cover everything, including typing. |

## What a cell accepts

| Kind | Examples |
|---|---|
| Numbers | `7`, `-2.5`, `.5`, `1/3`, `-3/4`, `1.5e-3`, `2.5/0.5` |
| Roots | `√2`, `sqrt(2)`, `root(2)`, `3√2`, `√(1/2)`, `cbrt(-27)`, `8^(1/3)` |
| Trig | `sin(30)`, `cos(60°)`, `tan(45)`, `sin(pi/6)`, `2sin(30)` |
| Other | `π` or `pi`, powers `2^3` and `2^-1`, brackets, `*`, implicit multiplication `2π` |

Empty cells count as 0. Letters that can't be part of a function name are blocked as you type, and a
bad entry (including `√-1` or `tan(90°)`) turns red once you pause. Sizes go from 1×1 to 8×8 in the GUI (the engine accepts up to 64×64).

## The API

Both endpoints take plain text: `rows cols`, then the rows, one matrix after another. Add `?angle=deg` to read angles in degrees.

| Request | Body | Reply |
|---|---|---|
| `POST /api/multiply` | 2 to 11 matrices | Their product |
| `POST /api/inverse` | One square matrix | Its inverse |
| `GET /api/ping` | | `{"ok":true}`, to see if the engine is running |

Each answer comes back as `f` (full value), `d` (rounded to 3 places), `x` (true if `d` lost nothing) and `a` (true if the value is approximate).
`us` is the time the calculation took, in microseconds.

## Updating the website

[The website](https://swiftyyy404.github.io/matrix-multiplier/) updates itself. Push to `main`, and if every test passes the new version is live a few minutes later. Follow it under **Actions** on GitHub.

For bigger changes, use a branch so nothing goes live until you're happy with it:

```sh
git switch -c my-change
git commit -am "Describe the change"
git push -u origin my-change
gh pr create --fill      # the tests run here; merging puts it live
```

To undo a bad release, run `git revert <commit>` and push.

To build it on your own computer, install [Emscripten](https://emscripten.org/docs/getting_started/downloads.html), then run `npm run site` and `npm run preview`.
Moving to your own domain only needs `SITE_URL` set for the build step in `.github/workflows/site.yml`, plus the domain in the repository's Pages settings.

## Counting visits

[`site/visits.js`](../site/visits.js) counts visits to the website with [GoatCounter](https://matrixmultiplier.goatcounter.com). The total appears beside the name from 500 visits on; `SHOW_FROM` in that file sets the number, and it can lag by up to four hours.
The desktop app and previews count nothing. To leave out your own visits, add your IP address under **Settings → Tracking → Ignore IPs** on GoatCounter.

## Rebuilding the GUI libraries

The libraries in `web/vendor/` are already bundled, so running the app doesn't need Node. To update them:
`npm install && npm run vendor`.
