# Setting up the Sling Siege leaderboard (about 10 minutes)

The leaderboard lives in a Google Sheet that you own, in your school Google account. A small Apps Script (`leaderboard.gs`) turns the Sheet into a web address the game can talk to. The game and this public repo never contain student names or class codes; those stay in your Sheet.

## 1. Make the Sheet

1. Create a new Google Sheet, for example "Sling Siege leaderboard".
2. Rename the first tab **Classes**. In row 1 put the headers `Class` and `Code`. Add one row per class, plus one row for you:

   | Class | Code |
   |---|---|
   | Period 2 | maple42 |
   | Period 5 | river17 |
   | All classes | (a code only you know) |

   - Students type the class code once, the first time they play.
   - Use codes of 6 or more characters. Capital letters don't matter.
   - The **All classes** row is optional. Its code is your teacher code: it shows every class on one board, and nobody can play under it. With only one class you don't need it, and with one class the game picks it automatically.
3. Add a second tab named **Roster**, with the headers `Class`, `First` and `Last` in row 1. Add one row per student. The class name must match the Classes tab exactly, for example:

   | Class | First | Last |
   |---|---|---|
   | Period 2 | A. | Rivera |
   | Period 2 | B. | Okafor |

   Names show exactly as written: "A." and "Rivera" show as "A. Rivera". First can be left blank (for example "Wright"). If two rows would show the same name, they're numbered: "B. Okafor", "B. Okafor (2)".
4. Don't make a **Scores** tab. The script makes it the first time someone saves a score.

## 2. Add the script

1. In the Sheet, choose **Extensions → Apps Script**.
2. Delete what's in `Code.gs`. Paste in the whole of `leaderboard.gs` from this folder, then click **Save**.

## 3. Deploy it as a web app

1. Click **Deploy → New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Set these:
   - **Execute as:** Me
   - **Who has access:** Anyone

   The game is a public page, so it needs "Anyone" to reach the script. The script only returns student information when it's given the right class code.
4. Click **Deploy**. Google asks you to authorize the script, because it needs to read and write your Sheet. Approve it with your school account. If you see "Google hasn't verified this app", choose **Advanced → Go to … (unsafe)**. That warning appears for any script you write yourself.
5. Copy the **Web app URL**. It ends in `/exec`.

## 4. Connect the game

Send the Web app URL to Claude, or paste it yourself into `index.html`:

```js
var LEADERBOARD_URL='';   // paste the Apps Script web app URL here
```

Then commit and push. Students see a sign-in step the first time they play: they pick their class, type the code, and pick their name. Their device remembers it after that.

## Changing things later

- **New students, a new class, or a new code:** just edit the Sheet. The game reads it every time, so you don't need to redeploy.
- **Clearing scores:** delete rows in **Scores**, but keep row 1, the headers.
- **Changing `leaderboard.gs`:** you have to redeploy for the change to take effect. Choose **Deploy → Manage deployments**, click the pencil, set **Version** to "New version", then **Deploy**. Editing the existing deployment this way keeps the same URL. A *new* deployment would get a new URL, and the game would then need updating.
- **Seeing everyone:** in the game's **Leaderboard** mode, pick **All classes** and enter your teacher code.

## What gets saved

One row per finished match, with the time, class, student, score, whether they won, the parts of the score (model choices, first-try and second-try answers, hits), the question IDs, and results by question type. The question IDs let you open any question a student saw (Practice → Go to a question ID).

### The final-review version (wrightphysics.org/sling-siege/final/)

It uses the same script, Classes and Roster, but its own actions and tabs, so it never touches the live game's Scores:
- **Scores Final:** one row per finished match, like Scores, plus the computer's level (rookie or regular).
- **Attempts:** one row per answer, from matches and from Practice: the time, class, student, question ID, skill (question type plus model, for example `vad.C` = Pick the VAD for a CnFPM situation; the models are V = CVPM, A = UAPM, P = PMPM, B = BFPM, U = UbFPM, C = CnFPM), whether the model choice was right, tries (1 = first try, 2 = second try, 0 = wrong twice), the first wrong pick's misconception (for example `centripetal`, `motionforce`, `missing`, `reversed`, `balanced`, `subscripts`, `alongv` = ΣF or a drawn along v, `zero`, `unbalanced`, `onby`, `x0v0` = the starting position put in the starting velocity's place, `concavity`, `xtshape`), and whether it came from a match or Practice.

A final-review score can be up to 148: the bonus question at the end of a match can double it.

The script creates both tabs the first time it saves to them. It needs the redeploy described above (Manage deployments → pencil → New version) before the final-review version can save; until then that version says it can't save and the live game is unaffected.

### Multiplayer rooms (final-review version)

Students on their own devices play in a room: one taps **Multiplayer → Make or join a room → New room** and reads out the 4-letter code, the others join with it, and the host picks the rounds and starts. The same script runs the rooms (actions `mpnew`, `mpjoin`, `mpleave`, `mpstart`, `mppost`, `mpget`). A room lives only in the script's cache for 6 hours: **nothing about rooms is written to the Sheet**, and the names in a room are whatever the players type. No class code is needed for a room.

Rooms need the same redeploy (Manage deployments → pencil → New version). Until then, a student who taps New room sees "Rooms aren't switched on yet", and taking turns on one device still works.

Each device in a room asks the script for news every 2 seconds. A class of 24 in rooms of 4 makes about 12 requests a second, which is inside Apps Script's limits. If rooms feel slow in class, play on one device and pass it around.

## Limits worth knowing

- Students pick their own name from the class list, so a student could pick a classmate's name. The class code keeps outsiders out, but it doesn't stop that.
- The script only writes question IDs and results in the exact form the game sends, so nobody can put a formula into your Sheet. It can only open this one Sheet, nothing else in your Drive.
- A determined student could send a made-up score from the browser. The script rejects anything above the 74-point maximum, and every match is logged with its details, so odd scores are easy to spot.
