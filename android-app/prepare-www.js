const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const wwwDir = path.join(__dirname, 'www');

// Clean and recreate www/
fs.rmSync(wwwDir, { recursive: true, force: true });
fs.mkdirSync(wwwDir, { recursive: true });

// 1. Copy and adapt index.html (disable SW registration inside native Capacitor shell; root index.html untouched)
const indexSrc = path.join(repoRoot, 'index.html');
let indexHtml = fs.readFileSync(indexSrc, 'utf8');

const swRegex = /if\s*\(\s*['"]serviceWorker['"]\s*in\s*navigator\s*\)\s*\{[\s\S]*?navigator\.serviceWorker\.register\(['"]sw\.js['"]\)[\s\S]*?\}/;
if (swRegex.test(indexHtml)) {
  indexHtml = indexHtml.replace(
    swRegex,
    "// Service worker disabled inside native Capacitor APK (assets are bundled offline)."
  );
  console.log('[prepare-www] Disabled sw.js registration in www/index.html copy.');
} else {
  console.warn('[prepare-www] Note: serviceWorker registration block not matched; copied index.html as-is.');
}

fs.writeFileSync(path.join(wwwDir, 'index.html'), indexHtml, 'utf8');

// 2. Copy static root assets needed by the app
const staticFiles = ['manifest.json', 'profiles.json', 'icon-192.png', 'icon-512.png'];
for (const file of staticFiles) {
  const src = path.join(repoRoot, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(wwwDir, file));
    console.log('[prepare-www] Copied ' + file);
  } else {
    console.warn('[prepare-www] Missing optional static file: ' + file);
  }
}

// 3. Copy all plans/*.json for 100% offline plan loading
const plansSrcDir = path.join(repoRoot, 'plans');
const plansDstDir = path.join(wwwDir, 'plans');
fs.mkdirSync(plansDstDir, { recursive: true });

let planCount = 0;
if (fs.existsSync(plansSrcDir)) {
  for (const entry of fs.readdirSync(plansSrcDir).sort()) {
    if (!entry.endsWith('.json')) continue;
    fs.copyFileSync(path.join(plansSrcDir, entry), path.join(plansDstDir, entry));
    planCount++;
  }
}
console.log('[prepare-www] Copied ' + planCount + ' plan JSON files into www/plans/.');

// Sanity verification
const required = [
  'index.html',
  'profiles.json',
  'plans/gym-2026-12-17-5week-v5.json',
  'plans/sailing-2027-01-20-keytime-v1.json',
  'plans/gym-2027-02-18-5week-v1.json'
];
for (const rel of required) {
  const full = path.join(wwwDir, rel);
  if (!fs.existsSync(full)) {
    throw new Error('[prepare-www] Required bundled file missing: ' + rel);
  }
}
console.log('[prepare-www] Verification passed.');
