const express = require('express');
const path = require('path');
const fs = require('fs').promises;
const multer = require('multer');
const { startBatch, getBatchStatus, cancelBatch, pauseBatch, resumeBatch } = require('./batch-processor');
const { previewNumbering, saveMapping, loadMapping, batchReplace, batchDelete, updateEntry, validateLengths, finalSave, loadPresets, savePresets, loadBatchPresets, saveBatchPresets } = require('./numbering');

const app = express();
const port = process.env.PORT || 3000;

// When running inside Electron asar, resolve to the unpacked directory
let rootDir = path.resolve(__dirname);
if (rootDir.includes('.asar')) {
  // Replace asar path with unpacked path for fs operations
  rootDir = rootDir.replace(/app\.asar[\\/]?/, 'app.asar.unpacked/');
}
const templatesDir = path.join(rootDir, 'templates');
const sourceDir = path.join(rootDir, 'sourceImages');
const outputDir = path.join(rootDir, 'output');

const uploadMemory = multer({ storage: multer.memoryStorage() });
const upload = multer({ dest: path.join(rootDir, 'temp_uploads') });

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(rootDir, 'public')));
app.use('/templates', express.static(templatesDir));
app.use('/source-images', express.static(sourceDir));
app.use('/output', express.static(outputDir));

async function listFolders(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function listFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

async function readMeta(templateSet) {
  const metaPath = path.join(templatesDir, templateSet, 'meta.json');
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}

async function writeMeta(templateSet, meta) {
  const metaPath = path.join(templatesDir, templateSet, 'meta.json');
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
}

app.get('/api/templates', async (req, res) => {
  try {
    const folders = await listFolders(templatesDir);
    const items = await Promise.all(
      folders.map(async (folder) => {
        const meta = await readMeta(folder);
        return { id: folder, name: meta?.templateSetName || folder, templateCount: meta?.templateFiles?.length || 0 };
      })
    );
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/templates', async (req, res) => {
  const { id, name } = req.body;
  if (!id) return res.status(400).json({ error: 'template set id is required' });
  const setPath = path.join(templatesDir, id);
  try {
    await fs.mkdir(setPath, { recursive: false });
    const meta = { templateSetName: name || id, templateFiles: [] };
    await writeMeta(id, meta);
    res.json({ success: true, templateSet: id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/templates/:templateSet', async (req, res) => {
  const templateSet = req.params.templateSet;
  const setPath = path.join(templatesDir, templateSet);
  try {
    await fs.rm(setPath, { recursive: true, force: true });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/templates/:templateSet/files', upload.array('files'), async (req, res) => {
  const templateSet = req.params.templateSet;
  const setPath = path.join(templatesDir, templateSet);
  try {
    const meta = (await readMeta(templateSet)) || { templateSetName: templateSet, templateFiles: [] };
    for (const file of req.files) {
      let filename = file.originalname;
      // Fix UTF-8 encoding issue: try to recover double-encoded filenames.
      // When UTF-8 bytes are mistakenly interpreted as latin1, reversibly recover them.
      try {
        const recovered = Buffer.from(filename, 'latin1').toString('utf8');
        // Only use recovered name if it actually contains CJK characters,
        // avoiding false positives on already-correct ASCII/latin1 names
        if (/[一-鿿]/.test(recovered)) {
          filename = recovered;
        }
      } catch (e) {
        // Keep original if recovery fails
      }
      const target = path.join(setPath, filename);
      await fs.rename(file.path, target);
      if (!meta.templateFiles.some((item) => item.filename === filename)) {
        meta.templateFiles.push({ filename: filename, placeholders: [] });
      }
    }
    await writeMeta(templateSet, meta);
    res.json({ success: true, meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/templates/:templateSet', async (req, res) => {
  const templateSet = req.params.templateSet;
  try {
    const meta = await readMeta(templateSet);
    if (!meta) return res.status(404).json({ error: 'template set not found' });
    const files = meta.templateFiles.map((file) => ({ filename: file.filename, orientation: file.orientation || 'square', placeholders: file.placeholders || [] }));
    res.json({ ...meta, templateFiles: files });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/templates/:templateSet', async (req, res) => {
  const templateSet = req.params.templateSet;
  const payload = req.body;
  try {
    await writeMeta(templateSet, payload);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/source-images', async (req, res) => {
  try {
    const files = await listFiles(sourceDir);
    res.json(files.filter((file) => /\.(jpg|jpeg|png)$/i.test(file)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/source-images', upload.array('files'), async (req, res) => {
  try {
    const saved = [];
    for (const file of req.files) {
      let filename = file.originalname;
      try {
        const recovered = Buffer.from(filename, 'latin1').toString('utf8');
        if (/[一-鿿]/.test(recovered)) filename = recovered;
      } catch (e) {}
      const target = path.join(sourceDir, filename);
      await fs.rename(file.path, target);
      saved.push(filename);
    }
    res.json({ success: true, files: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/source-images', async (req, res) => {
  try {
    const files = await listFiles(sourceDir);
    const images = files.filter((f) => /\.(jpg|jpeg|png)$/i.test(f));
    for (const f of images) {
      await fs.unlink(path.join(sourceDir, f));
    }
    res.json({ success: true, deleted: images.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/source-images/:filename', async (req, res) => {
  try {
    const filePath = path.join(sourceDir, req.params.filename);
    await fs.unlink(filePath);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/save-output', uploadMemory.single('image'), async (req, res) => {
  const { sourceImage, outputName, outputFolder } = req.body;
  if (!sourceImage || !outputName || !req.file || !req.file.buffer) {
    return res.status(400).json({ error: 'sourceImage, outputName and image file are required' });
  }

  try {
    const sourceName = path.parse(sourceImage).name;
    const baseDir = outputFolder || outputDir;
    const outFolder = path.join(baseDir, sourceName);
    await fs.mkdir(outFolder, { recursive: true });
    const outputPath = path.join(outFolder, outputName);
    await fs.writeFile(outputPath, req.file.buffer);
    res.json({ success: true, outputPath: path.relative(rootDir, outputPath) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Batch processing ──────────────────────────────────────

app.post('/api/batch-process', async (req, res) => {
  const { templateSet, sourceFolder, outputFolder } = req.body;
  if (!templateSet) return res.status(400).json({ error: 'templateSet is required' });
  try {
    const batchId = await startBatch(templateSet, sourceFolder, outputFolder);
    const status = getBatchStatus(batchId);
    res.json({ batchId, total: status.total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/batch-status/:batchId', (req, res) => {
  const status = getBatchStatus(req.params.batchId);
  if (!status) return res.status(404).json({ error: 'batch not found' });
  res.json(status);
});

app.delete('/api/batch-status/:batchId', (req, res) => {
  const ok = cancelBatch(req.params.batchId);
  if (!ok) return res.status(404).json({ error: 'batch not found' });
  res.json({ success: true });
});

app.post('/api/batch-pause/:batchId', (req, res) => {
  const ok = pauseBatch(req.params.batchId);
  if (!ok) return res.status(400).json({ error: 'batch is not running' });
  res.json({ success: true });
});

app.post('/api/batch-resume/:batchId', async (req, res) => {
  try {
    const ok = await resumeBatch(req.params.batchId);
    if (!ok) return res.status(400).json({ error: 'batch is not paused' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Numbering & Title module ────────────────────────────────

// Extract mapping from folder (Step 1)
app.post('/api/numbering/preview', async (req, res) => {
  const { folderPath, numPrefix, numStart, titlePrefix, titleSuffix } = req.body;
  if (!folderPath) return res.status(400).json({ error: '请提供原图文件夹路径' });
  try {
    const mapping = await previewNumbering(folderPath, numPrefix || 'AB', numStart || 1, titlePrefix || '', titleSuffix || '');
    // Auto-save as backup
    await saveMapping(mapping);
    res.json(mapping);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Load saved mapping (recover after power loss)
app.post('/api/numbering/load', async (req, res) => {
  try {
    const mapping = await loadMapping(req.body.folderPath);
    res.json(mapping);
  } catch (err) {
    res.status(500).json({ error: err.message || '未找到映射文件' });
  }
});

// Save mapping (auto-backup)
app.post('/api/numbering/save', async (req, res) => {
  try {
    await saveMapping(req.body);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Batch replace in middle strings (Step 2)
app.post('/api/numbering/batch-replace', (req, res) => {
  try {
    const mapping = batchReplace(req.body.mapping, req.body.find, req.body.replace);
    res.json(mapping);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Batch delete from middle strings (Step 2)
app.post('/api/numbering/batch-delete', (req, res) => {
  try {
    const mapping = batchDelete(req.body.mapping, req.body.substr);
    res.json(mapping);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update single entry (Step 2 - inline edit)
app.post('/api/numbering/update-entry', (req, res) => {
  try {
    const mapping = updateEntry(req.body.mapping, req.body.code, req.body.middle);
    res.json(mapping);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Validate title lengths (Step 3)
app.post('/api/numbering/validate', (req, res) => {
  try {
    const result = validateLengths(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Final save: rename files + write mapping (Step 5)
app.post('/api/numbering/final-save', async (req, res) => {
  try {
    const result = await finalSave(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Presets
app.get('/api/numbering/presets', async (req, res) => {
  try {
    const presets = await loadPresets();
    res.json(presets);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/numbering/presets', async (req, res) => {
  try {
    await savePresets(req.body);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Batch presets (replace & delete patterns)
app.get('/api/numbering/batch-presets', async (req, res) => {
  try {
    const presets = await loadBatchPresets();
    res.json(presets);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/numbering/batch-presets', async (req, res) => {
  try {
    await saveBatchPresets(req.body);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

function startServer(customPort) {
  return new Promise((resolve) => {
    const srv = app.listen(customPort || port, () => {
      const actualPort = srv.address().port;
      console.log(`Server running at http://localhost:${actualPort}`);
      resolve({ server: srv, port: actualPort });
    });
  });
}

// Auto-start when run directly (node server.js), but not when required
if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
