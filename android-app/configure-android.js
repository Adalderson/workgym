const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const androidDir = path.join(__dirname, 'android');
const appDir = path.join(androidDir, 'app');

if (!fs.existsSync(appDir)) {
  throw new Error('android/app directory not found. Run "npx cap add android" first.');
}

// Detect version from env or index.html WG_VERSION
let versionName = (process.env.APP_VERSION_NAME || '').replace(/^v/, '').trim();
if (!versionName) {
  const idx = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const m = idx.match(/const\s+WG_VERSION\s*=\s*['"]v?([0-9]+\.[0-9]+\.[0-9]+)['"]/);
  versionName = m ? m[1] : '6.0.0';
}

let versionCode = parseInt(process.env.APP_VERSION_CODE || '', 10);
if (!Number.isFinite(versionCode) || versionCode <= 0) {
  const parts = versionName.split('.').map(n => parseInt(n, 10) || 0);
  versionCode = (parts[0] || 6) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
}

console.log('[configure-android] Setting versionName=' + versionName + ', versionCode=' + versionCode);

// 1. Patch AndroidManifest.xml (ensure INTERNET and VIBRATE permissions)
const manifestPath = path.join(appDir, 'src', 'main', 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');

const permissions = [
  'android.permission.INTERNET',
  'android.permission.VIBRATE'
];
for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '</manifest>',
      '    <uses-permission android:name="' + perm + '" />\n</manifest>'
    );
    console.log('[configure-android] Added permission ' + perm);
  }
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

// 2. Patch android/app/build.gradle (versionCode, versionName, release signingConfig)
const gradlePath = path.join(appDir, 'build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');

gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode ' + versionCode);
gradle = gradle.replace(/versionName\s+"[^"]*"/, 'versionName "' + versionName + '"');

const signingBlock = [
  '    signingConfigs {',
  '        release {',
  '            if (System.getenv("ANDROID_KEYSTORE_PATH")) {',
  '                storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))',
  '                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")',
  '                keyAlias System.getenv("ANDROID_KEY_ALIAS")',
  '                keyPassword System.getenv("ANDROID_KEY_PASSWORD")',
  '            }',
  '        }',
  '    }',
  '    buildTypes {'
].join('\n');

if (!gradle.includes('signingConfigs {')) {
  if (!gradle.includes('    buildTypes {')) {
    throw new Error('Could not find buildTypes block in android/app/build.gradle');
  }
  gradle = gradle.replace('    buildTypes {', signingBlock);
}

const releaseSigningSnippet = [
  'buildTypes {',
  '        release {',
  '            if (System.getenv("ANDROID_KEYSTORE_PATH")) {',
  '                signingConfig signingConfigs.release',
  '            }'
].join('\n');

if (!gradle.includes('signingConfig signingConfigs.release')) {
  const re = /buildTypes\s*\{\s*release\s*\{/;
  if (!re.test(gradle)) {
    throw new Error('Could not find buildTypes { release { block in android/app/build.gradle');
  }
  gradle = gradle.replace(re, releaseSigningSnippet);
}

fs.writeFileSync(gradlePath, gradle, 'utf8');
console.log('[configure-android] Patched android/app/build.gradle cleanly.');

// 3. Patch adaptive icon background color to match Work Gym dark theme (#0f1419)
const icBgPath = path.join(appDir, 'src', 'main', 'res', 'values', 'ic_launcher_background.xml');
if (fs.existsSync(icBgPath)) {
  const icBg = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0f1419</color>\n</resources>\n';
  fs.writeFileSync(icBgPath, icBg, 'utf8');
  console.log('[configure-android] Updated ic_launcher_background.xml to #0f1419.');
}
