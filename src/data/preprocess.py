

from pathlib import Path

import pandas as pd
import joblib
from sklearn.preprocessing import MinMaxScaler


PROJECT_ROOT = Path(__file__).resolve().parents[2]


def preprocess_pipeline(raw_data_dir=None, processed_data_dir=None, models_dir=None):
    raw_data_dir = Path(raw_data_dir) if raw_data_dir is not None else PROJECT_ROOT / 'data' / 'raw'
    processed_data_dir = Path(processed_data_dir) if processed_data_dir is not None else PROJECT_ROOT / 'data' / 'processed'
    models_dir = Path(models_dir) if models_dir is not None else PROJECT_ROOT / 'models'

    
    print(f"Leyendo datos crudos desde: {raw_data_dir}")
    if not raw_data_dir.is_dir():
        raise FileNotFoundError(f"No se encontró la carpeta de datos crudos: {raw_data_dir}")
 

    # Asegurar que los directorios de salida existan
    processed_data_dir.mkdir(parents=True, exist_ok=True)
    models_dir.mkdir(parents=True, exist_ok=True)
    
    # Lista de archivos a procesar
    archivos = {
        "riesgo": "county_year_climate_flood_risk.csv",
        "tormentas": "storm_events_county_year.csv",
        "reclamaciones": "nfip_claims_county_year.csv",
        "resumen_eventos": "event_type_summary.csv",
        "perfil_riesgo_reciente": "county_risk_profile_latest.csv",
        "declaraciones_fema": "fema_declarations_county_year.csv",
        "diccionario_datos": "data_dictionary.csv"
    }
    
    scaler = MinMaxScaler()
    
    # En un pipeline de producción, 
    #Usaremos el dataset principal 'riesgo' para ajustar el escalador principal
    ruta_riesgo = raw_data_dir / archivos["riesgo"]
    if not ruta_riesgo.exists():
        raise FileNotFoundError(f"No se encontró el dataset principal requerido: {ruta_riesgo}")

    df_riesgo = pd.read_csv(ruta_riesgo)
    # Rellenar vacíos
    df_riesgo = df_riesgo.fillna({col: 0 for col in df_riesgo.select_dtypes(include=['number']).columns})
    
    # Columnas a normalizar
    columnas_numericas = df_riesgo.select_dtypes(include=['number']).columns.tolist()
    columnas_a_excluir = ['county_fips', 'year', 'fips']
    columnas_a_normalizar = [col for col in columnas_numericas if col not in columnas_a_excluir]
    
    # Ajustar el scaler con los datos originales de entrenamiento
    scaler.fit(df_riesgo[columnas_a_normalizar])
    
    # Guardar el scaler en models/scaler.pkl 
    scaler_path = models_dir / 'scaler.pkl'
    joblib.dump(scaler, scaler_path)
    print(f"Escalador guardado exitosamente en: {scaler_path}")
    
    # Procesar y transformar todos los datasets utilizando el scaler guardado o fit_transform local según corresponda
    for nombre, archivo_name in archivos.items():
        ruta_entrada = raw_data_dir / archivo_name
        if not ruta_entrada.exists():
            print(f"Archivo omitido (no encontrado): {ruta_entrada}")
            continue
            
        df = pd.read_csv(ruta_entrada)
        
        # Limpieza universal
        df = df.fillna({col: 0 for col in df.select_dtypes(include=['number']).columns})
        df = df.fillna({col: 'N/A' for col in df.select_dtypes(include=['object']).columns})
        
        # Normalizar
        df_norm = df.copy()
        cols_num = df_norm.select_dtypes(include=['number']).columns.tolist()
        cols_norm = [c for c in cols_num if c not in ['county_fips', 'year', 'fips']]
        
        if cols_norm:
            # Si es el dataset de riesgo principal usamos el scaler ya ajustado de forma estricta
            if nombre == "riesgo":
                df_norm[cols_norm] = scaler.transform(df_norm[cols_norm])
            else:
                # Para otros datasets auxiliares podemos ajustar escaladores independientes o usar el global
                local_scaler = MinMaxScaler()
                df_norm[cols_norm] = local_scaler.fit_transform(df_norm[cols_norm])
                
        # Guardar en la carpeta de datos procesados
        ruta_salida = processed_data_dir / f"{nombre}_normalizado.csv"
        df_norm.to_csv(ruta_salida, index=False)
        print(f"Dataset procesado guardado en: {ruta_salida}")

if __name__ == '__main__':
    preprocess_pipeline()