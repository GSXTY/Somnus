"""Synthetic contract checks for optional, non-destructive display hints."""
import json
from pathlib import Path
import tempfile
import unittest

from data_gateway.app_feedback_pipeline.presentation import duplicate_key, text_language
from data_gateway.app_feedback_pipeline.service import PipelineService
from data_gateway.app_feedback_pipeline.store import PipelineStore


def source(ident, content, uid='42', **extra):
    return dict(id=ident, pid=None, userid=uid, information=None, img_names=None,
                content=content, type=None, app_type=None,
                create_time='2026-11-03 12:34:56', update_time=None, **extra)


class PresentationTests(unittest.TestCase):
    def test_language_is_script_based_and_never_guesses_chinese_variants(self):
        for text, expected in [('简体中文', 'zh'), ('繁體中文', 'zh'), ('Hello!', 'en'),
                               ('App 无法连接', 'other'), ('日本語かな', 'other'),
                               ('café', 'other'), ('123 🎉', 'unknown'), ('', 'unknown')]:
            self.assertEqual(text_language(text), expected)

    def test_duplicate_key_requires_uid_and_nonempty_full_case_sensitive_text(self):
        self.assertIsNone(duplicate_key(source('1', '   ')))
        self.assertIsNone(duplicate_key(source('1', 'Hello', uid=None)))
        self.assertEqual(duplicate_key(source('1', ' Hello\n world ')),
                         duplicate_key(source('2', 'Hello world')))
        self.assertNotEqual(duplicate_key(source('1', 'Hello')), duplicate_key(source('2', 'hello')))
        self.assertNotEqual(duplicate_key(source('1', 'Hello')), duplicate_key(source('2', 'Hello', '43')))
        self.assertNotEqual(duplicate_key(source('1', 'a'*240+'x')), duplicate_key(source('2', 'a'*240+'y')))

    def test_read_only_page_hints_preserve_every_record_scope_and_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            store = PipelineStore(Path(directory)/'pipeline.sqlite3')
            service = PipelineService(store, None)
            originals = [source('1', ' Cannot\nconnect '), source('2', 'Cannot connect'),
                         source('3', 'Cannot connect', '43'), source('4', '', None)]
            for record in originals:
                with store.db(write=True) as db:
                    store.ingest(db, record)
            before = store.database.read_bytes()
            overview_before = service.overview()
            page = service.items()
            self.assertEqual(page['schema_version'], 1)
            self.assertEqual(page['total'], 4)
            self.assertEqual(page['presentation']['duplicate_scope'], 'current_page')
            by_id = {item['source_id']: item for item in page['items']}
            self.assertEqual(by_id['1']['presentation']['duplicate']['count'], 2)
            self.assertEqual(by_id['1']['presentation']['duplicate'], by_id['2']['presentation']['duplicate'])
            self.assertIsNone(by_id['3']['presentation']['duplicate'])
            self.assertEqual(by_id['4']['presentation']['language'], 'unknown')
            # Pagination never claims a duplicate outside its current response.
            singleton = service.items({'offset': 3, 'limit': 1})['items'][0]
            self.assertIsNone(singleton['presentation']['duplicate'])
            for original in originals:
                detail = service.detail(by_id[original['id']]['id'])
                self.assertEqual(detail['source']['content'], original['content'])
                self.assertIsNone(detail['presentation']['duplicate'])
                self.assertEqual(service.raw(detail['id'])['raw'], original)
                self.assertEqual(detail['analysis']['state'], 'queued')
            self.assertEqual(service.overview(), overview_before)
            self.assertEqual(store.database.read_bytes(), before)
            self.assertNotIn('internal_submission', json.dumps(page))
