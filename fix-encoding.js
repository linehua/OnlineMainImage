#!/usr/bin/env node
/**
 * Diagnose and fix UTF-8 encoding issues
 * This script analyzes the actual filename bytes and recovers them.
 */

const fs = require('fs').promises;
const path = require('path');

const rootDir = path.resolve(__dirname);
const templatesDir = path.join(rootDir, 'templates');

async function fixTemplateSet(templateSetPath) {
  console.log(`\nProcessing ${templateSetPath}...`);

  // Read actual files and their byte patterns
  const entries = await fs.readdir(templateSetPath);
  console.log(`Found ${entries.length} entries`);

  for (const entry of entries) {
    if (entry === 'meta.json') continue;

    // Check if this looks like a corrupted UTF-8 filename
    const hasMangled = entry.includes('æ') || entry.includes('¿') || entry.includes('§');
    if (!hasMangled) {
      console.log(`  ✓ ${entry} (looks OK)`);
      continue;
    }

    console.log(`  ✗ ${entry} (looks corrupted)`);

    // Try to recover: assume it's UTF-8 bytes interpreted as latin1
    try {
      const recovered = Buffer.from(entry, 'latin1').toString('utf8');
      console.log(`    Recovered: ${recovered}`);

      const oldPath = path.join(templateSetPath, entry);
      const newPath = path.join(templateSetPath, recovered);

      // Check if new path would be valid
      if (recovered !== entry) {
        try {
          await fs.rename(oldPath, newPath);
          console.log(`    ✓ Renamed successfully`);
        } catch (err) {
          console.log(`    ✗ Rename failed: ${err.message}`);
        }
      }
    } catch (e) {
      console.log(`    ✗ Recovery failed: ${e.message}`);
    }
  }

  // Now fix meta.json
  const metaPath = path.join(templateSetPath, 'meta.json');
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const meta = JSON.parse(raw);
    console.log(`\nMeta.json has ${meta.templateFiles?.length || 0} files`);

    let changed = false;
    for (const file of meta.templateFiles || []) {
      if (file.filename.includes('æ') || file.filename.includes('¿')) {
        const recovered = Buffer.from(file.filename, 'latin1').toString('utf8');
        if (recovered !== file.filename) {
          console.log(`  Fixed: ${file.filename} -> ${recovered}`);
          file.filename = recovered;
          changed = true;
        }
      }
    }

    if (changed) {
      await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
      console.log('Updated meta.json');
    }
  } catch (err) {
    console.error(`Error processing meta.json: ${err.message}`);
  }
}

async function main() {
  try {
    const sets = await fs.readdir(templatesDir, { withFileTypes: true });
    for (const set of sets) {
      if (set.isDirectory()) {
        await fixTemplateSet(path.join(templatesDir, set.name));
      }
    }
    console.log('\nFix complete!');
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
