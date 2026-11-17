# app/routers/mapa.py
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Path, Request
from app.deps import get_art, get_condado
from app.ml.inference import categoria
from app.services.simulacion import score_distrito

router = APIRouter(tags=["mapa"])

@router.get("/condados/{fips}/distritos")
async def listar_distritos(
    request: Request,
    fips: Annotated[int, Path(ge=1001, le=78030)],
    art=Depends(get_art),
):
    cat = get_condado(fips, request)
    base_score = cat["score"]
    distritos = request.app.state.distritos

    features = []
    for d in distritos:
        sc = score_distrito(fips, base_score, d["id"], d.get("offset", 0))
        features.append({
            "type": "Feature",
            "id": d["id"],
            "properties": {
                "id": d["id"],
                "nombre": d["nombre"],
                "bayou": d["bayou"],
                "score": sc,
                "categoria": categoria(sc),
                "factores": d.get("factores", []),
            },
            "geometry": d["geometria"],
        })

    return {
        "type": "FeatureCollection",
        "fips": fips,
        "simulado": True,
        "features": features,
    }

@router.get("/condados/{fips}/distritos/{distrito_id}")
async def detalle_distrito(
    request: Request,
    fips: Annotated[int, Path(ge=1001, le=78030)],
    distrito_id: str,
    art=Depends(get_art),
):
    cat = get_condado(fips, request)
    distrito = next((d for d in request.app.state.distritos if d["id"] == distrito_id), None)
    if not distrito:
        raise HTTPException(status_code=404, detail="Distrito no encontrado")

    sc = score_distrito(fips, cat["score"], distrito["id"], distrito.get("offset", 0))
    return {
        "fips": fips,
        "id": distrito["id"],
        "nombre": distrito["nombre"],
        "bayou": distrito["bayou"],
        "score": sc,
        "categoria": categoria(sc),
        "centroide": distrito["centroide"],
        "factores": distrito.get("factores", []),
        "simulado": True,
    }