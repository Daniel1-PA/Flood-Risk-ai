# app/deps.py
from fastapi import HTTPException, Request

def get_art(request: Request):
    return request.app.state.art

def get_condado(fips: int, request: Request):
    cat = request.app.state.catalogo_idx.get(fips)
    if not cat:
        raise HTTPException(status_code=404, detail="Condado no encontrado")
    return cat