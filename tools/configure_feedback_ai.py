"""Private AI configuration helper. No provider calls or secret command arguments."""
import argparse
import getpass
import json
import os
from pathlib import Path
import sys
import tempfile
from data_gateway.feedback_ai import FeedbackAI

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', required=True, type=Path)
    parser.add_argument('--state', type=Path)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--initialize-disabled', action='store_true')
    args = parser.parse_args(argv)
    if args.check:
        service = FeedbackAI(None, args.config, args.state)
        print('AI configuration validation: ' + ('PASS' if service.config_valid else 'FAIL'))
        return 0 if service.config_valid else 1
    target = args.config.expanduser().absolute()
    if target.exists(): parser.error('Configuration already exists; edit securely then --check. Nothing replaced.')
    if not target.parent.is_dir(): parser.error('Create a private configuration directory first.')
    if args.initialize_disabled:
        value = dict(enabled=False, active_profile=None, profiles=[])
    else:
        if not sys.stdin.isatty(): parser.error('Interactive terminal required; no keys accepted as arguments.')
        profiles = []
        while len(profiles) < 20:
            ident = input('Profile id (blank to finish): ').strip()
            if not ident: break
            profiles.append(dict(id=ident, label=input('Display label: ').strip(),
                base_url=input('HTTPS compatible base URL (include /v1 if required): ').strip(),
                model=input('Exact model id from provider documentation: ').strip(),
                api_key=getpass.getpass('API key (hidden): '),
                vision=input('Provider confirms this model accepts images? [y/N]: ').strip().lower() == 'y',
                json_mode=False, temperature=None, max_tokens=2200))
        value = dict(enabled=bool(profiles), active_profile=None, profiles=profiles)
    fd, temporary = tempfile.mkstemp(prefix='.feedback-ai-', dir=target.parent)
    try:
        os.chmod(temporary, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.flush(); os.fsync(stream.fileno())
        if not FeedbackAI(None, temporary).config_valid: parser.error('Validation failed. Nothing installed.')
        os.link(temporary, target)
    finally:
        os.unlink(temporary)
    print('Private configuration created. No credentials printed; no provider request sent.')
    print('Select a configured profile in Somnus after restart.')
    return 0

if __name__ == '__main__': raise SystemExit(main())
