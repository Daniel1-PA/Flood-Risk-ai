# app/routers/alertas.py
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, Path, Query, Request, HTTPException
from app.config import MAX_ALERTAS
from app.schemas import AlertasOut
from app.services.simulacion import alertas_simuladas
from app.deps import get_condado
from app.services.distritos import cargar_distritos
router = APIRouter(tags=["alertas"])

FipsPath = Annotated[int, Path(ge=1001, le=56045, description="FIPS de 4-5 dígitos")]

@router.get("/condados/{fips}/alertas")
async def alertas(
    fips: FipsPath,
    n: Annotated[int, Query(ge=1, le=MAX_ALERTAS)] = 3,
    severas: Annotated[int | None, Query(ge=0, le=MAX_ALERTAS)] = None,
    severidad: Literal["Severa", "Moderada", "todas"] = "todas",
    cat: dict = Depends(get_condado),
):
    if severas is not None and severas > n:
        raise HTTPException(422, "severas no puede ser mayor que n")
    distritos = cargar_distritos(fips)
    lista = alertas_simuladas(fips, list(distritos), n, cat["score"], cat["estado"], severas)
    if severidad != "todas":
        lista = [a for a in lista if a["severidad"] == severidad]
    return {
        "total": len(lista),
        "severas": sum(a["severidad"] == "Severa" for a in lista),
        "moderadas": sum(a["severidad"] == "Moderada" for a in lista),
        "alertas": lista,
        "simulado": True,
    }