#!/usr/bin/env python3
"""Copiar las fotos generales de los dos productos seleccionados solo a Preview.

Uso: python3 scripts/transfer-magenta-preview-photo.py --all
También admite el UUID de cualquiera de los dos productos de prueba.
La clave de API de pruebas se solicita sin eco y nunca se guarda ni imprime.
"""
import base64
import binascii
import getpass
import hashlib
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

SOURCE = 'https://zhtagqrzyovsrmsicaot.supabase.co/storage/v1/object/public/pos-products/'
TEST = 'https://ephmrsjnpkcgddulvckj.supabase.co'
TEST_REF = 'ephmrsjnpkcgddulvckj'
PHOTOS = {
    'e6ef8d9d-b123-495c-8031-0c33c16d2700': {
        'code': 'P111',
        'source': 'magenta-fitwear/b380d940-81cb-4199-8add-1e63b5191f38/4d520f7c-f592-4f40-bfda-2517ac2c8f03.jpg',
        'target': 'magenta-preview/web/e6ef8d9d-b123-495c-8031-0c33c16d2700/4d520f7c-f592-4f40-bfda-2517ac2c8f03.jpg',
        'size': 91994,
        'sha256': 'aa410a72901c244dd4110291b9fc1003bfbaba5ff5313709c9ff2e2c95e23260',
    },
    '3ac0522a-cf4a-4297-a40b-93feda7a7125': {
        'code': 'P111D',
        'source': 'magenta-fitwear/web/808defda-14e0-4fd6-b9de-875aafacee05/d5b50ea8-1237-435d-84f9-a1f291b852b4.jpg',
        'target': 'magenta-preview/web/3ac0522a-cf4a-4297-a40b-93feda7a7125/f1aa070a-fa77-4cf0-b14b-e2d41e8c7743.jpg',
        'size': 91283,
        'sha256': '6536016c1aca8024afb06dbf7fbf7d6956e81b778036d30b5aa1b8c79da1d15b',
    },
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = urllib.request.build_opener(NoRedirect())


def request(url, *, data=None, headers=None, missing_ok=False):
    req = urllib.request.Request(url, data=data, headers=headers or {},
                                 method='POST' if data is not None else 'GET')
    try:
        with opener.open(req, timeout=30) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        if missing_ok and error.code == 404:
            return None
        if missing_ok and error.code == 400:
            try:
                body = json.loads(error.read(4096))
            except (ValueError, UnicodeDecodeError):
                body = None
            if isinstance(body, dict) and body.get('code') == 'NoSuchKey' and str(body.get('statusCode')) == '404':
                return None
        raise RuntimeError(f'La solicitud a Storage falló (HTTP {error.code}).') from None
    except urllib.error.URLError:
        raise RuntimeError('Falló la conexión a Storage; revisa la red e inténtalo de nuevo.') from None


def auth_headers(credential):
    """Las claves secret nuevas no son JWT; solo las heredadas usan Bearer."""
    if re.fullmatch(r'sb_secret_[A-Za-z0-9_-]+', credential):
        return {'apikey': credential}
    if not re.fullmatch(r'[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', credential):
        raise ValueError('Usa una clave secret o service_role del proyecto de pruebas.')
    try:
        payload = credential.split('.')[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))
    except (ValueError, UnicodeDecodeError, binascii.Error):
        raise ValueError('La clave heredada no tiene un formato JWT válido.') from None
    # La comprobación local no valida la firma; Supabase autentica la clave.
    if not isinstance(claims, dict) or claims.get('role') != 'service_role' or claims.get('ref') != TEST_REF:
        raise ValueError('La clave heredada debe ser service_role de magenta-preview-test.')
    return {'apikey': credential, 'Authorization': f'Bearer {credential}'}


def encoded_path(path):
    return '/'.join(urllib.parse.quote(part, safe='') for part in path.split('/'))


def verify(data, photo):
    return len(data) == photo['size'] and hashlib.sha256(data).hexdigest() == photo['sha256']


def main():
    if len(sys.argv) != 2 or (sys.argv[1] != '--all' and sys.argv[1] not in PHOTOS):
        raise ValueError('Uso: python3 scripts/transfer-magenta-preview-photo.py --all (o UUID de producto de pruebas).')
    selected = list(PHOTOS.values()) if sys.argv[1] == '--all' else [PHOTOS[sys.argv[1]]]
    prepared = []
    for photo in selected:
        original = request(SOURCE + encoded_path(photo['source']))
        if not verify(original, photo):
            raise RuntimeError(f"El original de {photo['code']} no coincide con tamaño y SHA-256 esperados.")
        path = encoded_path(photo['target'])
        public_url = f'{TEST}/storage/v1/object/public/pos-products/{path}'
        upload_url = f'{TEST}/storage/v1/object/pos-products/{path}'
        existing = request(public_url, missing_ok=True)
        if existing is not None and not verify(existing, photo):
            raise RuntimeError(f"La ruta de {photo['code']} ya existe con otros bytes; no se sobrescribirá.")
        prepared.append((photo, original, public_url, upload_url, existing is not None))

    headers = None
    if any(not present for _, _, _, _, present in prepared):
        if not sys.stdin.isatty() or not sys.stderr.isatty():
            raise RuntimeError('Se necesita una terminal interactiva para introducir la clave sin mostrarla.')
        credential = getpass.getpass('Clave secret o service_role de magenta-preview-test (entrada oculta): ')
        headers = auth_headers(credential)
        del credential

    for photo, original, public_url, upload_url, present in prepared:
        if not present:
            request(upload_url, data=original, headers={**headers, 'Content-Type': 'image/jpeg', 'x-upsert': 'false'})
            uploaded = request(public_url, missing_ok=True)
            if uploaded is None or not verify(uploaded, photo):
                raise RuntimeError(f"La verificación de {photo['code']} falló; el objeto puede existir, pero no debe considerarse transferido.")
        print(f"{photo['code']}: {'existente' if present else 'subido'} y verificado; {photo['size']} bytes; SHA-256 {photo['sha256']}")
        print(f"Ruta de pruebas: {photo['target']}")
    print('La base de datos no fue modificada y no se atribuyeron colores.')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, ValueError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    except (OSError, KeyboardInterrupt):
        print('Operación cancelada o fallida; no se muestran detalles que puedan contener claves.', file=sys.stderr)
        sys.exit(1)
