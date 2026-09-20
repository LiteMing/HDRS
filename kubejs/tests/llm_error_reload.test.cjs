const fs = require('node:fs');
const path = require('node:path');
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

function recentErrors() {
  if (!fs.existsSync(errorLog)) return { boundary: null, entries: [], boundaryKnown: false };
  const errorText = fs.readFileSync(errorLog, 'utf8');
  let boundary = null;
  if (fs.existsSync(latestLog)) boundary = reloadBoundary(fs.readFileSync(latestLog, 'utf8'));
  if (boundary === null) return { boundary: null, entries: [], boundaryKnown: false };
  const entries = errorText.split(/\r?\n/).filter(Boolean).filter((line) => {
    if (boundary === null) return true;
    const match = line.match(/^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]/);
    if (!match) return true;
    // llm.log.error uses Date#toISOString() fields (UTC), while latest.log
    // carries the local +08:00 Forge timestamp.
    const timestamp = Date.parse(`${match[1].replace(' ', 'T')}Z`);
    return Number.isNaN(timestamp) || timestamp >= boundary;
  });
  return { boundary, entries, boundaryKnown: true };
}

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
  for (const entry of result.entries) console.error(entry);
  throw new Error('LLM errors were recorded after the latest script reload');
});

module.exports = { reloadBoundary, recentErrors };
