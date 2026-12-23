/**
 * The Google Apps Script that links a sheet, with this server's address and
 * the sheet's key filled in. It is pasted once into the sheet (Extensions →
 * Apps Script) and runs on Google's side, under the account that linked it.
 *
 * The "TaskFlow" column is the whole memory: a row with nothing there is new.
 *   (blank)          new; a form answer goes at once, a typed row at the second check
 *   Waiting…         seen once, or its name or number is not filled in yet
 *   Before linking   was there when the tab was linked; sent only by date range
 *   Queued           an old row chosen by date range
 *   Added / Already / Check   what TaskFlow answered
 */
import { config } from '../../config.js';

const SCRIPT = String.raw`/**
 * TaskFlow: sends this sheet's new rows to TaskFlow as leads.
 * After pasting: save, reload the sheet, then TaskFlow menu > Link this tab.
 * The key below can only add leads. Keep this sheet shared with your team only.
 *
 * @OnlyCurrentDoc
 */
var TASKFLOW = __SETTINGS__;
var COLUMN = 'TaskFlow';
var OLD = 'Before linking';
var QUEUED = 'Queued';
var WAITING = 'Waiting';
var BATCH = 50;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('TaskFlow')
    .addItem('Link this tab', 'linkThisTab')
    .addItem('Import old rows…', 'importOldRows')
    .addItem('Check for new rows now', 'checkNow')
    .addSeparator()
    .addItem('Unlink this tab', 'unlinkThisTab')
    .addToUi();
}

// ------------------------------------------------------------ linking

function linkThisTab() {
  var ui = SpreadsheetApp.getUi();
  var sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getLastRow() < 1) return ui.alert('This tab is empty. The first row must hold the column headings.');
  var info = post('/check', { header: readTab(sheet).header });
  var tabs = linkedTabs();
  var id = String(sheet.getSheetId());
  var again = Boolean(tabs[id]);
  var old = again ? 0 : countOf(sheet, function (status) { return !status; });
  var text = 'TaskFlow will read:\n' + info.recognised.map(function (c) { return '• ' + c.heading.trim() + ' → ' + c.fills; }).join('\n')
    + (info.ignored.length ? '\n\nNot used: ' + info.ignored.map(function (h) { return h.trim(); }).join(', ') : '')
    + (old ? '\n\n' + old + ' rows already here will not be sent. To send some of them, use "Import old rows…" afterwards.' : '')
    + '\n\nLink this tab?';
  if (ui.alert('Link "' + sheet.getName() + '" to TaskFlow', text, ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var done = locked(function () {
    statusColumn(sheet, true);
    if (!again) changeStatus(sheet, function (status) { return status ? null : OLD; });
    tabs[id] = { name: info.name, phone: info.phone, timestamp: info.timestamp };
    saveTabs(tabs);
    startTriggers();
    return true;
  });
  if (!done) return ui.alert('The sheet is busy sending rows. Try again in a minute.');
  ui.alert('Linked. New rows in this tab now become leads in TaskFlow.');
}

function unlinkThisTab() {
  var sheet = SpreadsheetApp.getActiveSheet();
  var tabs = linkedTabs();
  delete tabs[String(sheet.getSheetId())];
  saveTabs(tabs);
  if (!Object.keys(tabs).length) stopTriggers();
  SpreadsheetApp.getUi().alert('This tab is no longer linked. Leads already in TaskFlow stay there.');
}

function startTriggers() {
  stopTriggers();
  ScriptApp.newTrigger('formSubmitted').forSpreadsheet(SpreadsheetApp.getActive()).onFormSubmit().create();
  ScriptApp.newTrigger('checkNewRows').timeBased().everyMinutes(5).create();
}

function stopTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['formSubmitted', 'checkNewRows'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
}

function linkedTabs() {
  return JSON.parse(PropertiesService.getDocumentProperties().getProperty('tabs') || '{}');
}

function saveTabs(tabs) {
  PropertiesService.getDocumentProperties().setProperty('tabs', JSON.stringify(tabs));
}

// ------------------------------------------------------------ new rows

/** A Google Form answer: sent at once. If that fails, the 5-minute check sends it. */
function formSubmitted(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  if (!linkedTabs()[String(sheet.getSheetId())]) return;
  locked(function () {
    var row = readTab(sheet, e.range.getRow(), 1).rows[0];
    if (row && (!row.status || row.status.indexOf(WAITING) === 0)) send(sheet, [row], false);
  });
}

/** Every 5 minutes: rows typed, pasted or added by another tool, and anything not sent yet. */
function checkNewRows() {
  locked(function () { sendPending(4 * 60 * 1000); });
}

function checkNow() {
  checkNewRows();
  SpreadsheetApp.getActive().toast('Checked. A row that was just typed is sent at the next check.', 'TaskFlow');
}

/** Sends what is ready in every linked tab, for at most this long; the next check goes on from there. */
function sendPending(forMs) {
  var until = Date.now() + forMs;
  var tabs = linkedTabs();
  SpreadsheetApp.getActive().getSheets().forEach(function (sheet) {
    var tab = tabs[String(sheet.getSheetId())];
    if (!tab || sheet.getLastRow() < 2) return;
    // the TaskFlow column alone says whether there is anything to do
    var statuses = readStatuses(sheet);
    var first = -1;
    var last = -1;
    statuses.forEach(function (s, i) { if (isPending(s)) { if (first < 0) first = i; last = i; } });
    if (first < 0) return;
    var read = readTab(sheet, first + 2, last - first + 1);
    var name = read.header.indexOf(tab.name);
    var phone = read.header.indexOf(tab.phone);
    var ready = [];
    var queued = [];
    var waiting = {};
    read.rows.forEach(function (r) {
      if (!isPending(r.status) || r.values.join('') === '') return;
      if (r.status === QUEUED) return queued.push(r);
      var complete = (name < 0 || r.values[name]) && (phone < 0 || r.values[phone]);
      if (r.status && complete) return ready.push(r);
      var text = complete ? WAITING : WAITING + ': full name and mobile number needed';
      if (text !== r.status) waiting[r.row] = text;
    });
    writeStatuses(sheet, waiting);
    [[ready, false], [queued, true]].forEach(function (group) {
      for (var i = 0; i < group[0].length && Date.now() < until; i += BATCH) {
        if (i) Utilities.sleep(2500);
        send(sheet, group[0].slice(i, i + BATCH), group[1]);
      }
    });
  });
}

function isPending(status) {
  return !status || status === QUEUED || status.indexOf(WAITING) === 0;
}

/** Sends these rows and writes TaskFlow's answer beside each. */
function send(sheet, rows, old) {
  var body = { header: readTab(sheet).header, old: old, rows: rows.map(function (r) { return { row: r.row, values: r.values }; }) };
  if (rows.length > 1 && JSON.stringify(body).length > 250000) {
    var half = Math.ceil(rows.length / 2);
    send(sheet, rows.slice(0, half), old);
    return send(sheet, rows.slice(half), old);
  }
  var results = post('', body).results;
  // someone may have sorted the sheet meanwhile: only a row that still says the same is marked.
  // One left unmarked is sent again, which changes nothing in TaskFlow
  var from = rows[0].row;
  var now = {};
  readTab(sheet, from, rows[rows.length - 1].row - from + 1).rows.forEach(function (r) { now[r.row] = JSON.stringify(r.values); });
  var texts = {};
  results.forEach(function (r, i) {
    if (now[r.row] !== JSON.stringify(rows[i].values)) return;
    if (r.result === 'added') texts[r.row] = 'Added ' + r.ref;
    if (r.result === 'already') texts[r.row] = 'Already ' + r.ref + (r.message ? ' (' + r.message + ')' : '');
    if (r.result === 'check') texts[r.row] = 'Check: ' + r.message;
  });
  writeStatuses(sheet, texts);
}

// ------------------------------------------------------------ old rows, by date

function importOldRows() {
  var ui = SpreadsheetApp.getUi();
  var tab = linkedTabs()[String(SpreadsheetApp.getActiveSheet().getSheetId())];
  if (!tab) return ui.alert('Link this tab first: TaskFlow > Link this tab.');
  if (!tab.timestamp) return ui.alert('This tab had no Timestamp column when it was linked, so rows cannot be chosen by date. Add one and link the tab again.');
  var html = '<style>body{font:14px Arial,sans-serif}label{display:block;margin:0 0 12px}input{display:block;margin-top:4px;padding:6px;font:inherit}button{padding:8px 14px;font:inherit}</style>'
    + '<p>Send rows that were here before linking. Both dates are included.</p>'
    + '<label>From<input type="date" id="from"></label><label>To<input type="date" id="to"></label>'
    + '<button id="go">Count rows</button><p id="say" role="status"></p>'
    + '<script>var id=' + SpreadsheetApp.getActiveSheet().getSheetId() + ',asked=false,go=document.getElementById("go"),say=document.getElementById("say"),from=document.getElementById("from"),to=document.getElementById("to");'
    + 'function reset(){asked=false;go.textContent="Count rows";go.disabled=false;say.textContent="";}from.onchange=to.onchange=reset;'
    + 'function fail(e){reset();say.textContent=e.message;}'
    + 'go.onclick=function(){if(!from.value||!to.value||from.value>to.value){say.textContent="Choose a From date and a To date after it.";return;}go.disabled=true;from.disabled=to.disabled=true;say.textContent=asked?"Sending… you can close this window.":"Counting…";'
    + 'var r=google.script.run.withFailureHandler(function(e){from.disabled=to.disabled=false;fail(e);});'
    + 'if(asked)r.withSuccessHandler(function(t){say.textContent=t;}).sendOldRows(id,from.value,to.value);'
    + 'else r.withSuccessHandler(function(c){from.disabled=to.disabled=false;say.textContent=c.text;if(c.rows){asked=true;go.disabled=false;go.textContent="Send "+c.rows+" rows";}else go.disabled=false;}).countOldRows(id,from.value,to.value);};'
    + '<' + '/script>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(380).setHeight(300), 'Import old rows');
}

/** The rows from before linking whose Timestamp falls on these days (yyyy-mm-dd, both included). */
function oldRowsBetween(sheet, from, to) {
  var read = readTab(sheet, 2, sheet.getLastRow() - 1);
  var at = read.header.indexOf(linkedTabs()[String(sheet.getSheetId())].timestamp);
  if (at < 0) throw new Error('The Timestamp column was renamed or removed. Link this tab again.');
  var out = { rows: [], undated: 0 };
  read.rows.forEach(function (r) {
    if (r.status !== OLD) return;
    if (!r.dates[at]) { out.undated += 1; return; }
    if (r.dates[at] >= from && r.dates[at] <= to) out.rows.push(r);
  });
  return out;
}

function tabById(id) {
  return SpreadsheetApp.getActive().getSheets().filter(function (s) { return s.getSheetId() === Number(id); })[0];
}

function countOldRows(id, from, to) {
  var found = oldRowsBetween(tabById(id), from, to);
  var none = found.undated ? ' ' + found.undated + ' old rows have no date Google recognises and are never counted.' : '';
  return {
    rows: found.rows.length,
    text: (found.rows.length ? found.rows.length + ' rows are between these dates. Numbers already in TaskFlow are skipped.' : 'No rows from before linking are between these dates.') + none,
  };
}

function sendOldRows(id, from, to) {
  var sheet = tabById(id);
  var chosen = {};
  var done = locked(function () {
    oldRowsBetween(sheet, from, to).rows.forEach(function (r) { chosen[r.row] = QUEUED; });
    writeStatuses(sheet, chosen);
    // from here on they are sent whatever happens to this window
    sendPending(4 * 60 * 1000);
    return true;
  });
  if (!done) throw new Error('TaskFlow is busy with this sheet. Try again in a minute.');
  var count = { Added: 0, Already: 0, Check: 0, Queued: 0 };
  readStatuses(sheet).forEach(function (s, i) {
    var word = s.split(/[: ]/)[0];
    if (chosen[i + 2] && word in count) count[word] += 1;
  });
  return count.Added + ' added, ' + count.Already + ' already in TaskFlow, ' + count.Check + ' to check (see the TaskFlow column).'
    + (count.Queued ? ' ' + count.Queued + ' more are sent in the next few minutes.' : '');
}

// ------------------------------------------------------------ reading and writing the sheet

/** The TaskFlow column's position, found by its heading; made at the right when asked. */
function statusColumn(sheet, make) {
  var last = sheet.getLastColumn();
  var head = sheet.getRange(1, 1, 1, last).getValues()[0];
  for (var i = 0; i < head.length; i += 1) if (String(head[i]).trim() === COLUMN) return i + 1;
  if (!make) throw new Error('The "TaskFlow" column is missing from "' + sheet.getName() + '". Undo its removal, or unlink the tab and link it again.');
  if (last >= sheet.getMaxColumns()) sheet.insertColumnAfter(last);
  sheet.getRange(1, last + 1).setValue(COLUMN);
  return last + 1;
}

/** The headings and some rows, without the TaskFlow column. Every cell is text; a date is written in TaskFlow's time zone. */
function readTab(sheet, from, count) {
  var width = sheet.getLastColumn();
  var head = sheet.getRange(1, 1, 1, width).getValues()[0].map(cellText);
  var at = -1;
  head.forEach(function (h, i) { if (at < 0 && h === COLUMN) at = i; });
  var notStatus = function (v, i) { return i !== at; };
  var zone = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  var rows = !count ? [] : sheet.getRange(from, 1, count, width).getValues().map(function (cells, i) {
    return {
      row: from + i,
      status: at < 0 ? '' : cellText(cells[at]),
      values: cells.map(cellText).filter(notStatus),
      dates: cells.map(function (v) { return isDate(v) ? Utilities.formatDate(v, zone, 'yyyy-MM-dd') : ''; }).filter(notStatus),
    };
  });
  return { header: head.filter(notStatus), rows: rows };
}

function isDate(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

function cellText(v) {
  if (isDate(v)) return Utilities.formatDate(v, TASKFLOW.zone, 'yyyy-MM-dd HH:mm:ss');
  return String(v === null || v === undefined ? '' : v).trim().slice(0, 2000);
}

function readStatuses(sheet) {
  return sheet.getRange(2, statusColumn(sheet), sheet.getLastRow() - 1, 1).getValues().map(function (r) { return cellText(r[0]); });
}

/** Writes { row: text } into the TaskFlow column, neighbouring rows together. */
function writeStatuses(sheet, texts) {
  var rows = Object.keys(texts).map(Number).sort(function (a, b) { return a - b; });
  if (!rows.length) return;
  var column = statusColumn(sheet);
  for (var i = 0; i < rows.length;) {
    var n = 1;
    while (rows[i + n] === rows[i] + n) n += 1;
    sheet.getRange(rows[i], column, n, 1).setValues(rows.slice(i, i + n).map(function (r) { return [texts[r]]; }));
    i += n;
  }
}

/** Changes the status of every row that holds something; "to" gives the new text, or null to leave it. */
function changeStatus(sheet, to) {
  if (sheet.getLastRow() < 2) return;
  var texts = {};
  readTab(sheet, 2, sheet.getLastRow() - 1).rows.forEach(function (r) {
    var text = r.values.join('') === '' ? null : to(r.status);
    if (text !== null) texts[r.row] = text;
  });
  writeStatuses(sheet, texts);
}

function countOf(sheet, test) {
  if (sheet.getLastRow() < 2) return 0;
  return readTab(sheet, 2, sheet.getLastRow() - 1).rows.filter(function (r) { return r.values.join('') !== '' && test(r.status); }).length;
}

// ------------------------------------------------------------ TaskFlow

/** One run at a time. A run that cannot start leaves its rows for the next check. */
function locked(run) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) return false;
  try {
    var result = run();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function post(path, body) {
  var res = UrlFetchApp.fetch(TASKFLOW.url + path, {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + TASKFLOW.key },
    payload: JSON.stringify(body), muteHttpExceptions: true,
  });
  var answer;
  try { answer = JSON.parse(res.getContentText()); } catch (err) { answer = {}; }
  if (res.getResponseCode() === 200) return answer;
  if (res.getResponseCode() === 401) throw new Error('TaskFlow does not accept this sheet’s key any more. Create a new link in TaskFlow > Sales CRM > Settings > Google Sheets.');
  throw new Error('TaskFlow: ' + (answer.error || 'no answer (' + res.getResponseCode() + ')') + '. Rows not sent yet are sent at the next check.');
}
`;

/** The script to paste, for one sheet's key. */
export const sheetScript = ({ key, timeZone, url = `${config.publicUrl}${config.apiPrefix}/s/sheet` }) =>
  // a function, so a "$" in a value is never read as a pattern
  SCRIPT.replace('__SETTINGS__', () => JSON.stringify({ url, key, zone: timeZone }, null, 2));
