"""
PASO 1 DEL PROYECTO: descargar y preparar los datos.

Descarga las farmacias de Chile desde la API pública del MINSAL,
se queda con las de la Región Metropolitana, limpia los campos,
marca las que están de turno hoy y guarda:

    sitio/data/farmacias.geojson   -> los puntos que dibuja el mapa
    sitio/data/meta.json           -> fecha de actualización y totales

Solo usa la librería estándar de Python (no hay que instalar nada).
Ejecutar desde la carpeta del proyecto:

    python datos/actualizar_datos.py
"""

import json
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

URL_LOCALES = "https://midas.minsal.cl/farmacia_v2/WS/getLocales.php"
URL_TURNOS = "https://midas.minsal.cl/farmacia_v2/WS/getLocalesTurnos.php"
REGION_RM = "7"  # código de la Región Metropolitana en esta API

# Caja aproximada de la RM para descartar coordenadas mal ingresadas
LAT_MIN, LAT_MAX = -34.3, -32.9
LNG_MIN, LNG_MAX = -71.8, -69.7

# Agrupamos los nombres de local en pocas "cadenas" para colorear el mapa
CADENAS = {
    "CRUZ VERDE": "Cruz Verde",
    "AHUMADA": "Ahumada",
    "SALCOBRAND": "Salcobrand",
    "DEL DR. SIMI": "Dr. Simi",
}

CARPETA_SALIDA = Path(__file__).resolve().parent.parent / "sitio" / "data"


def descargar_json(url):
    """Descarga una URL y devuelve el JSON.
    La API del MINSAL responde en Latin-1 (no UTF-8): sin esto, la Ñ de
    Ñuñoa o Peñalolén se vería rota."""
    peticion = urllib.request.Request(url, headers={"User-Agent": "visor-farmacias"})
    with urllib.request.urlopen(peticion, timeout=60) as respuesta:
        crudo = respuesta.read()
    try:
        texto = crudo.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = crudo.decode("latin-1")
    return json.loads(texto)


def limpiar_texto(valor):
    return " ".join((valor or "").split())


def a_cadena(nombre_local):
    nombre = limpiar_texto(nombre_local).upper()
    for clave, cadena in CADENAS.items():
        if clave in nombre:  # "URGENCIA - AHUMADA" tambien es Ahumada
            return cadena
    return "Independiente / otra"


def a_numero(valor):
    try:
        return float(valor)
    except (TypeError, ValueError):
        return None


def hora_corta(valor):
    """'08:30:00' -> '08:30'"""
    valor = limpiar_texto(valor)
    return valor[:5] if len(valor) >= 5 else None


def a_feature(local, de_turno):
    """Convierte un registro de la API en un punto GeoJSON (o None si no sirve)."""
    lat, lng = a_numero(local.get("local_lat")), a_numero(local.get("local_lng"))
    if lat is None or lng is None:
        return None
    if not (LAT_MIN <= lat <= LAT_MAX and LNG_MIN <= lng <= LNG_MAX):
        return None

    nombre = limpiar_texto(local.get("local_nombre")).title()
    comuna = limpiar_texto(local.get("comuna_nombre")).title()
    direccion = limpiar_texto(local.get("local_direccion")).title()
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [round(lng, 6), round(lat, 6)]},
        "properties": {
            "id": local.get("local_id"),
            "nombre": nombre,
            "cadena": a_cadena(local.get("local_nombre")),
            "comuna": comuna,
            "direccion": direccion,
            "telefono": limpiar_texto(local.get("local_telefono")),
            "abre": hora_corta(local.get("funcionamiento_hora_apertura")),
            "cierra": hora_corta(local.get("funcionamiento_hora_cierre")),
            "de_turno": de_turno,
            # Texto en mayúsculas sin tildes para que el buscador sea simple y rápido
            "buscar": f"{nombre} {comuna} {direccion}".upper(),
        },
    }


def main():
    try:
        print("Descargando locales...")
        locales = [x for x in descargar_json(URL_LOCALES) if x.get("fk_region") == REGION_RM]
        print("Descargando turnos de hoy...")
        turnos = [x for x in descargar_json(URL_TURNOS) if x.get("fk_region") == REGION_RM]
    except Exception as error:
        # Si la API no responde (caída, o bloquea servidores fuera de Chile),
        # se mantienen los últimos datos guardados para que el sitio igual se publique.
        if (CARPETA_SALIDA / "farmacias.geojson").exists():
            print(f"::warning::No se pudo descargar ({error}). Se mantienen los datos anteriores.")
            return
        raise

    ids_turno = {x["local_id"] for x in turnos}
    features, vistos = [], set()

    for local in locales:
        f = a_feature(local, de_turno=local["local_id"] in ids_turno)
        if f and local["local_id"] not in vistos:
            features.append(f)
            vistos.add(local["local_id"])

    # Algunas farmacias de turno no aparecen en la lista general: se agregan
    for local in turnos:
        if local["local_id"] not in vistos:
            f = a_feature(local, de_turno=True)
            if f:
                features.append(f)
                vistos.add(local["local_id"])

    descartadas = len(locales) - sum(1 for l in locales if l["local_id"] in vistos)

    CARPETA_SALIDA.mkdir(parents=True, exist_ok=True)
    geojson = {"type": "FeatureCollection", "features": features}
    (CARPETA_SALIDA / "farmacias.geojson").write_text(
        json.dumps(geojson, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    meta = {
        "actualizado": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "total": len(features),
        "de_turno": sum(f["properties"]["de_turno"] for f in features),
        "por_cadena": Counter(f["properties"]["cadena"] for f in features).most_common(),
        "comunas": len({f["properties"]["comuna"] for f in features}),
        "fuente": "MINSAL - API pública de farmacias (midas.minsal.cl)",
    }
    (CARPETA_SALIDA / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(f"Listo: {meta['total']} farmacias ({meta['de_turno']} de turno), "
          f"{descartadas} descartadas por coordenadas invalidas.")
    print(f"Archivos en {CARPETA_SALIDA}")


if __name__ == "__main__":
    main()
