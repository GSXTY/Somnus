"""Source-only CI checks. Never build, stage, package, or publish the application."""
import argparse
import ast
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PYTHON_FOLDERS = (
    'agent_core', 'ai_assistant', 'data_gateway', 'deep_analysis', 'deploy', 'desktop', 'dot_relay',
    'mcp_connectors', 'plugins', 'server', 'tests', 'tools',
)


def run(*args):
    print('+ ' + ' '.join(map(str, args)), flush=True)
    subprocess.run(args, cwd=ROOT, check=True, env=dict(os.environ, PYTHONDONTWRITEBYTECODE='1'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--native', action='store_true', help='Also test against the verified, pinned local upstream ASAR.')
    args = parser.parse_args()
    files = list(ROOT.glob('*.py'))
    for folder in PYTHON_FOLDERS:
        for directory, folders, names in os.walk(ROOT / folder, followlinks=False):
            folders[:] = [name for name in folders if name not in ('node_modules', '__pycache__', 'runs', 'docker_runs', 'local_output_check')
                          and not (Path(directory) / name).is_symlink()]
            files.extend(Path(directory) / name for name in names if name.endswith('.py'))
    for file in files:
        ast.parse(file.read_text(encoding='utf-8-sig'), filename=str(file))
    print(f'Python syntax: {len(files)} source files', flush=True)
    run(sys.executable, '-B', 'tools/check_source_layout.py')
    run(sys.executable, '-B', 'tools/prepare_dsh_source.py', '--check')
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_storage_paths', 'tests.test_dsh_source', 'tests.test_backend_build_receipt', 'tests.test_business_defaults', 'tests.test_business_connection', 'tests.test_deployment_sources', 'tests.test_source_layout')
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_detection_mcp', 'tests.test_decision_evidence', 'tests.test_expert_rhythm')
    # Feedback workflow regressions use temporary synthetic accounts/storage.
    # Keep the lifecycle audit in a separate process from the legacy fixtures.
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_effective_retraction_independent',
        'tests.test_manual_delete_independent', 'tests.test_feedback_return_queue_independent',
        'tests.test_manual_feedback_workflow_acceptance')
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_feedback_operation_mcp', 'tests.test_feedback_formal_compat', 'tools.test_feedback_test_overlay')
    run(sys.executable, '-B', 'deploy/gateway-linux/feedback-operations-v1/test_package.py')
    run(sys.executable, '-B', 'tests/test_translation_batch.py')
    run('node', '--test', 'electron/feedback-mcp-registration.test.cjs', 'electron/dsh-next-host-adapter.test.cjs', 'electron/acp-dsh-web-model.test.cjs')
    # User context tests construct SQL fixtures; no live gateway/profile is accessed.
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_feedback_user_context_independent',
        'tests.test_feedback_user_context_edges_independent')
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_feedback_lifecycle_independent',
        'tests.test_manual_source_audit_independent')
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_account_password_policy',
        'tests.test_account_password_policy_desktop')
    run(sys.executable, '-B', '-m', 'unittest', 'tests.test_dashboard_ranges',
        'tests.test_dashboard_product_semantics', 'tests.test_operations_overview',
        'tests.test_account_dashboard_routing', 'tests.test_gateway_account_dashboard')
    run('node', '--test', 'electron/dsh-config-bridge.test.cjs', 'electron/desktop-tray.test.cjs',
        'desktop/dsh_next/host/native-api-bridge.test.mjs', 'desktop/dsh_next/host/desktop-login.test.mjs',
        'desktop/dsh_next/host/internal-beta-updater.test.mjs', 'desktop/dsh_next/host/task-notifications.test.mjs',
        'desktop/dsh_next/host/native-host-cookies.test.mjs')
    run('node', '--test', 'desktop/dsh_next/client/task-windows-only.test.mjs')
    run('node', '--test', 'desktop/dsh_next/source-build.test.mjs', 'desktop/dsh_next/source-overlay.test.mjs')
    run('node', '--test', 'tools/bump_version.test.mjs')
    run('node', '--test', 'tools/build/account-center-patch.test.mjs')
    run(sys.executable, '-B', 'tools/build/test_account_center_install.py')
    # The two version sources must agree in the tree, not only after a bump.
    run('node', 'tools/bump_version.mjs', '--check')
    run('node', '--test', 'plugins-ui/somnus-feedback/plugin.test.mjs')
    run('node', '--test', 'plugins-ui/somnus-home/homeExpansion.test.mjs', 'plugins-ui/somnus-home/homePhaseOne.test.mjs')
    tsc = 'page_design/frontend/node_modules/typescript/bin/tsc'
    run('node', tsc, '--noEmit', '--project', 'page_design/frontend/tsconfig.json')
    run('node', tsc, '--noEmit', '--project', 'desktop/dsh_next/client/tsconfig.native-ui.json')
    tests = sorted((ROOT / 'page_design/frontend/tests').glob('*.test.mjs'))
    run('node', '--test', *[str(path.relative_to(ROOT)) for path in tests])
    if args.native:
        # Fail if the archive is absent or different; do not silently skip native validation.
        import hashlib
        import json
        upstream = ROOT / 'desktop/dsh_next/upstream'
        expected = json.loads((upstream / 'manifest.json').read_text(encoding='utf-8'))['sha256']
        with (upstream / 'app.asar').open('rb') as stream:
            actual = hashlib.file_digest(stream, 'sha256').hexdigest()
        if actual != expected:
            raise RuntimeError('Upstream ASAR checksum does not match the pinned manifest')
        run('node', '--test', 'desktop/dsh_next/client/native-ui.test.mjs')
    print('Source checks passed. No application build or package was produced.', flush=True)


if __name__ == '__main__':
    main()
