/**
 * @OnlyCurrentDoc
 * (limits the script to the Sheet it is bound to: it cannot open any other file in your Drive)
 */

/**
 * Sling Siege leaderboard: a Google Apps Script web app bound to a Google Sheet.
 * Setup: see LEADERBOARD-SETUP.md. This file holds no names and no codes; those live only in the Sheet.
 *
 * Sheet tabs (row 1 = headers; the script creates "Scores" itself):
 *   Classes: Class | Code          one row per class; a row named "All classes" holds the teacher code
 *   Roster:  Class | First | Last  one row per player; Class must match a name in Classes.
 *                                  The name shows exactly as written ("A." + "Rivera" -> "A. Rivera"); First may be blank.
 *   Scores:  written by the script, one row per finished match
 *
 * Every request is a GET with ?action=...:
 *   classes                          -> class names only (never codes or students)
 *   roster   cls, code               -> [{id, name}] for that class
 *   submit   cls, code, sid, score, ... -> saves a match; returns the class board, your best and rank
 *   board    cls, code               -> best score per student (top 25); cls "All classes" + teacher code = everyone
 * Nothing about students is returned without the right class code.
 */

var MAX_SCORE = 74;          // 6 questions x (model 1 + first try 3) + 3 bullseyes x 10 + 2 Einstein dolls x 5 + win 10
var ALL = 'All classes';
var TOP = 25;
var SCORE_HEADERS = ['Time', 'Class', 'Student ID', 'Name', 'Score', 'Won', 'Model right', 'First try', 'Second try',
                     'Hits', 'Questions', 'Question IDs', 'By type', 'Einstein doll'];

function doGet(e) {
  var p = (e && e.parameter) || {};
  var out;
  try {
    if (p.action === 'classes') out = { ok: true, classes: classes_().filter(function (c) { return c.name !== ALL; }).map(function (c) { return c.name; }) };
    else if (p.action === 'roster') out = roster_(p);
    else if (p.action === 'submit') out = submit_(p);
    else if (p.action === 'board') out = board_(p);
    else out = { ok: false, error: 'Unknown action.' };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- reading the Sheet ---------- */
function rows_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
}
function norm_(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
function classes_() {
  return rows_('Classes').filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); })
    .map(function (r) { return { name: String(r[0]).trim(), code: String(r[1]).trim() }; });
}
// the class's proper name if the code is right, else null
function checkCode_(cls, code) {
  var c = classes_().filter(function (c) { return norm_(c.name) === norm_(cls); })[0];
  return c && norm_(code) && norm_(c.code) === norm_(code) ? c.name : null;
}
// a stable student ID that does not show the name: the first 12 hex digits of MD5(class|first|last)
function sid_(cls, first, last) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, norm_(cls) + '|' + norm_(first) + '|' + norm_(last));
  return d.map(function (b) { var h = ((b + 256) % 256).toString(16); return h.length < 2 ? '0' + h : h; }).join('').slice(0, 12);
}
function display_(first, last) {
  return (String(first || '').trim() + ' ' + String(last || '').trim()).trim();
}
function students_(cls) {
  var rows = rows_('Roster').filter(function (r) { return norm_(r[0]) === norm_(cls) && (String(r[1]).trim() || String(r[2]).trim()); });
  var list = rows.map(function (r) { return { id: sid_(r[0], r[1], r[2]), name: display_(r[1], r[2]) }; });
  // two rows that would show the same name: number them so they can be told apart
  var seen = {};
  list.forEach(function (s) { seen[s.name] = (seen[s.name] || 0) + 1; if (seen[s.name] > 1) s.name += ' (' + seen[s.name] + ')'; });
  return list.sort(function (a, b) { return a.name.localeCompare(b.name); });
}

/* ---------- actions ---------- */
function roster_(p) {
  var cls = checkCode_(p.cls, p.code);
  if (!cls || cls === ALL) return { ok: false, error: 'That class code is not right.' };
  return { ok: true, cls: cls, students: students_(cls) };
}

function int_(v, lo, hi) { var n = parseInt(v, 10); return isFinite(n) && n >= lo && n <= hi ? n : null; }

// Text from the browser is written to the Sheet only if it has the exact shape the game sends; anything else is
// dropped. A value can then never start with "=", so nobody can slip a formula into the Scores tab.
var IDS_RE = /^[A-Z]+-[A-Z]+-\d{1,9}(,[A-Z]+-[A-Z]+-\d{1,9}){0,11}$/;        // VAD-SLBOT-39903,DIR-PIG-87273
var TYPES_RE = /^[a-z]+:\d{1,2}\/\d{1,2}\/\d{1,2}(,[a-z]+:\d{1,2}\/\d{1,2}\/\d{1,2}){0,9}$/;   // dir:1/0/1,fbd:0/0/0
function only_(v, re) { var s = String(v == null ? '' : v).trim(); return s.length <= 200 && re.test(s) ? s : ''; }

function submit_(p) {
  var cls = checkCode_(p.cls, p.code);
  if (!cls || cls === ALL) return { ok: false, error: 'That class code is not right.' };
  var st = students_(cls).filter(function (s) { return s.id === p.sid; })[0];
  if (!st) return { ok: false, error: 'That name is not on the class roster.' };
  var score = int_(p.score, 0, MAX_SCORE);
  if (score === null) return { ok: false, error: 'That score is not possible.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName('Scores');
    if (!sh) { sh = ss.insertSheet('Scores'); sh.appendRow(SCORE_HEADERS); sh.setFrozenRows(1); }
    else if (sh.getLastColumn() < SCORE_HEADERS.length) sh.getRange(1, 1, 1, SCORE_HEADERS.length).setValues([SCORE_HEADERS]);   // a column added later
    sh.appendRow([new Date(), cls, st.id, st.name, score, p.won === '1' ? 'yes' : 'no',
      int_(p.model, 0, 6), int_(p.first, 0, 6), int_(p.second, 0, 6), int_(p.hits, 0, 3), int_(p.n, 0, 6),
      only_(p.ids, IDS_RE), only_(p.types, TYPES_RE), int_(p.doll, 0, 2)]);
  } finally {
    lock.releaseLock();
  }
  var b = bestPerStudent_(cls);
  var me = b.filter(function (r) { return r.id === st.id; })[0];
  return { ok: true, cls: cls, name: st.name, best: me ? me.score : score, rank: me ? me.rank : null,
           of: b.length, board: strip_(b.slice(0, TOP), st.id) };
}

function board_(p) {
  var cls = checkCode_(p.cls, p.code);
  if (!cls) return { ok: false, error: 'That class code is not right.' };
  var b = bestPerStudent_(cls);
  return { ok: true, cls: cls, all: cls === ALL, board: strip_(b.slice(0, TOP), null) };
}

// best score per student (ties: the earlier match wins), ranked; for "All classes", across every class
function bestPerStudent_(cls) {
  var best = {};
  rows_('Scores').forEach(function (r) {
    if (cls !== ALL && norm_(r[1]) !== norm_(cls)) return;
    var id = String(r[2]), score = Number(r[4]), t = r[0] instanceof Date ? r[0].getTime() : 0;
    var b = best[id];
    if (!b) best[id] = b = { id: id, name: String(r[3]), cls: String(r[1]), score: -1, t: 0, games: 0 };
    b.games++;
    if (score > b.score || (score === b.score && t < b.t)) { b.score = score; b.t = t; }
  });
  var list = Object.keys(best).map(function (k) { return best[k]; })
    .sort(function (a, b) { return b.score - a.score || a.t - b.t; });
  list.forEach(function (r, i) { r.rank = i > 0 && r.score === list[i - 1].score ? list[i - 1].rank : i + 1; });
  return list;
}
// what the page gets: no student IDs except a "you" flag
function strip_(list, myId) {
  return list.map(function (r) { return { rank: r.rank, name: r.name, cls: r.cls, score: r.score, games: r.games, you: r.id === myId }; });
}
