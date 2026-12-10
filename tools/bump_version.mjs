// Keeps the two places that carry the product version in step.
//
//   node tools/bump_version.mjs            # show the current version
//   node tools/bump_version.mjs --next     # 0.3.0-beta.10 -> 0.3.0-beta.11
//   node tools/bump_version.mjs 0.4.0-beta.1
//   node tools/bump_version.mjs --check    # exit 1 if the two files disagree
//
// electron/package.json names the installer and drives electron-builder;
// app_version.py is what the backend reports in /api/health. A release where
// they differ ships an installer whose version string contradicts the app inside
// it, and the beta updater only trusts the tag, so nobody notices until a user
// reports the wrong version.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The installer naming contract in tools/build_beta_release.mjs only accepts
// X.Y.Z-beta.N, so a version this script writes must fit that shape.
const BETA_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.([1-9]\d*)$/;

export function root() {
  return process.env.SOMNUS_VERSION_ROOT || join(fileURLToPath(new URL('.', import.meta.url)), '..');
}

export function files(base = root()) {
  return {
    packageJson: join(base, 'electron/package.json'),
    appVersion: join(base, 'app_version.py'),
  };
}

export function parseBetaVersion(value) {
  const match = typeof value === 'string' && BETA_VERSION.exec(value);
  return match ? match.slice(1).map(Number) : null;
}

export function nextBetaVersion(value) {
  const parts = parseBetaVersion(value);
  if (!parts) {
    throw new Error(`Cannot increment "${value}": expected X.Y.Z-beta.N`);
  }
  const [major, minor, patch, beta] = parts;
  return `${major}.${minor}.${patch}-beta.${beta + 1}`;
}

export async function readVersions(base = root()) {
  const target = files(base);
  const manifest = JSON.parse(await readFile(target.packageJson, 'utf8'));
  const source = await readFile(target.appVersion, 'utf8');
  const match = /^APP_VERSION = '([^']*)'$/m.exec(source);
  if (!match) {
    throw new Error(`Cannot find APP_VERSION in ${target.appVersion}`);
  }
  return { packageJson: manifest.version, appVersion: match[1] };
}

export async function writeVersions(version, base = root()) {
  if (!parseBetaVersion(version)) {
    throw new Error(`Refusing "${version}": expected X.Y.Z-beta.N so the installer name stays valid`);
  }
  const target = files(base);

  const manifestText = await readFile(target.packageJson, 'utf8');
  const manifestPatched = manifestText.replace(
    /^(\s*"version"\s*:\s*")[^"]*(")/m,
    (_, before, after) => `${before}${version}${after}`,
  );
  if (manifestPatched === manifestText && !manifestText.includes(`"version": "${version}"`)) {
    throw new Error(`Cannot find a version field in ${target.packageJson}`);
  }

  const sourceText = await readFile(target.appVersion, 'utf8');
  const sourcePatched = sourceText.replace(/^APP_VERSION = '[^']*'$/m, `APP_VERSION = '${version}'`);
  if (sourcePatched === sourceText && !sourceText.includes(`APP_VERSION = '${version}'`)) {
    throw new Error(`Cannot find APP_VERSION in ${target.appVersion}`);
  }

  await writeFile(target.packageJson, manifestPatched);
  await writeFile(target.appVersion, sourcePatched);

  // Re-read instead of trusting the writes: a silent partial update is exactly
  // the drift this tool exists to prevent.
  const settled = await readVersions(base);
  if (settled.packageJson !== version || settled.appVersion !== version) {
    throw new Error(
      `Version did not settle: package.json=${settled.packageJson} app_version.py=${settled.appVersion}`,
    );
  }
  return settled;
}

function report(versions) {
  const agreed = versions.packageJson === versions.appVersion;
  console.log(`electron/package.json  ${versions.packageJson}`);
  console.log(`app_version.py         ${versions.appVersion}`);
  return agreed;
}

async function main(argv) {
  const [first] = argv;

  if (!first) {
    const versions = await readVersions();
    if (!report(versions)) {
      console.error('Version files disagree; run with an explicit version to fix.');
      return 1;
    }
    console.log('Usage: node tools/bump_version.mjs --next | <X.Y.Z-beta.N> | --check');
    return 0;
  }

  if (first === '--check') {
    const versions = await readVersions();
    if (!report(versions)) {
      console.error('Version files disagree.');
      return 1;
    }
    if (!parseBetaVersion(versions.packageJson)) {
      console.error(`Unsupported version shape: ${versions.packageJson}`);
      return 1;
    }
    console.log('Versions agree.');
    return 0;
  }

  const current = await readVersions();
  if (current.packageJson !== current.appVersion) {
    console.error(
      `Refusing to bump while the files disagree: package.json=${current.packageJson} app_version.py=${current.appVersion}`,
    );
    return 1;
  }

  const next = first === '--next' ? nextBetaVersion(current.packageJson) : first;
  const settled = await writeVersions(next);
  report(settled);
  console.log(`Bumped to ${next}. Tag the commit as v${next} to publish.`);
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith('bump_version.mjs')) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}