import json
from functools import lru_cache
from app.config import DIR_DISTRITOS

def fips_habilitados() -> set[int]:
    """Condados con archivo distritos_<fips>.json en data/distritos/."""
    return {int(p.stem.split("_")[1]) for p in DIR_DISTRITOS.glob("distritos_*.json")}

@lru_cache(maxsize=64)
def cargar_distritos(fips: int) -> tuple[dict, ...]:
    p = DIR_DISTRITOS / f"distritos_{fips}.json"
    return tuple(json.loads(p.read_text(encoding="utf-8"))) if p.exists() else ()