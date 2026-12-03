"""Exercise the standalone Windows executable using isolated storage."""
import argparse
from pathlib import Path
import tempfile

from macos_package_smoke import verify_service


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('executable', type=Path)
    exe = parser.parse_args().executable.resolve(strict=True)
    with tempfile.TemporaryDirectory() as folder:
        verify_service(exe, Path(folder))


if __name__ == '__main__':
    main()
