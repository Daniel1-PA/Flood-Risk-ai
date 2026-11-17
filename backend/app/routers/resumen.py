from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Path, Request
from app.deps import get_art

router = APIRouter(tags=["resumen"])

def _valido(serie, anios):
    return [(a, v) for a, v in zip(anios, serie) if v is not None]

@router.get("/condados/{fips}/resumen")
async def resumen(
    request: Request,
    fips: Annotated[int, Path(ge=1001, le=78030)],
    art=Depends(get_art),
):
    h = art.hist.get(fips)
    cat = request.app.state.catalogo_idx.get(fips)
    if not h or not cat:
        raise HTTPException(404, "Condado sin historial")

    pares = _valido(h["score"], h["years"])
    if len(pares) < 2:
        raise HTTPException(404, "Historial insuficiente")

    (_, prev), (anio_act, actual) = pares[-2], pares[-1]
    hace3 = pares[-4][1] if len(pares) >= 4 else pares[0][1]
    ult10 = slice(-10, None)

# app/routers/resumen.py (solo cambia el return final)
    return {
        "fips": fips,
        "condado": cat["etiqueta"],
        "anio_dato": anio_act,
        "total_distritos": len(request.app.state.distritos),
        "indice_general": round(actual),
        "indice_anterior": round(prev),
        "categoria": cat["categoria"],
        "delta_vs_anio_anterior": round(actual - prev),
        "variacion_anual_pct": round((actual - prev) / prev * 100, 1) if prev else 0.0,
        "indice_hace_3_anios": round(hace3),
        "serie": list(zip(h["years"][ult10], h["score"][ult10])),
        "eventos_historicos": sum(h["flood_events"][ult10]),
        "ventana_eventos": [h["years"][ult10][0], h["years"][-1]],
        "reclamos_nfip": sum(h["claims"][ult10]),
        "pagado_nfip_usd": sum(h["paid_loss"][ult10]),
    }