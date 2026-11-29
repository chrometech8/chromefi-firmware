"""PyInstaller entry point that bundles esptool as a standalone console
exe, shipped alongside ChromeFi Flasher.exe. Must stay a console build
(not --windowed) so its stdout/stderr can still be piped and captured."""
import sys

from esptool import main

if __name__ == "__main__":
    main(sys.argv[1:])
