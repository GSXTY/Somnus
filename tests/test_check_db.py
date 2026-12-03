import contextlib
import io
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from tools import check_db


SECRET = 'SYNTHETIC_PASSWORD_SENTINEL'
URL = 'mysql://user:' + SECRET + '@host/db'


class OperationalError(Exception):
    pass


class CheckDBTests(unittest.TestCase):
    def run_main(self, argv=(), env=None, connect_error=None, query_error=None,
                 close_error=None, dns_error=None, tcp_error=None, env_error=None):
        output = io.StringIO()
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.side_effect = [('8.0', 'user@host', 'db'), (1,)]
        cursor.fetchall.return_value = []
        cursor.execute.side_effect = query_error
        connection.close.side_effect = close_error
        connect = MagicMock(return_value=connection, side_effect=connect_error)
        driver = types.SimpleNamespace(connect=connect, err=types.SimpleNamespace(OperationalError=OperationalError))
        with patch.object(sys, 'argv', ['check_db', *argv]), \
             patch.object(check_db, 'load_env', return_value={'ANALYTICS_DB_URL': URL} if env is None else env,
                          side_effect=env_error) as load, \
             patch.object(check_db.socket, 'gethostbyname', return_value='127.0.0.1', side_effect=dns_error), \
             patch.object(check_db.socket, 'create_connection', side_effect=tcp_error), \
             patch.dict(sys.modules, {'pymysql': driver}), contextlib.redirect_stdout(output):
            result = check_db.main()
        self.assertNotIn(SECRET, output.getvalue())
        self.assertNotIn(URL, output.getvalue())
        return result, output.getvalue(), load, connect

    def test_default_and_selected_env_path(self):
        result, output, load, connect = self.run_main()
        self.assertEqual(result, 0)
        load.assert_called_once_with(check_db.ROOT / '.env')
        self.assertIn('********', output)
        self.assertEqual(connect.call_args.kwargs['password'], SECRET)
        result, _, load, _ = self.run_main(['--env-file', 'alternate.env'])
        self.assertEqual(result, 0)
        load.assert_called_once_with(Path('alternate.env'))

    def test_env_parser_reads_supplied_file_without_real_files(self):
        path = MagicMock(spec=Path)
        path.is_file.return_value = True
        path.read_text.return_value = '# ignored\nANALYTICS_DB_URL="' + URL + '"\n'
        self.assertEqual(check_db.load_env(path), {'ANALYTICS_DB_URL': URL})
        path.read_text.assert_called_once_with(encoding='utf-8', errors='replace')

    def test_sqlite_and_invalid_urls_never_echo_url_or_open_connection(self):
        for url, expected in [('sqlite:///PRIVATE_PATH_SENTINEL', 0),
                              ('unsupported://' + SECRET, 1),
                              ('mysql://user:' + SECRET + '@host:invalid/db', 1)]:
            result, output, _, connect = self.run_main(env={'ANALYTICS_DB_URL': url})
            self.assertEqual(result, expected)
            self.assertNotIn(url, output)
            self.assertNotIn('PRIVATE_PATH_SENTINEL', output)
            connect.assert_not_called()

    def test_diagnostic_errors_only_print_safe_class_or_code(self):
        for errors in ({'env_error': OSError(SECRET)}, {'dns_error': OSError(SECRET)},
                       {'tcp_error': OSError(SECRET)}, {'connect_error': OperationalError(2003, SECRET)},
                       {'connect_error': RuntimeError(SECRET)}, {'query_error': RuntimeError(SECRET)},
                       {'close_error': RuntimeError(SECRET)}):
            with self.subTest(stage=next(iter(errors))):
                result, _, _, _ = self.run_main(**errors)
                self.assertEqual(result, 1)

    def test_select_one_failure_is_unsuccessful(self):
        def execute(sql, *args):
            if sql == 'SELECT 1':
                raise RuntimeError(SECRET)
        result, _, _, _ = self.run_main(query_error=execute)
        self.assertEqual(result, 1)


if __name__ == '__main__':
    unittest.main()
