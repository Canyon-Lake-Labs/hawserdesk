#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Build a Tauri updater latest.json manifest from downloaded release artifacts.
// Usage:
//   node scripts/generate-update-manifest.mjs \
//     --version 0.1.1 --base-url https://github.com/Canyon-Lake-Labs/hawserdesk/releases/download/v0.1.1 \
//     --artifacts /tmp/release --out website/updates/latest.json --notes "Release notes"
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const version = arg('version');
const baseUrl = arg('base-url').replace(/\/+$/, '');
const artifactsDir = arg('artifacts');
const outPath = arg('out', 'website/updates/latest.json');
const notes = arg('notes', `HawserDesk ${version}`);
const pubDate = arg('date', new Date().toISOString());
if (!version || !baseUrl || !artifactsDir) {
  console.error('Missing --version, --base-url, or --artifacts');
  process.exit(2);
}

const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else files.push(p);
  }
}
walk(artifactsDir);

function findArtifact(re) {
  return files.find(f => re.test(path.basename(f)) && !f.endsWith('.sig'));
}
function signatureFor(file) {
  const sigPath = file + '.sig';
  if (!fs.existsSync(sigPath)) return null;
  return fs.readFileSync(sigPath, 'utf8').trim();
}
function platformEntry(file) {
  if (!file) return null;
  const sig = signatureFor(file);
  if (!sig) return null;
  return { signature: sig, url: `${baseUrl}/${encodeURIComponent(path.basename(file))}` };
}

const winFile = findArtifact(/x64-setup\.exe$/i);
const msiFile = findArtifact(/_en-US\.msi$/i);
const linuxFile = findArtifact(/\.AppImage$/);
const macFile = findArtifact(/\.app\.tar\.gz$/);

const platforms = {};
const win = platformEntry(winFile);
if (win) platforms['windows-x86_64'] = platforms['windows-x86_64-nsis'] = win;
// MSI installs must update with the MSI, or Windows ends up with two copies.
const msi = platformEntry(msiFile);
if (msi) platforms['windows-x86_64-msi'] = msi;
const linux = platformEntry(linuxFile);
if (linux) platforms['linux-x86_64'] = linux;
const mac = platformEntry(macFile);
if (mac) {
  platforms['darwin-aarch64'] = mac;
  platforms['darwin-x86_64'] = mac;
}

if (!Object.keys(platforms).length) {
  console.error('No signed artifacts found');
  process.exit(1);
}
const manifest = { version, notes, pub_date: pubDate, platforms };
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote ${outPath} with platforms: ${Object.keys(platforms).join(', ')}`);
