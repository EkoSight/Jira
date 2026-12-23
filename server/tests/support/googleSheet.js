/**
 * A stand-in for the parts of Google Sheets the linking script uses, run in a
 * worker: Apps Script calls out and waits for the answer, so the worker waits
 * while the test's own server answers in the main thread.
 */
import vm from 'node:vm';
import { Worker, isMainThread, parentPort, receiveMessageOnPort, workerData } from 'node:worker_threads';

/** Opens a sheet with a script in it. `run(name, ...args)` calls one of the script's functions. */
export function openSheet({ script, grid, zone = 'Asia/Kolkata' }) {
  const wake = new SharedArrayBuffer(4);
  const worker = new Worker(new URL(import.meta.url), { workerData: { script, grid, zone, wake } });
  const sheet = { requests: [], down: false, whileSending: null };
  const waiting = [];
  worker.on('message', async (m) => {
    if (m.kind === 'done') { waiting.shift()(m); return; }
    sheet.requests.push(JSON.parse(m.options.payload));
    let answer;
    if (sheet.down) answer = { error: 'Address unavailable' };
    else {
      const res = await fetch(m.url, { method: 'POST', headers: { ...m.options.headers, 'content-type': m.options.contentType }, body: m.options.payload });
      answer = { status: res.status, text: await res.text() };
    }
    worker.postMessage({ kind: 'answer', answer, edit: sheet.whileSending });
    sheet.whileSending = null;
    Atomics.store(new Int32Array(wake), 0, 1);
    Atomics.notify(new Int32Array(wake), 0);
  });
  const ask = (message) => new Promise((resolve) => { waiting.push(resolve); worker.postMessage(message); });
  sheet.run = async (name, ...args) => {
    const m = await ask({ kind: 'run', name, args });
    if (m.error) throw new Error(m.error);
    return m;
  };
  /** Changes cells as a person would: { 'row,column': value }, both counted from 1. */
  sheet.edit = (cells) => ask({ kind: 'edit', cells });
  sheet.sort = (column) => ask({ kind: 'sort', column });
  sheet.close = () => worker.terminate();
  return sheet;
}

function inWorker() {
  const { script, grid, zone, wake } = workerData;
  const flag = new Int32Array(wake);
  let alerts = [];
  let calls = 0; // reads and writes, each a trip to Google's servers in real life
  let triggers = [];
  const properties = {};
  const blank = (v) => v === '' || v === null || v === undefined;

  const range = (row, column, rows = 1, columns = 1) => {
    if (row < 1 || column < 1 || rows < 1 || columns < 1) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    return {
      getRow: () => row,
      getSheet: () => tab,
      getValues: () => { calls += 1; return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (__, c) => grid[row - 1 + r]?.[column - 1 + c] ?? '')); },
      setValues: (values) => {
        calls += 1;
        if (values.length !== rows || values.some((v) => v.length !== columns)) throw new Error('The number of rows or columns in the data does not match the range.');
        values.forEach((line, r) => line.forEach((v, c) => { (grid[row - 1 + r] ||= [])[column - 1 + c] = v; }));
      },
      setValue: (v) => { calls += 1; (grid[row - 1] ||= [])[column - 1] = v; },
    };
  };
  const tab = {
    getSheetId: () => 77,
    getName: () => 'Form Responses 1',
    getLastRow: () => grid.reduce((n, r, i) => (r?.some((v) => !blank(v)) ? i + 1 : n), 0),
    getLastColumn: () => Math.max(0, ...grid.map((r) => (r || []).reduce((n, v, i) => (blank(v) ? n : i + 1), 0))),
    getMaxColumns: () => 26,
    insertColumnAfter: () => {},
    getRange: range,
  };
  const book = { getSheets: () => [tab], getSpreadsheetTimeZone: () => zone, toast: (t) => alerts.push(t) };
  const ui = {
    alert: (...a) => { alerts.push(a.length > 1 ? a[1] : a[0]); return 'OK'; },
    ButtonSet: { OK_CANCEL: 'OK_CANCEL' }, Button: { OK: 'OK' },
    showModalDialog: (html) => alerts.push(html.content),
  };
  const trigger = (name) => {
    const t = { getHandlerFunction: () => name };
    const make = (kind) => ({ create: () => { t.kind = kind; triggers.push(t); } });
    return { forSpreadsheet: () => ({ onFormSubmit: () => make('form') }), timeBased: () => ({ everyMinutes: (n) => make(`every ${n}`) }) };
  };
  const context = vm.createContext({
    SpreadsheetApp: { getUi: () => ui, getActive: () => book, getActiveSheet: () => tab, flush: () => {} },
    PropertiesService: { getDocumentProperties: () => ({ getProperty: (k) => properties[k] ?? null, setProperty: (k, v) => { properties[k] = v; } }) },
    ScriptApp: { newTrigger: trigger, getProjectTriggers: () => [...triggers], deleteTrigger: (t) => { triggers = triggers.filter((x) => x !== t); } },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    HtmlService: { createHtmlOutput: (content) => ({ content, setWidth() { return this; }, setHeight() { return this; } }) },
    Utilities: {
      sleep: () => {},
      formatDate: (d, timeZone, pattern) => {
        const text = d.toLocaleString('sv-SE', { timeZone });
        return pattern === 'yyyy-MM-dd' ? text.slice(0, 10) : text;
      },
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        Atomics.store(flag, 0, 0);
        parentPort.postMessage({ kind: 'fetch', url, options });
        Atomics.wait(flag, 0, 0);
        let got;
        while (!got) got = receiveMessageOnPort(parentPort);
        const { answer, edit } = got.message;
        for (const [at, v] of Object.entries(edit || {})) { const [r, c] = at.split(',').map(Number); range(r, c).setValue(v); }
        if (answer.error) throw new Error(answer.error);
        return { getResponseCode: () => answer.status, getContentText: () => answer.text };
      },
    },
  });
  vm.runInContext(script, context);

  parentPort.on('message', (m) => {
    alerts = [];
    calls = 0;
    let result;
    let error;
    try {
      if (m.kind === 'edit') for (const [at, v] of Object.entries(m.cells)) { const [r, c] = at.split(',').map(Number); range(r, c).setValue(v); }
      if (m.kind === 'sort') grid.splice(1, grid.length - 1, ...grid.slice(1).sort((a, b) => String(a[m.column - 1]).localeCompare(String(b[m.column - 1]))));
      if (m.kind === 'run') result = context[m.name](...(m.name === 'formSubmitted' ? [{ range: range(m.args[0], 1) }] : m.args));
    } catch (err) { error = err.message; }
    parentPort.postMessage({
      kind: 'done', error, alerts, calls, result: result === undefined ? undefined : JSON.parse(JSON.stringify(result)), triggers: triggers.map((t) => t.kind),
      grid: JSON.parse(JSON.stringify(grid)),
    });
  });
}

if (!isMainThread && workerData?.script) inWorker();
