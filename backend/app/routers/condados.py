import unicodedata
from typing import Annotated
from fastapi import APIRouter, HTTPException, Path, Query, Request
from app.config import MAX_CONDADOS

router = APIRouter(tags=["condados"])

def _norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")

@router.get("/condados")
async def listar(
    request: Request,
    q: Annotated[str | None, Query(min_length=2, max_length=40)] = None,
    estado: Annotated[str | None, Query(pattern=r"^[A-Za-z]{2}$")] = None,
    categoria: Annotated[str | None, Query(min_length=2, max_length=40)] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_CONDADOS)] = 10,
):
    items = request.app.state.catalogo
    if estado:
        items = [c for c in items if c["estado"] == estado.upper()]
    if categoria:
        items.sort(key=lambda c: (not c["categoria"].startswith(categoria), c["categoria"]))
    if q:
        nq = _norm(q)
        items = [c for c in items if nq in c["busqueda"]]
        items.sort(key=lambda c: (not c["busqueda"].startswith(nq), c["etiqueta"]))
    return {"total": len(items), "items": items[:limit]}

@router.get("/condados/{fips}")
async def detalle(request: Request, fips: Annotated[int, Path(ge=1001, le=78030)]):
    c = request.app.state.catalogo_idx.get(fips)
    if not c:
        raise HTTPException(404, "Condado no encontrado")
    return c