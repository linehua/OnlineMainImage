#!/usr/bin/env python3
"""
Fix UTF-8 encoding issues in filenames and meta.json
When files were uploaded with Chinese names, they got mangled as latin1.
This script recovers them by re-interpreting as UTF-8.
"""

import os
import json
import sys
from pathlib import Path

templates_dir = Path(__file__).parent / "templates"

def fix_filename(filename):
    """Try to recover UTF-8 filename that was mangled as latin1"""
    if not any(c in filename for c in 'æ¿§'):
        return filename, False  # Not corrupted
    
    try:
        # Interpret as latin1 bytes and decode as UTF-8
        recovered = filename.encode('latin1').decode('utf8')
        return recovered, recovered != filename
    except:
        return filename, False

def fix_template_set(set_path):
    print(f"\nProcessing {set_path.name}...")
    
    # Fix files on disk
    for entry in os.listdir(set_path):
        if entry == 'meta.json':
            continue
        
        old_path = set_path / entry
        recovered, was_fixed = fix_filename(entry)
        
        if was_fixed:
            print(f"  ✗ {entry}")
            print(f"    → {recovered}")
            new_path = set_path / recovered
            try:
                os.rename(old_path, new_path)
                print(f"    ✓ Renamed")
            except Exception as e:
                print(f"    ✗ Error: {e}")
        else:
            print(f"  ✓ {entry}")
    
    # Fix meta.json
    meta_path = set_path / 'meta.json'
    if meta_path.exists():
        try:
            with open(meta_path, 'r', encoding='utf8') as f:
                meta = json.load(f)
            
            changed = False
            for file_info in meta.get('templateFiles', []):
                old_filename = file_info['filename']
                recovered, was_fixed = fix_filename(old_filename)
                if was_fixed:
                    print(f"  Meta: {old_filename} → {recovered}")
                    file_info['filename'] = recovered
                    changed = True
            
            if changed:
                with open(meta_path, 'w', encoding='utf8') as f:
                    json.dump(meta, f, ensure_ascii=False, indent=2)
                print("  ✓ Updated meta.json")
        except Exception as e:
            print(f"  ✗ Error processing meta.json: {e}")

def main():
    if not templates_dir.exists():
        print(f"Error: {templates_dir} not found")
        sys.exit(1)
    
    for entry in os.listdir(templates_dir):
        set_path = templates_dir / entry
        if set_path.is_dir():
            fix_template_set(set_path)
    
    print("\n✓ Fix complete!")

if __name__ == '__main__':
    main()
