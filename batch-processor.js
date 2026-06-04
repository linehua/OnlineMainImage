const path = require('path');
const fs = require('fs').promises;
const sharp = require('sharp');

let rootDir = path.resolve(__dirname);
if (rootDir.includes('.asar')) rootDir = rootDir.replace(/app\.asar[\\/]?/, 'app.asar.unpacked/');
const sourceDir = path.join(rootDir, 'sourceImages');
const templatesDir = path.join(rootDir, 'templates');
const outputDir = path.join(rootDir, 'output');

// ── Helpers ────────────────────────────────────────────────

function getOrientation(w, h) {
  const ratio = w / h;
  if (ratio > 1.05) return 'horizontal';
  if (ratio < 0.95) return 'vertical';
  return 'square';
}

function getFileNameWithoutExtension(name) {
  return name.replace(/\.[^/.]+$/, '');
}

function isRectangular(placeholder) {
  const tl = placeholder.points.topLeft, tr = placeholder.points.topRight;
  const br = placeholder.points.bottomRight, bl = placeholder.points.bottomLeft;
  const topFlat = Math.abs(tl.y - tr.y) < 20 && Math.abs(bl.y - br.y) < 20;
  const leftFlat = Math.abs(tl.x - bl.x) < 20 && Math.abs(tr.x - br.x) < 20;
  return topFlat && leftFlat;
}

// ── Batch state ────────────────────────────────────────────

const batches = {};

// ── Core processing ────────────────────────────────────────

async function processImage(sourceFile, templateFiles, templateSet, baseSourceDir, baseOutputDir) {
  const sourcePath = path.join(baseSourceDir || sourceDir, sourceFile);
  const metadata = await sharp(sourcePath).metadata();
  const srcOrientation = getOrientation(metadata.width, metadata.height);

  const matching = templateFiles.filter((t) => (t.orientation || 'square') === srcOrientation);
  if (!matching.length) return { skipped: true, orientation: srcOrientation };

  const outputList = [];
  const sourceName = getFileNameWithoutExtension(sourceFile);
  const sourceOutDir = path.join(baseOutputDir || outputDir, sourceName);
  await fs.mkdir(sourceOutDir, { recursive: true });

  for (const tpl of matching) {
    const tplPath = path.join(templatesDir, templateSet, tpl.filename);
    const outPath = path.join(sourceOutDir, `${getFileNameWithoutExtension(tpl.filename)}.jpg`);

    // Ensure template is 1200x1200 (some templates may be 1500x1500)
    const tplResized = await sharp(tplPath)
      .resize(1200, 1200, { fit: 'fill', kernel: 'lanczos3' })
      .png()
      .toBuffer();

    // Use sharp compositing for maximum quality
    if (tpl.placeholders && tpl.placeholders.length > 0) {
      try {
        // Step 1: create base and composite all placeholders
        let pipeline = sharp({
          create: { width: 1200, height: 1200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
        });

        const compositeOps = [];
        for (const placeholder of tpl.placeholders) {
          // Use bounding box for all placeholders (same as frontend for approx-rectangular quads)
          const p = placeholder.points;
          const px = Math.round(Math.min(p.topLeft.x, p.bottomLeft.x));
          const py = Math.round(Math.min(p.topLeft.y, p.topRight.y));
          const pw = Math.round(Math.max(p.topRight.x, p.bottomRight.x) - px);
          const ph = Math.round(Math.max(p.bottomLeft.y, p.bottomRight.y) - py);

          if (pw <= 0 || ph <= 0) continue;

          const resized = await sharp(sourcePath)
            .resize(pw, ph, { fit: 'fill', kernel: 'lanczos3' })
            .toBuffer();

          compositeOps.push({ input: resized, top: py, left: px });
        }

        if (compositeOps.length > 0) {
          const base = await pipeline
            .composite(compositeOps)
            .flatten({ background: { r: 255, g: 255, b: 255 } })
            .png()
            .toBuffer();

          await sharp(base)
            .composite([{ input: tplResized, top: 0, left: 0 }])
            .jpeg({ quality: 95 })
            .toFile(outPath);
        } else {
          await sharp(tplResized).jpeg({ quality: 95 }).toFile(outPath);
        }
      } catch (e) {
        throw new Error(`Compositing failed for ${tpl.filename}: ${e.message}`);
      }
    } else {
      await sharp(tplResized).jpeg({ quality: 95 }).toFile(outPath);
    }

    outputList.push(path.basename(outPath));
  }

  return { skipped: false, orientation: srcOrientation, count: outputList.length };
}

async function runBatch(batchId, templateSet, allFiles, sourceFolder, outputFolder) {
  const batch = batches[batchId];
  if (!batch) return;
  batch.status = 'running';

  try {
    const metaPath = path.join(templatesDir, templateSet, 'meta.json');
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    const templateFiles = meta.templateFiles || [];

    batch.done = batch.done || 0;
    batch.skipped = batch.skipped || 0;
    batch.generated = batch.generated || 0;

    for (const file of allFiles) {
      // Check for pause or cancel
      if (batch.status === 'cancelled') return;
      if (batch.status === 'paused') {
        // Store remaining files for resume
        batch.remaining = allFiles.slice(allFiles.indexOf(file));
        batches[batchId] = batch;
        return;
      }

      batch.current = file;

      try {
        const result = await processImage(file, templateFiles, templateSet, sourceFolder, outputFolder);
        batch.results.push({ file, ...result });
        if (result.skipped) batch.skipped++;
        else batch.generated += (result.count || 0);
      } catch (err) {
        batch.errors.push({ file, error: err.message });
      }

      batch.done++;
      if (batch.done % 10 === 0) {
        batches[batchId] = batch;
      }
    }

    batch.status = 'done';
    batch.current = null;
    batch.remaining = null;
  } catch (err) {
    batch.status = 'error';
    batch.error = err.message;
  }
}

// ── Public API ─────────────────────────────────────────────

async function startBatch(templateSet, sourceFolder, outputFolder) {
  const batchId = 'batch-' + Date.now().toString(36);

  const srcDir = sourceFolder || sourceDir;
  const allFiles = (await fs.readdir(srcDir))
    .filter((f) => /\.(jpg|jpeg|png)$/i.test(f));

  batches[batchId] = {
    batchId,
    templateSet,
    sourceFolder,
    outputFolder,
    status: 'starting',
    total: allFiles.length,
    done: 0,
    skipped: 0,
    generated: 0,
    current: null,
    remaining: null,
    results: [],
    errors: [],
    error: null,
    createdAt: new Date().toISOString(),
  };

  runBatch(batchId, templateSet, allFiles, sourceFolder, outputFolder);

  return batchId;
}

function getBatchStatus(batchId) {
  const batch = batches[batchId];
  if (!batch) return null;
  return {
    batchId: batch.batchId,
    templateSet: batch.templateSet,
    status: batch.status,
    total: batch.total,
    done: batch.done,
    skipped: batch.skipped || 0,
    generated: batch.generated || 0,
    current: batch.current,
    errorCount: batch.errors.length,
    lastError: batch.errors.length ? batch.errors[batch.errors.length - 1].error : null,
    createdAt: batch.createdAt,
  };
}

function cancelBatch(batchId) {
  const batch = batches[batchId];
  if (!batch) return false;
  batch.status = 'cancelled';
  batch.remaining = null;
  return true;
}

function pauseBatch(batchId) {
  const batch = batches[batchId];
  if (!batch || batch.status !== 'running') return false;
  batch.status = 'paused';
  return true;
}

async function resumeBatch(batchId) {
  const batch = batches[batchId];
  if (!batch || batch.status !== 'paused') return false;
  if (!batch.remaining || batch.remaining.length === 0) {
    batch.status = 'done';
    return true;
  }
  // Re-read template files and continue
  const metaPath = path.join(templatesDir, batch.templateSet, 'meta.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  const templateFiles = meta.templateFiles || [];
  batch.status = 'running';
  // Continue processing in background
  runBatch(batchId, batch.templateSet, batch.remaining, batch.sourceFolder, batch.outputFolder);
  return true;
}

module.exports = { startBatch, getBatchStatus, cancelBatch, pauseBatch, resumeBatch };
