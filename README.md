# FloodRisk AI

Dashboard web basado en Inteligencia Artificial para el análisis y visualización de riesgos de inundación en Estados Unidos utilizando información histórica de FEMA, NOAA y NFIP.

---

# Tecnologías utilizadas

## Frontend

- React
- TypeScript
- Tailwind CSS
- Vite

## Backend

- Python
- FastAPI
- Pandas
- Scikit-Learn

## Modelo de IA

- Random Forest

---

# Instalación

## Clonar repositorio

```bash
git clone https://github.com/TU-USUARIO/Flood-Risk-AI.git

cd Flood-Risk-AI
```

---

# Frontend

## Instalar dependencias

```bash
cd frontend

npm install
```

## Ejecutar aplicación

```bash
npm run dev
```

URL por defecto:

```text
http://localhost:5173
```

---

# Backend

## Crear entorno virtual

```bash
cd backend

python -m venv .venv
```

## Activar entorno virtual

### Windows

```bash
.venv\Scripts\activate
```

### Git Bash

```bash
source .venv/Scripts/activate
```

## Instalar dependencias

```bash
python -m pip install -r requirements.txt
```

## Ejecutar preprocesamiento y entrenamiento

Desde la raíz del repositorio, instala dependencias y genera los datos procesados y el escalador:

```bash
python -m pip install -r requirements.txt
python src/data/preprocess.py
```

Entrena los modelos Random Forest usando el dataset fuente y guarda el modelo en `models/` y las métricas en `reports/`:

```bash
python src/models/train.py --data data/raw/county_year_climate_flood_risk.csv --output models/
```

El entrenamiento de Random Forest no requiere escalar las características. El preprocesador guarda `models/scaler.pkl` para los flujos que sí necesitan ese transformador.

## Ejecutar servidor FastAPI

```bash
uvicorn app.main:app --reload
```

URL del servidor:

```text
http://localhost:8000
```

Documentación Swagger:

```text
http://localhost:8000/docs
```

---

# Primer arranque del proyecto

Abrir dos terminales.

## Terminal 1 - Backend

```bash
cd backend

source .venv/Scripts/activate

uvicorn app.main:app --reload
```

## Terminal 2 - Frontend

```bash
cd frontend

npm run dev
```

---

# Git

## Ver estado

```bash
git status
```

## Agregar cambios

```bash
git add .
```

## Crear commit

```bash
git commit -m "mensaje"
```

## Subir cambios

```bash
git push
```

## Obtener cambios remotos

```bash
git pull
```

---

# Ramas

## Ver ramas

```bash
git branch
```

## Cambiar de rama

```bash
git checkout nombre-rama
```

## Crear nueva rama

```bash
git checkout -b nombre-rama
```

## Actualizar rama con cambios de main

```bash
git checkout main

git pull

git checkout nombre-rama

git merge main
```

---

# Estructura del proyecto

```text
FloodRisk/
├── backend/
│   ├── app/main.py
│   └── requirements.txt
├── data/
│   ├── raw/
│   └── processed/       # generado por el preprocesamiento
├── frontend/
├── models/              # scaler y modelo candidato
├── reports/             # métricas, tablas y gráficas generadas
├── src/
│   ├── data/preprocess.py
│   └── models/train.py
└── requirements.txt
```

---

# Equipo

- José Daniel Pellón Alarcón - Gestión del proyecto y documentación.
- Gabriel Eduardo May Ek - Backend y modelo de IA.
- Fredy Alberto Ku Chan - Procesamiento y análisis de datos.
- Abiud Ulloa Ehuan - Frontend y experiencia de usuario.

---

# Objetivo del proyecto

FloodRisk AI busca analizar información histórica sobre eventos climáticos e inundaciones para calcular índices de riesgo, visualizar zonas vulnerables mediante mapas interactivos y proporcionar información útil para la prevención y toma de decisiones relacionadas con seguros contra inundaciones.