"""Publish one synthetic reviewed event to exercise the packaged Detector bridge."""
import argparse
import hashlib
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('csv', type=Path)
    parser.add_argument('--mode', choices=['light'], required=True)
    args = parser.parse_args()
    with args.csv.open('rb') as source:
        digest = hashlib.file_digest(source, 'sha256').hexdigest()
    output = args.csv.parent / 'synthetic' / 'review_smoke' / 'published_smoke'
    output.mkdir(parents=True)
    (output / 'reviewed_events.csv').write_text('candidate_id,start_s,end_s\nR001,2,4\n', encoding='utf-8')
    (output / 'comparison.html').write_text('<script id="data" type="application/json">{}</script>', encoding='utf-8')
    audit = dict(review_mode=args.mode, source_sha256=digest, pending_candidate_ids=[])
    (output / 'review_audit.json').write_text(json.dumps(audit), encoding='utf-8')


if __name__ == '__main__':
    main()
