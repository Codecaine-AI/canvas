from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from preflight import CLASSES, check_classes, validate


class IsolationTests(unittest.TestCase):
    def test_every_source_name_has_a_class(self):
        check_classes()

    def test_unknown_source_reads_stop_preflight(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            package = root / "packages"
            package.mkdir()
            for read in ('process.env.NEW_SETTING', 'Bun.env["NEW_SETTING"]',
                         'import.meta.env.NEW_SETTING', 'readConfig("NEW_SETTING")',
                         'const { NEW_SETTING: renamed } = process.env',
                         'const settings = Bun.env; settings["NEW_SETTING"]',
                         'const configuration = import.meta.env; const { NEW_SETTING } = configuration'):
                with self.subTest(read=read):
                    (package / "config.ts").write_text(read)
                    with self.assertRaisesRegex(ValueError, "NEW_SETTING"):
                        check_classes(root)

    def test_child_environment_is_confined(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            env = {name: root / name for name in CLASSES["path"]}
            for name, value in (("PORT", "3999"), ("API_URL", "http://127.0.0.1:4010"),
                                ("TOKEN_GATEWAY_API_KEY", "fixture"), ("HOME", root.parent)):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    validate(root, {**env, name: value})
            (root / "link").symlink_to(root.parent)
            with self.assertRaises(ValueError):
                validate(root, {**env, "CANVAS_DIR": root / "link" / "outside"})
