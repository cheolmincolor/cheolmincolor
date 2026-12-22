"""저장: 다 쓴 파일만 납품용 이름을 갖는다. 실행: python3 -m unittest discover -s test -p "test_*.py" (ffmpeg 필요)"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import colortag as ct  # noqa: E402


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg 없음")
class Save(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.src = os.path.join(self.dir, "광고 spot.mov")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:duration=1",
                        "-c:v", "prores_ks", "-profile:v", "3", self.src], check=True)

    def files(self):
        return sorted(os.listdir(self.dir))

    def test_saved(self):
        out = ct.convert_file(self.src, (1, 2, 1))
        self.assertEqual(self.files(), ["광고 spot.mov", "광고 spot_1-2-1.mov"])
        self.assertEqual(ct.read_tracks(out)[0]["tag"], (1, 2, 1))
        umask = os.umask(0)
        os.umask(umask)
        self.assertEqual(os.stat(out).st_mode & 0o777, 0o666 & ~umask)

    def test_failed_save_leaves_nothing(self):
        def cut_off(cmd, *a):
            with open(cmd[-1], "wb") as f:
                f.write(b"half")
            raise RuntimeError("No space left on device")
        with mock.patch.object(ct, "run_ffmpeg", cut_off):
            with self.assertRaises(RuntimeError):
                ct.convert_file(self.src, (1, 2, 1))
        self.assertEqual(self.files(), ["광고 spot.mov"])

    def test_name_taken_while_saving(self):
        real = ct.run_ffmpeg

        def other(cmd, *a):
            with open(os.path.join(self.dir, "광고 spot_1-2-1.mov"), "wb") as f:
                f.write(b"other")
            real(cmd, *a)
        with mock.patch.object(ct, "run_ffmpeg", other):
            out = ct.convert_file(self.src, (1, 2, 1))
        self.assertTrue(out.endswith("_1-2-1 (2).mov"))
        with open(os.path.join(self.dir, "광고 spot_1-2-1.mov"), "rb") as f:
            self.assertEqual(f.read(), b"other")


if __name__ == "__main__":
    unittest.main()
