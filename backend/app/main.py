# app/main.py
import asyncio, json, joblib
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import RUTA_ARTEFACTOS, DIR_DISTRITOS,RUTA_CATALOGO
from app.routers import condados, resumen, alertas, mapa, pronostico, seguro
from app.services.distritos import fips_habilitados
@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.art = await asyncio.to_thread(joblib.load, RUTA_ARTEFACTOS)
    hab = fips_habilitados()
    cat = json.loads(RUTA_CATALOGO.read_text(encoding="utf-8"))
    cat = [c for c in cat if c["fips"] in hab and c["fips"] in app.state.art.pron_base]
    app.state.catalogo = cat                                   # solo los habilitados
    app.state.catalogo_idx = {c["fips"]: c for c in cat}
    yield


app = FastAPI(title="FloodRisk AI", version="1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"],
                   allow_methods=["GET"], allow_headers=["*"])

for r in (condados, resumen, alertas, mapa, pronostico, seguro):
    app.include_router(r.router, prefix="/api/v1")

@app.get("/health")
async def health():
    return {"status": "ok", "condados_habilitados": len(app.state.catalogo)}