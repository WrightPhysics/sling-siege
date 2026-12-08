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
 * The final-review version (final/) has its own actions and tabs, so it never touches the live game's Scores:
 *   submitf  like submit, plus lvl and att (its answers) -> "Scores Final" and "Attempts"; returns the final board
 *   logf     cls, code, sid, att      -> Practice answers -> "Attempts"
 *   boardf   cls, code               -> skills mastered and best score per student, plus the class goal
 * Multiplayer rooms (final/, `?mp=room`): a room lives only in the script cache for 6 hours (never in the Sheet):
 *   mpnew    pid, name              -> a new room with a 4-letter code
 *   mpjoin   code, pid, name        -> join it before the match starts
 *   mpleave  code, pid              -> leave it before the match starts
 *   mpstart  code, pid, rounds, wind -> the host starts the match with the players in the room (wind 1 = random wind)
 *   mprematch code, pid             -> after a match: a new room with the same rounds and wind (or join the one
 *                                      another player already made; its code is left on the old room as `next`)
 *   mppost   code, pid, ev          -> add one turn's event (a shot or a skipped turn); the first one for a turn wins;
 *                                      after the last turn, each player's own bonus-question result (k 'bonus')
 *   mpget    code, ver              -> the room (or {same:true} if it hasn't changed since version ver)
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
    else if (p.action === 'submitf') out = submitF_(p);
    else if (p.action === 'logf') out = logF_(p);
    else if (p.action === 'boardf') out = boardF_(p);
    else if (p.action && p.action.indexOf('mp') === 0) out = room_(p);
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

/* ---------- final-review version ---------- */
var ATT_RE = /^[A-Z]+-[A-Z]+-\d{1,9}~[a-z]+\.[VAPBUC]~[01]~[012]~[a-z]{0,12}$/;   // FBD-LIFT-48213~fbd.U~1~2~missing
                               // models: V CVPM, A UAPM, P PMPM, B BFPM, U UbFPM, C CnFPM
var SKILL_COUNT = 28;          // the game's skills: 27 question skills (type + model, six models) + choosing the model
var MASTER_DAYS = 2;           // a skill is mastered: right on the first try on this many days, latest try not wrong twice
var GOAL_PER_STUDENT = 12;     // class goal: this many skills mastered per student on the roster
var FINAL_HEADERS = SCORE_HEADERS.concat(['Level']);
var ATT_HEADERS = ['Time', 'Class', 'Student ID', 'Name', 'Question ID', 'Skill', 'Model right', 'Tries', 'First wrong pick', 'From'];

function student_(p) {
  var cls = checkCode_(p.cls, p.code);
  if (!cls || cls === ALL) return { error: 'That class code is not right.' };
  var st = students_(cls).filter(function (s) { return s.id === p.sid; })[0];
  if (!st) return { error: 'That name is not on the class roster.' };
  return { cls: cls, st: st };
}
function tab_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(headers); sh.setFrozenRows(1); }
  return sh;
}
// only answers in the exact shape the game sends; at most 6 at a time
function atts_(v) {
  return String(v == null ? '' : v).split(',').slice(0, 6).filter(function (a) { return a.length <= 60 && ATT_RE.test(a); });
}
function writeAtts_(who, list, from) {
  if (!list.length) return;
  var now = new Date(), sh = tab_('Attempts', ATT_HEADERS);
  var rows = list.map(function (a) {
    var f = a.split('~');
    return [now, who.cls, who.st.id, who.st.name, f[0], f[1], f[2] === '1' ? 'yes' : 'no', Number(f[3]), f[4] || '', from];
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, ATT_HEADERS.length).setValues(rows);
}
function logF_(p) {
  var who = student_(p);
  if (who.error) return { ok: false, error: who.error };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { writeAtts_(who, atts_(p.att), 'practice'); } finally { lock.releaseLock(); }
  return { ok: true };
}
var MAX_SCORE_F = 2 * MAX_SCORE;   // final review: the end-of-match bonus question can double the score
function submitF_(p) {
  var who = student_(p);
  if (who.error) return { ok: false, error: who.error };
  var score = int_(p.score, 0, MAX_SCORE_F);
  if (score === null) return { ok: false, error: 'That score is not possible.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    tab_('Scores Final', FINAL_HEADERS).appendRow([new Date(), who.cls, who.st.id, who.st.name, score, p.won === '1' ? 'yes' : 'no',
      int_(p.model, 0, 6), int_(p.first, 0, 6), int_(p.second, 0, 6), int_(p.hits, 0, 3), int_(p.n, 0, 6),
      only_(p.ids, IDS_RE), only_(p.types, TYPES_RE), int_(p.doll, 0, 2), p.lvl === 'regular' ? 'regular' : 'rookie']);
    writeAtts_(who, atts_(p.att), 'match');
  } finally {
    lock.releaseLock();
  }
  var b = finalBoard_(who.cls), me = b.list.filter(function (r) { return r.id === who.st.id; })[0];
  return { ok: true, cls: who.cls, name: who.st.name, best: me ? me.score : score, mastered: me ? me.mastered : 0,
           rank: me ? me.rank : null, of: b.list.length, board: stripF_(b.list.slice(0, TOP), who.st.id),
           total: b.total, goal: b.goal, skills: SKILL_COUNT };
}
function boardF_(p) {
  var cls = checkCode_(p.cls, p.code);
  if (!cls) return { ok: false, error: 'That class code is not right.' };
  var b = finalBoard_(cls);
  return { ok: true, cls: cls, all: cls === ALL, board: stripF_(b.list.slice(0, TOP), null), total: b.total, goal: b.goal, skills: SKILL_COUNT };
}
// per student: skills mastered (from Attempts) and best score (from Scores Final), ranked by mastered, then score
function finalBoard_(cls) {
  var tz = Session.getScriptTimeZone(), by = {};
  function rec(r) { var id = String(r[2]); return by[id] || (by[id] = { id: id, name: String(r[3]), cls: String(r[1]), score: 0, sk: {} }); }
  rows_('Attempts').forEach(function (r) {
    if (cls !== ALL && norm_(r[1]) !== norm_(cls)) return;
    var b = rec(r), day = r[0] instanceof Date ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd') : '', tries = Number(r[7]);
    [[String(r[5]), tries === 1, tries], ['model', r[6] === 'yes', r[6] === 'yes' ? 1 : 0]].forEach(function (x) {
      var o = b.sk[x[0]] || (b.sk[x[0]] = { days: {}, last: null });
      if (x[1]) o.days[day] = 1;
      o.last = x[2];
    });
  });
  rows_('Scores Final').forEach(function (r) {
    if (cls !== ALL && norm_(r[1]) !== norm_(cls)) return;
    var b = rec(r); b.score = Math.max(b.score, Number(r[4]) || 0);
  });
  var list = Object.keys(by).map(function (k) {
    var b = by[k];
    b.mastered = Object.keys(b.sk).filter(function (s) { var o = b.sk[s]; return Object.keys(o.days).length >= MASTER_DAYS && o.last !== 0; }).length;
    return b;
  }).sort(function (a, b) { return b.mastered - a.mastered || b.score - a.score; });
  list.forEach(function (r, i) { r.rank = i > 0 && r.mastered === list[i - 1].mastered && r.score === list[i - 1].score ? list[i - 1].rank : i + 1; });
  var n = cls === ALL ? rows_('Roster').filter(function (r) { return String(r[1]).trim() || String(r[2]).trim(); }).length : students_(cls).length;
  return { list: list, total: list.reduce(function (s, r) { return s + r.mastered; }, 0), goal: n * GOAL_PER_STUDENT };
}
function stripF_(list, myId) {
  return list.map(function (r) { return { rank: r.rank, name: r.name, cls: r.cls, mastered: r.mastered, score: r.score, you: r.id === myId }; });
}

/* ---------- multiplayer rooms (final/, ?mp=room) ----------
 * A room is {code, seed, host, players:[{pid, name}], started, n, rounds, events:[...], ver} in the script cache
 * (CacheService, 6 hours from the last change), never in the Sheet. Every device replays the same seeded match from
 * the events, so a turn sends only a few numbers: {i, k:'shot', slot, x, dir, phi, v, q} or {i, k:'skip', slot, q, late}.
 * Names are what players type in the lobby (16 characters at most) and vanish with the room. */
var ROOM_SEC = 21600, ROOM_A = 'BCDFGHJKLMNPQRSTVWXZ', ROUNDS = [1, 2, 3, 4, 5, 6];
function roomGet_(c) { var v = CacheService.getScriptCache().get('mp_' + c); return v ? JSON.parse(v) : null; }
function roomPut_(r) { r.ver = (r.ver || 0) + 1; CacheService.getScriptCache().put('mp_' + r.code, JSON.stringify(r), ROOM_SEC); }
function newCode_() {
  var code, tries = 0;
  do { code = ''; for (var k = 0; k < 4; k++) code += ROOM_A[Math.floor(Math.random() * ROOM_A.length)]; } while (roomGet_(code) && ++tries < 20);
  return code;
}
function code_(v) { var s = String(v || '').trim().toUpperCase(); return /^[A-Z]{4}$/.test(s) ? s : null; }
function pid_(v) { var s = String(v || ''); return /^p[a-z0-9]{4,12}$/.test(s) ? s : null; }
function pname_(v) { return String(v || '').replace(/[<>&"=]/g, '').trim().slice(0, 16); }
function num_(v, lo, hi) { return typeof v === 'number' && isFinite(v) && v >= lo && v <= hi; }
// one turn's event, in the exact shape the game sends, or null
function event_(r, raw, pid) {
  var e; try { e = JSON.parse(String(raw || '')); } catch (x) { return null; }
  var nt = r.n * r.rounds;
  if (!e || typeof e !== 'object' || e.i !== r.events.length) return null;
  if (!(e.slot === Math.floor(e.slot) && e.slot >= 0 && e.slot < r.n)) return null;
  // after the last turn: one bonus question result per player (12/7), sent by that player only
  if (e.k === 'bonus') {
    // q is null when the player had no shot to ask about: the event then only carries their quick-review points (rp)
    if (e.i < nt || e.i >= nt + r.n || !r.players[e.slot] || r.players[e.slot].pid !== pid || (!e.q && e.rp === undefined)) return null;
    if (r.events.slice(nt).some(function (x) { return x.slot === e.slot; })) return null;
  } else if (e.i >= nt || (e.k !== 'shot' && e.k !== 'skip')) return null;
  var out = { i: e.i, k: e.k, slot: e.slot };
  if (e.k === 'shot') {
    if (!num_(e.x, 0, 100) || (e.dir !== 1 && e.dir !== -1) || !num_(e.phi, -7, 7) || !num_(e.v, 0, 45)) return null;
    out.x = e.x; out.dir = e.dir; out.phi = e.phi; out.v = e.v;
  } else if (e.late === true) out.late = true;
  // quick-review points (12/7): a whole number 0-10, the player's running total, only on that player's own events
  if (e.rp !== undefined) {
    if (!(e.rp === Math.floor(e.rp) && e.rp >= 0 && e.rp <= 10) || !r.players[e.slot] || r.players[e.slot].pid !== pid) return null;
    out.rp = e.rp;
  }
  if (e.q) {
    var q = e.q;
    if (typeof q !== 'object' || [0, 1, 2].indexOf(q.tries) < 0) return null;
    out.q = { model: q.model === true, tries: q.tries, type: /^[a-z.:A-Z]{1,16}$/.test(q.type) ? q.type : '', id: /^[A-Z]+-[A-Z]+-\d{1,9}$/.test(q.id) ? q.id : '' };
  }
  return out;
}
function room_(p) {
  var a = p.action, pid = pid_(p.pid), c = code_(p.code);
  if (a === 'mpget') {
    var g = c && roomGet_(c);
    if (!g) return { ok: false, error: 'No room with that code.' };
    return String(g.ver) === String(p.ver) ? { ok: true, same: true } : { ok: true, room: g };
  }
  if (!pid) return { ok: false, error: 'Bad request.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(8000);
  try {
    if (a === 'mpnew') {
      var name = pname_(p.name); if (!name) return { ok: false, error: 'Type your name first.' };
      var code = newCode_();
      var nr = { code: code, seed: 10000 + Math.floor(Math.random() * 90000), host: pid, players: [{ pid: pid, name: name }],
                 started: false, n: 0, rounds: 6, events: [], t: Date.now(), ver: 0 };
      roomPut_(nr);
      return { ok: true, room: nr };
    }
    var r = c && roomGet_(c);
    if (!r) return { ok: false, error: 'No room with that code.' };
    var inRoom = r.players.some(function (x) { return x.pid === pid; });
    if (a === 'mpjoin') {
      if (!inRoom) {
        var nm = pname_(p.name); if (!nm) return { ok: false, error: 'Type your name first.' };
        if (r.started) return { ok: false, error: 'That match has already started.' };
        if (r.players.length >= 4) return { ok: false, error: 'That room is full (4 players).' };
        r.players.push({ pid: pid, name: nm }); roomPut_(r);
      }
      return { ok: true, room: r };
    }
    if (!inRoom) return { ok: false, error: 'You are not in that room.' };
    if (a === 'mpleave') {
      if (r.started) return { ok: false, error: 'The match has started.' };
      r.players = r.players.filter(function (x) { return x.pid !== pid; });
      if (!r.players.length) { CacheService.getScriptCache().remove('mp_' + c); return { ok: true }; }
      if (r.host === pid) r.host = r.players[0].pid;
      roomPut_(r); return { ok: true, room: r };
    }
    if (a === 'mpstart') {
      if (r.host !== pid || r.players.length < 2) return { ok: false, error: 'Only the host can start, with 2 to 4 players.' };
      if (!r.started) { r.started = true; r.n = r.players.length; var rd = parseInt(p.rounds, 10); r.rounds = ROUNDS.indexOf(rd) >= 0 ? rd : 6; r.wind = String(p.wind) === '1'; roomPut_(r); }
      return { ok: true, room: r };
    }
    // Rematch (12/7): after a match, the first player to ask makes a new room with the same rounds and wind and
    // leaves its code on the old room (r.next), so the other devices see it; each one that asks joins that room
    if (a === 'mprematch') {
      if (!r.started) return { ok: false, error: 'The match has not started.' };
      var mine = r.players.filter(function (x) { return x.pid === pid; })[0];
      var nx = r.next && roomGet_(r.next);
      if (nx) {
        if (!nx.players.some(function (x) { return x.pid === pid; })) {
          if (nx.started) return { ok: false, error: 'That rematch has already started.' };
          if (nx.players.length >= 4) return { ok: false, error: 'That room is full (4 players).' };
          nx.players.push({ pid: pid, name: mine.name }); roomPut_(nx);
        }
        return { ok: true, room: nx };
      }
      var rc = newCode_();
      var rm = { code: rc, seed: 10000 + Math.floor(Math.random() * 90000), host: pid, players: [{ pid: pid, name: mine.name }],
                 started: false, n: 0, rounds: r.rounds, wind: !!r.wind, events: [], t: Date.now(), ver: 0 };
      roomPut_(rm); r.next = rc; roomPut_(r);
      return { ok: true, room: rm };
    }
    if (a === 'mppost') {
      if (!r.started) return { ok: false, error: 'The match has not started.' };
      var raw = String(p.ev || ''); if (raw.length > 400) return { ok: false, error: 'Bad request.' };
      var e; try { e = JSON.parse(raw); } catch (x) { e = null; }
      // the same event sent twice (a retry after a lost answer) is fine; any other event for a turn that has one is refused
      if (e && typeof e.i === 'number' && e.i < r.events.length) {
        var had = r.events[e.i];
        return { ok: had.k === e.k && had.slot === e.slot && (had.k === 'skip' || had.v === e.v), room: r };
      }
      var ev = event_(r, raw, pid);
      if (!ev) return { ok: false, room: r, error: 'That turn is not open.' };
      r.events.push(ev); roomPut_(r);
      return { ok: true, room: r };
    }
    return { ok: false, error: 'Unknown action.' };
  } finally {
    lock.releaseLock();
  }
}
