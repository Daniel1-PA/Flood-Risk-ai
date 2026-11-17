# app/config.py
from pathlib import Path

SEED = 42
UMBRAL_SEVERA = 60
BASE = Path(__file__).resolve().parent.parent
RUTA_CSV = BASE / "csv" / "county_year_climate_flood_risk.csv"
RUTA_ARTEFACTOS = BASE / "artifacts" / "modelo_v1.joblib"
RUTA_DISTRITOS = BASE / "data" / "distritos_48201.json"
RUTA_CATALOGO = BASE / "data" / "condados.json"

MAX_ALERTAS = 10        # tope duro de N
MAX_CONDADOS = 50       # tope para listados
VENTANA_SIM_MIN = 15    # los datos simulados cambian cada 15 min