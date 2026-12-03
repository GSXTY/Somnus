# Releasing a Somnus Next beta

The production identity is `com.vvfly.somnusnext`; the existing `%APPDATA%/VVFLY/SomnusNext` profile is retained. This procedure does not use the Preview app ID, profile, launcher or updater policy. The current installer contract starts at `0.3.0-beta.10`.

## Build inputs and acceptance

Use Windows x64, Node 24, the pinned `electron/pnpm-lock.yaml` build dependencies and the product's real source-build output. The version in `electron/package.json`, the packaged ASAR and the installer must agree. The source pipeline is `desktop/dsh_next/source-build.mjs --build`; its successful `somnus-source-build.json` contains the actual `application` directory. Do not substitute a path guessed from a build log.

NSIS receives an explicit Electron version from the sanitized runtime's hash-bound `version` file. A developer's `electron/package.json` dependency cannot substitute for that runtime version; the product version remains a separate value.

The manually dispatched **Beta installer (manual, artifacts only)** workflow builds frontend, backend and the pinned source application, provisions the checked-in locked Codex/CodeBuddy runtimes, verifies their version commands, sanitizes the resulting application and invokes NSIS. It uploads artifacts only. It has no publishing permissions, release token, automatic trigger or cross-repository release step. It does not reuse a developer's local `app` directory. A failed runtime or dependency check stops the build; no placeholder installer is uploaded.

For a local build, first assemble and review the complete production runtime. A reviewed local candidate can be used, but its provenance is explicitly marked **not a clean CI build**. Do not copy `app` wholesale or publish a developer installation.

```powershell
node tools/build_beta_release.mjs preflight --output <external-stage>/preflight.json
node tools/build_beta_release.mjs stage --source <source-application> --source-report <somnus-source-build.json> --output <external-stage>/clean
node tools/build_beta_release.mjs build --staged <external-stage>/clean --output <external-stage>/artifacts
```

Alternatively, replace `--source-report` with `--candidate-receipt <reviewed-stage-receipt.json>`. That receipt must match the input ASAR and every recorded product-source hash. The input must be a complete matching runtime; a mix of old installed files and uninstalled overrides is not accepted as a release input. Use a fresh output directory for each attempt. Never stage inside the input application. Normal locations come from the external development storage policy; the bounded local fallback approved for this beta is `storage/runtime-stage/beta-release1`.

The builder copies a closed inventory: Electron plumbing, the verified ASAR and its declared unpacked files, frozen backend runtime, six declared product bundles, complete managed Node/pnpm/Python runtime payloads, required Host modules/native PTY support and the locked builtin agent code. It creates an empty shared-documents directory. It excludes `.env`, account/auth files, profiles, local databases, raw business data, logs and document contents. Filename checks and high-confidence secret lint fail with diagnostic codes, without printing matched credentials. Every copied file is hashed; staging is checked again before packaging, including rejecting extra files added after validation. Do not weaken a failed lint check to get an installer out-review the exact public dependency input first. The checked-in lint policy contains individually reviewed public dependency examples, pinned by exact ASAR or `resources/` file path, scope, SHA256 and diagnostic class. The `private-key` exceptions cover only the exact public jose PKCS#8 parser and its verified CodeBuddy bundled copies: a PEM header string is compared with input, and no key payload is embedded. Public URL examples and a compiled test-context dictionary have separate exact-file exceptions. Unknown classes, wildcard paths and malformed hashes are rejected. Any byte change removes every exception for that file; appended keys, tokens or URL credentials still fail. Provider-key and GitHub-token classes cannot be exempted. Evidence is recorded in `docs/reviews/release-public-lint-review-20261203.json`. Provenance records the allowlist hash and product checkout commit separately from the upstream commit.

Local managed dependency trees can have incomplete pnpm links. `preflight` records an actual CLI attempt. Use a normal frozen dependency install in a new owned build directory, or the clean Windows CI job; do not patch readonly installed dependencies or add module-version shims. Network failures while obtaining pinned NSIS/build tools are build failures, not successful packaging. Reproducibility here means pinned inputs, commands and full hash provenance; NSIS timestamps may prevent bit-for-bit identical installers.

## Updater and installer contract

Artifacts for version `VERSION` are:

- `Somnus-Setup-VERSION-windows-x64.exe`
- `Somnus-Setup-VERSION-windows-x64.exe.sha256`
- `Somnus-Update-VERSION-windows-x64.json`
- `release-provenance.json`

The installer must be between 1 byte and 1 GiB. The exact updater manifest is:

```json
{
  "schema_version": 1,
  "app_id": "com.vvfly.somnusnext",
  "version": "0.3.0-beta.10",
  "arch": "x64",
  "install_contract": "wait-parent-pid-v1",
  "installer": {
    "name": "Somnus-Setup-0.3.0-beta.10-windows-x64.exe",
    "size": 123,
    "sha256": "<actual lowercase SHA256>"
  }
}
```

The runtime accepts only published releases and exact assets from `GSXTY/Somnus-Releases`, verifies size/SHA256, and requires the matching installation-contract marker. The SHA sidecar and GitHub asset digest must agree when both are present. Package metadata alone never establishes authenticity. This internal beta is unsigned by user choice; Windows/SmartScreen may still require its normal confirmation. No Windows protection is disabled.

NSIS is assisted and per-user. It does not delete application data or force `/D=` to the portable folder. On an update, the application starts the installer with only `--somnus-wait-pid=<own PID>` and then follows its normal graceful shutdown. The installer's `customInit` accepts a positive decimal PID up to 2147483647, waits at most 120 seconds before touching application files and closes its process handle. A parent that already exited is allowed. Invalid arguments, access errors and timeouts stop installation; no process is killed. Manual first installation without a wait argument is supported. The `wait-parent-pid-v1` marker is emitted only by this packaging path after NSIS succeeds.

## Review and upload

Review provenance, lint results, installer size and hash, and the actual NSIS log. In an isolated Windows test environment, test fresh installation, existing Next-profile preservation, parent wait/timeout, installed launch, builtin agents and a real update. Unit tests and an unsigned installer checksum do not replace that acceptance.

An administrator with their own GitHub CLI authentication may upload a **draft prerelease** after review:

```powershell
node tools/build_beta_release.mjs publish-draft --output <external-stage>/artifacts
```

This command rechecks the installer, sidecar and manifest, and is hard-coded to `GSXTY/Somnus-Releases`. It never overwrites an existing release. It does not publish the draft. Publishing requires a separate review of the accepted installer and source commit; update checks ignore drafts. Pushing product source to GitHub is a separate operation and must not include runtime directories, `.env`, installer staging, credentials or user data.

