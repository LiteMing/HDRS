const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');

const packRoot = path.resolve(__dirname, '../..');
const latestLog = path.join(packRoot, 'logs', 'latest.log');
const errorLog = path.join(packRoot, 'logs', 'kubejs', 'llm.log.error');

function reloadBoundary(text) {
  const lines = text.split(/\r?\n/);
  let boundary = null;
  for (const line of lines) {
    if (!/KubeJS script reload detected|Server resource reload complete/.test(line)) continue;
    const match = line.match(/\[(\d{1,2})(\d{1,2})月(\d{4}) (\d{2}:\d{2}:\d{2}\.\d{3})\]/);
    if (!match) continue;
    const [, day, month, year, clock] = match;
    const parsed = Date.parse(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${clock}+08:00`);
    if (!Number.isNaN(parsed)) boundary = parsed;
  }
  return boundary;
}

function parseErrorEntries(text) {
  const source = String(text || '').trim();
  if (!source) return [];
  try {
    const parsed = JSON.parse(source);
    const entries = Array.isArray(parsed) ? parsed : parsed && parsed.entries;
    if (Array.isArray(entries)) return entries.filter((entry) => entry && typeof entry === 'object');
  } catch {
    // Older versions wrote one human-readable entry per line.
  }
  return source.split(/\r?\n/).filter(Boolean);
}

function entryTimestamp(entry) {
  if (typeof entry !== 'object' || entry === null) return null;
  const value = entry.timestamp || entry.time || entry.createdAt;
  if (!value) return null;
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

function recentErrors() {
  if (!fs.existsSync(errorLog)) return { boundary: null, entries: [], boundaryKnown: false };
  const errorText = fs.readFileSync(errorLog, 'utf8');
  let boundary = null;
  if (fs.existsSync(latestLog)) boundary = reloadBoundary(fs.readFileSync(latestLog, 'utf8'));
  if (boundary === null) return { boundary: null, entries: [], boundaryKnown: false };
  const entries = parseErrorEntries(errorText).filter((entry) => {
    const timestamp = entryTimestamp(entry);
    if (timestamp !== null) return timestamp >= boundary;
    if (typeof entry !== 'string') return true;
    const match = entry.match(/^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]/);
    if (!match) return true;
    // Legacy lines had no timezone; they were emitted from the server logger
    // in the same UTC-normalized format used by the old checker.
    const legacyTimestamp = Date.parse(`${match[1].replace(' ', 'T')}Z`);
    return Number.isNaN(legacyTimestamp) || legacyTimestamp >= boundary;
  });
  return { boundary, entries, boundaryKnown: true };
}

test('parses both bounded JSON and legacy line error logs', () => {
  const jsonEntries = parseErrorEntries(JSON.stringify({ schemaVersion: '1', entries: [
    { timestamp: '2026-09-20T10:00:00.000Z', tag: 'TEST', message: 'json', error: '' }
  ] }));
  assert.equal(jsonEntries.length, 1);
  assert.equal(jsonEntries[0].message, 'json');
  assert.equal(parseErrorEntries('[2026-09-20 10:00:00] [TEST] legacy').length, 1);
});

test('reports LLM errors since the latest KubeJS reload', () => {
  const result = recentErrors();
  if (!fs.existsSync(errorLog)) {
    console.log('[llm.log.error] 本次 reload 后没有专用 LLM 错误日志（文件尚不存在）。');
    return;
  }
  if (!result.boundaryKnown) {
    console.log('[llm.log.error] 找不到最近一次 KubeJS reload 边界，已跳过历史错误，避免误报。');
    return;
  }
  console.log(`[llm.log.error] latest reload boundary: ${result.boundary === null ? 'unknown' : new Date(result.boundary).toISOString()}`);
  if (!result.entries.length) {
    console.log('[llm.log.error] 本次 reload 后没有错误。');
    return;
  }
  console.error(`[llm.log.error] 本次 reload 后发现 ${result.entries.length} 条错误：`);
  for (const entry of result.entries) {
    console.error(typeof entry === 'string' ? entry : JSON.stringify(entry));
  }
  throw new Error('LLM errors were recorded after the latest script reload');
});

module.exports = { reloadBoundary, parseErrorEntries, recentErrors };
