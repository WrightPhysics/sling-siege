# sling-siege

An exam-review game for Richard Wright's Advanced Physics class, covering UbFPM (unbalanced force particle model) and CnFPM (central net force particle model). It plays like a tanks game, but each tank throws a stone from a sling that turns in a vertical circle at constant speed. The student sets the speed and the release point, and the stone leaves along v, the tangent at that point. Each shot is earned by answering a physics question.

Status: **phases 1–3 of 5 done (game engine, question engine, turn loop and modes)**. The leaderboard (phase 4) and the index card (phase 5) are still to come. The agreed plan:
1. **Engine (done):** terrain, tanks, the sling, projectile flight, the computer tank and the sling cam.
2. **Question engine (done):** five question types (directions of ΣF/a/v, pick the FBD, VAD, v-t graph slope and area, ΣF = ma solving including a = v²/r). Each question starts with a UbFPM (changing speed) / CnFPM (changing direction) choice. Diagrams follow `../FBD-VAD-rules.md`.
3. **Turn loop (done):** the question sets how the student fires. Right on the first try = **Aim** (drag the release marker). Right on the second try = **Timing** (press Release while the stone spins, 8× slow motion). Wrong twice = worked solution, then **Fast timing** (only 4× slow motion). **No v arrow is ever drawn**: students should know v is tangent (Richard's call). On a second try, the wrong multiple-choice option is greyed out, or a numeric question gets a one-line hint. Scoring: model choice +1, first try +3, second try +1, hit +5, plus a win bonus. A match is about 12 minutes. Modes: Play, Practice, Leaderboard (`?mode=`).
4. **Leaderboard:** a Google Sheet + Apps Script web app in Richard's school account. The roster lives in the Sheet (never in this public repo), each class has a class code, and the board shows first name + last initial.
5. **Finish:** this file, and a card in `wrightphysics.github.io`.

## How the project works
- Everything is in **one file: `index.html`**, with inline CSS and JS and no build step. The only outside dependency is Google Fonts (the same Atkinson Hyperlegible + Source Sans 3 digits set-up as flying-pig).
- Commit and push only when Richard asks.

## Model (SI, g = 10 N/kg)
- The battlefield is 100 m wide, drawn at 11 px/m across a canvas 1100 px wide. The canvas height follows the space on screen (440 to 640 px, in `fit()`), so the field always fills the full width and only the sky changes. The terrain is a height map (501 samples) made of two sines plus a random middle hill, with flat pads under the tanks. Explosions dig craters, but never under a tank.
- Sling: rope radius R = 1.5 m, pivot 3.8 m above the tank's pad, speed 5 to 40 m/s (slider; up to about 160 m of range, so a big miss off the far edge is possible, on purpose). Your sling turns counterclockwise and the computer's clockwise. The stone at angle φ (from +x, counterclockwise) has v = dir·v(−sin φ, cos φ). The spin is shown 8× slow motion (`SLOW`; 4×, `FAST_SLOW`, for Fast timing) so a release can be timed; the flight runs in real time with no air drag.
- A hit is a stone touching a tank or landing within `BLAST` = 3 m of a tank's center. Each tank has 3 HP, and each side gets 6 turns.
- Computer: it searches launch directions 95°–165° and speeds for the landing nearest your tank (simulated over the real terrain), then adds aiming error that shrinks each shot (speed ~8%·0.6^k, direction ~4°·0.6^k).

## Layout and views
- The battlefield is full width, with a controls bar beneath it: the speed slider with v and the real time for one turn (2πR/v), Fire/Release, the last shot, the phase 1 test switch, and New match. Under 1000 px wide the bar wraps to two columns.
- Battlefield: the tanks and their slings drawn to true scale, the last trail of each side dotted, and an off-screen marker with the height when the stone is above the top.
- **Sling cam** (inset at the top left): the current shooter's sling, large, with a horizontal reference line, the spin direction, the slow-motion factor and the real time for one turn. A motion streak behind the stone (the arc swept in the last 0.25 s on screen) makes the speed visible. In Aim, a draggable release point, a red circle with an R in it (Richard's choice), drawn on top of the stone (←/→ nudge it, Shift for 5°). No vectors are drawn in the game itself.
- Colors (for the questions): v green, ΣF orange, a red.

Phase 1 has a temporary "Test: how you fire" switch (Aim / Timing / Fast timing) that phase 3 replaces with the question result.
## Modes (phase 3)
- Start screen with two cards, **Play** and **Practice**. `?mode=play|practice` opens one directly. **Change mode** in the header goes back. `?q=ID` opens Practice on that question.
- **Play:** each of your 6 turns starts with a question (types come from a shuffled bag, so all 5 appear before any repeats). The result sets how you fire: first try = Aim, second try = Timing, wrong twice = Fast timing. Score: model choice +1, first try +3, second try +1, hit on the computer +5, win +10 (`PTS`). The score shows in the HUD and the controls bar. At the end, a card shows the result, the score breakdown, accuracy by question type, and the question IDs of the match. `finish()` is where the phase 4 leaderboard will receive `stats`.
- **Practice:** questions only. A type picker (Any / each type), Next question, a tally (questions, first try, second try, model choices), and **Go to a question ID**. Nothing is recorded.
- The game loop and keys only run in Play. The temporary phase 1 and 2 test switches are gone.

## The projectile: a spherical cow
- `cow(x, y, r, rot, flip)` draws our own spherical cow (not copied art): a round white body with black spots, a small head with horns, an ear and a pink snout, stubby legs and a tail. On the sling (`slingCow`) its feet point out from the pivot (so it stands upright at the bottom) and it faces the way it moves. In flight it tumbles (`proj.rot`). The game's messages say "cow"; the physics questions still use the stone on a sling.

## Question IDs
- Every question has an ID like `FBD-LIFT-48213` (type - scenario - seed), shown at the top right of the card. The question module uses a seeded random source (mulberry32, `R()`) instead of `Math.random`, so the type + seed rebuild exactly the same question (same values, same options, same order). The scenario code is for people: DIR/FBD/VAD/VT/SOLVE, and SLTOP, SLBOT, HILL, CURVE, PIG, SAT, PUCKC, BOX, PUCK, LIFT, RAMP, CART (v–t graph).
- To fix a reported question: open it with Practice → Go to a question ID (or `?q=ID`), fix the generator, and check it again. An ID only rebuilds the same question while that generator's code (and its order of random draws) is unchanged; after a fix, the same ID may give a different question.

## Questions (`window.SSQ`, its own `<script>` block before the game's)
- `SSQ.open(type, onDone)`, where type is `dir | fbd | vad | graph | solve | any`. It shows a modal card (`#qwrap` / `#qcard`). Step 1 is the model choice: **UbFPM (changing speed)** or **CnFPM (changing direction)**. A wrong pick costs no attempt, and the reason is always shown. Step 2 is the question, with two tries. `onDone({type, model: bool, tries: 1 | 2 | 0})`, where 0 = wrong twice.
- **Scenarios** (random values, g = 10 N/kg; each has a model, text, object key, sketch, forces, v and a solve): stone at the top or bottom of the sling, car over a hill crest, car on a flat curve (from behind), flying pig (conical), satellite (top view), puck on a string (top view, directions only); box pulled with a rope (speeding up or slowing down, μ_k), puck sliding to a stop, elevator, L for lift (up or down × speeding up or slowing down), cart on a frictionless ramp (rolling up or down).
- **Which way?** An 8-direction dial plus "zero" for ΣF (orange), a (red) or v (green). Only for scenarios whose answer is a multiple of 45°. v is never asked when it points into the page.
- **Pick the FBD:** 4 options. The wrong ones come from common mistakes, each with its own message (shown before the second try): an extra F_c ("centripetal force"), an F_motion along v, a missing force, a reversed force, lengths that balance, swapped On/By subscripts. All force arrows are ink colored, so color gives nothing away.
- **Pick the VAD:** the FBD is shown on the left. The wrong options: ΣF reversed, a force reversed, a balanced VAD that "ends where it started" (ring, ΣF = 0), or forces drawn tail to tail. VADs are head to tail in a greedy order (no two consecutive arrows collinear when avoidable). Fully collinear VADs are drawn side by side, and ΣF goes beside a force it is collinear with. A VAD narrower than 60% of its height (or the reverse) is stretched, but only if every force is horizontal or vertical. Labels go outside, are nudged apart and are kept inside the frame.
- **v–t graph:** three straight pieces, v ≥ 0. It asks for the slope (a, signed), ΣF = m·a (signed), or the area (distance).
- **Solve it:** type a number. It counts within 2%. The second try gets a one-line hint; after that comes the worked solution (ΣF = ma first, variables, then numbers, answers to the tenth). A right answer can open the solution too.
- Sketches show paths (dashed, with small muted arrowheads for the direction of travel), objects and words, never vectors.

