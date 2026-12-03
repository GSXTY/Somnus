from contextlib import closing
import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("cookie_repair", Path(__file__).resolve().parents[1] / "tools" / "repair-native-host-cookies.py")
repair_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repair_module)


class RepairCookiesTests(unittest.TestCase):
    def test_precise_repair_preserves_other_cookies_and_full_backup(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            database = root / "Cookies"
            rows = [("127.0.0.1", "dsh-auth-old", "secret"),
                    ("127.0.0.1", "respiratory_desktop", "keep"),
                    ("127.0.0.1", "dsh_auth-other", "keep"),
                    ("localhost", "dsh-auth-old", "keep"),
                    ("example.com", "dsh-auth-old", "keep")]
            with closing(sqlite3.connect(database)) as connection, connection:
                connection.execute("CREATE TABLE cookies(host_key TEXT,name TEXT,value TEXT)")
                connection.executemany("INSERT INTO cookies VALUES(?,?,?)", rows)
                connection.execute("CREATE TABLE unrelated(value TEXT)")
                connection.execute("INSERT INTO unrelated VALUES('history sentinel')")
            self.assertEqual(repair_module.repair(database, root / "backup", running=lambda: False), (1, None))
            self.assertFalse((root / "backup").exists())
            removed, backup = repair_module.repair(database, root / "backup", True, running=lambda: False)
            self.assertEqual(removed, 1)
            with closing(sqlite3.connect(backup)) as connection:
                self.assertEqual(connection.execute("SELECT * FROM cookies").fetchall(), rows)
            with closing(sqlite3.connect(database)) as connection:
                self.assertEqual(connection.execute("SELECT * FROM cookies").fetchall(), rows[1:])
                self.assertEqual(connection.execute("SELECT * FROM unrelated").fetchall(), [("history sentinel",)])
            self.assertEqual(repair_module.repair(database, root / "backup", True, running=lambda: False), (0, None))

    def test_refuses_running_application_before_opening_database(self):
        with self.assertRaisesRegex(RuntimeError, "Exit Somnus"):
            repair_module.repair(Path("missing"), Path("missing"), True, running=lambda: True)


if __name__ == "__main__":
    unittest.main()
