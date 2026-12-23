"""Generates the synthetic upload fixtures used by the Playwright tests.

Run from web/:  uv run --no-project --with pillow==12.0.0 python e2e/fixtures/make_fixtures.py
The files are committed; they are flat colour shapes, not photos or training data.
"""

from pathlib import Path

from PIL import Image

out = Path(__file__).parent

# Solid green square (simulation fixture model → class-b).
Image.new("RGB", (300, 300), (40, 170, 60)).save(out / "green-300.png")

# Solid red landscape (simulation fixture model → class-a).
Image.new("RGB", (400, 200), (200, 40, 40)).save(out / "red-400x200.png")

# EXIF orientation 6 (display rotated 90° clockwise). Stored 120×80: left half red, right
# half blue. Displayed correctly it is 80×120 with red on TOP and blue on the BOTTOM.
img = Image.new("RGB", (120, 80), (0, 0, 255))
img.paste((255, 0, 0), (0, 0, 60, 80))
exif = Image.Exif()
exif[0x0112] = 6
img.save(out / "orientation-6.jpg", quality=95, exif=exif.tobytes())

# Not an image, despite the extension and MIME type the browser will infer.
(out / "corrupt.jpg").write_bytes(b"this is not a jpeg\n" * 8)

# Zero bytes.
(out / "empty.png").write_bytes(b"")
print("fixtures written to", out)
