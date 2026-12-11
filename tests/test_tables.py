"""The pinball tables are JavaScript; their checks run under node, when there is one."""
import pathlib
import shutil
import subprocess
import unittest

HERE = pathlib.Path(__file__).parent


class TableTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_the_big_lap_plays_through(self):
        out = subprocess.run(["node", str(HERE / "tables.js")], capture_output=True, text=True, timeout=300)
        self.assertEqual(out.returncode, 0, out.stderr[-2000:])
        self.assertIn("tables ok", out.stdout)


if __name__ == "__main__":
    unittest.main()
