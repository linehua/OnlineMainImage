const path = require('path');
const fs = require('fs').promises;

let rootDir = path.resolve(__dirname);
if (rootDir.includes('.asar')) rootDir = rootDir.replace(/app\.asar[\\/]?/, 'app.asar.unpacked/');

const PRESETS_FILE = path.join(rootDir, 'title-presets.json');
const BATCH_PRESETS_FILE = path.join(rootDir, 'batch-presets.json');

async function loadPresets() {
  try {
    const raw = await fs.readFile(PRESETS_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

async function savePresets(presets) {
  await fs.writeFile(PRESETS_FILE, JSON.stringify(presets, null, 2), 'utf8');
}

async function loadBatchPresets() {
  try {
    const raw = await fs.readFile(BATCH_PRESETS_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return { replace: [], delete: [] };
  }
}

async function saveBatchPresets(presets) {
  await fs.writeFile(BATCH_PRESETS_FILE, JSON.stringify(presets, null, 2), 'utf8');
}

// ── Mapping operations ────────────────────────────────────

function buildMapping(folderPath, entries, numPrefix, numStart, titlePrefix, titleSuffix) {
  const numLen = 5;
  const prefix = numPrefix.toUpperCase().replace(/[^A-Z]/g, '');
  if (prefix.length < 1) throw new Error('编号字母前缀不能为空');

  const list = [];
  for (let i = 0; i < entries.length; i++) {
    const ext = path.extname(entries[i].oldName);
    const code = prefix + String(numStart + i).padStart(numLen, '0');
    const middle = entries[i].middle || path.basename(entries[i].oldName, ext);
    const title = titlePrefix + middle + titleSuffix;
    list.push({
      code: code,
      oldName: entries[i].oldName,
      newName: code + ext,
      middle: middle,
      title: title,
    });
  }
  return {
    folderPath: folderPath,
    numPrefix: prefix,
    numStart: numStart,
    titlePrefix: titlePrefix,
    titleSuffix: titleSuffix,
    entries: list,
  };
}

async function previewNumbering(folderPath, numPrefix, numStart, titlePrefix, titleSuffix) {
  const dir = await fs.readdir(folderPath);
  const images = dir
    .filter((f) => /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const entries = images.map((name) => ({
    oldName: name,
    middle: path.basename(name, path.extname(name)),
  }));

  return buildMapping(folderPath, entries, numPrefix, numStart, titlePrefix, titleSuffix);
}

function getMappingPath(folderPath) {
  return path.join(folderPath, 'title-mapping.json');
}

async function saveMapping(mapping) {
  const filePath = getMappingPath(mapping.folderPath);
  await fs.writeFile(filePath, JSON.stringify(mapping, null, 2), 'utf8');
}

async function loadMapping(folderPath) {
  const filePath = getMappingPath(folderPath);
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function batchReplace(mapping, find, replace) {
  if (!find) return mapping;
  for (const entry of mapping.entries) {
    entry.middle = entry.middle.split(find).join(replace);
    entry.title = mapping.titlePrefix + entry.middle + mapping.titleSuffix;
  }
  return mapping;
}

function batchDelete(mapping, substr) {
  if (!substr) return mapping;
  for (const entry of mapping.entries) {
    entry.middle = entry.middle.split(substr).join('');
    entry.title = mapping.titlePrefix + entry.middle + mapping.titleSuffix;
  }
  return mapping;
}

function updateEntry(mapping, code, middle) {
  const entry = mapping.entries.find((e) => e.code === code);
  if (entry) {
    entry.middle = middle;
    entry.title = mapping.titlePrefix + middle + mapping.titleSuffix;
  }
  return mapping;
}

function validateLengths(mapping) {
  const issues = [];
  for (const entry of mapping.entries) {
    const bytes = Buffer.byteLength(entry.title, 'utf8');
    if (bytes > 250) {
      issues.push({ code: entry.code, title: entry.title, bytes: bytes });
    }
  }
  return { total: mapping.entries.length, issues: issues };
}

async function finalSave(mapping) {
  const folderPath = mapping.folderPath;

  // 1. Rename files on disk
  for (const entry of mapping.entries) {
    const oldPath = path.join(folderPath, entry.oldName);
    const newPath = path.join(folderPath, entry.newName);
    try { await fs.access(newPath); } catch { await fs.rename(oldPath, newPath); }
  }

  // 2. Save CSV table
  const header = '﻿编号,标题';
  const rows = mapping.entries.map(e =>
    `"${e.code}","${e.title.replace(/"/g,'""')}"`
  );
  await fs.writeFile(path.join(folderPath, 'title-mapping.csv'), header + '\n' + rows.join('\n'), 'utf8');

  // 3. Remove JSON mapping file
  try { await fs.unlink(getMappingPath(folderPath)); } catch (e) {}

  return { success: true, total: mapping.entries.length };
}

module.exports = {
  loadPresets, savePresets,
  loadBatchPresets, saveBatchPresets,
  previewNumbering, saveMapping, loadMapping,
  batchReplace, batchDelete, updateEntry,
  validateLengths, finalSave,
};
