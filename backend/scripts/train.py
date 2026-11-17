"""Script lanzador para entrenar y guardar el modelo."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.ml.training import entrenar_y_guardar  # noqa: E402

if __name__ == "__main__":
    entrenar_y_guardar()