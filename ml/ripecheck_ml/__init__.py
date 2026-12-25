"""RipeCheck ML pipeline: canonical preprocessing, training, export and evaluation."""

import contextlib
import sys

if sys.platform == "win32":
    # Preload scikit-learn's bundled msvcp140/vcomp140 before torch or onnxruntime so
    # Windows Conda Python does not load an older MSVC runtime that crashes onnxruntime.
    with contextlib.suppress(Exception):
        import sklearn._distributor_init  # noqa: F401

__version__ = "0.1.0"
