# Procedimiento G · App de GitHub del catálogo y llave de `api-release`

Cómo opera la App `yekora-catalog-publisher`, que publica el catálogo para la CI, y la deploy
key que publica el API en Hostinger (FC 107, K-109). Incluye qué revisar cuando algo falla y
cómo rotar cada credencial. Ninguna llave se copia en el repositorio, en H ni en el chat.

## 1. Para qué existe

Los runners de GitHub Actions no siempre alcanzan `apiv1.yekora.mx`: Hostinger filtra algunas
de sus direcciones (996_AN). Por eso el flujo va al revés: el API, que sí llega a GitHub,
publica lo que la CI necesita.

| Pieza                                 | Quién escribe                                | Qué es                                                                                          |
| ------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Rama `catalog-data` · `snapshot.json` | El API, como `yekora-catalog-publisher[bot]` | La foto del catálogo en los dos idiomas, con `catalogSha256`, `sourceCommitSha` y `publishedAt` |
| Commit status `yekora/api-release`    | El API, como `yekora-catalog-publisher[bot]` | Aviso de que Hostinger ya sirve ese commit con la base conectada                                |
| Rama `api-release`                    | `deploy.yml` con `API_RELEASE_DEPLOY_KEY`    | El bundle certificado que Hostinger despliega                                                   |

Orden al arrancar el API (C1 → C2): primero la foto y, **solo si quedó publicada o ya estaba
igual**, el status. Cada 30 min vuelve a publicar la foto si el catálogo cambió (una oferta que
empieza o termina). «Publicar cambios» publica la foto antes de despachar `deploy.yml`.

## 2. Datos de la App (no son secretos)

| Dato             | Valor                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| Nombre           | `yekora-catalog-publisher`                                                                           |
| App ID           | `6272922`                                                                                            |
| Installation ID  | `194225266` (solo `yekora.mx`)                                                                       |
| Permisos         | Actions RW · Contents RW · Commit statuses RW · Metadata RO · **Workflows: No access**               |
| Autor de commits | `yekora-catalog-publisher[bot]` · `370452149+yekora-catalog-publisher[bot]@users.noreply.github.com` |

Rulesets que la contienen: `protect-main-branch` (`29846589`, solo admin) y
`protect-api-release-branch` (`29850935`, admin + deploy keys). GitHub le responde **409** en
`main` y `api-release`, y **403** en `.github/workflows/` (1016_AN).

## 3. Variables en Hostinger (`apiv1.yekora.mx`)

| Variable                     | Valor                               |
| ---------------------------- | ----------------------------------- |
| `GITHUB_APP_ID`              | `6272922`                           |
| `GITHUB_APP_INSTALLATION_ID` | `194225266`                         |
| `GITHUB_REPOSITORY`          | `felipemiramontesr/yekora.mx`       |
| `GITHUB_APP_PRIVATE_KEY`     | El `.pem` completo, pegado tal cual |

Las tres primeras más la llave van juntas o ninguna: si falta una, o la llave no es una RSA
válida, el API **no arranca** y lo dice en el log sin repetir la llave. El campo de Hostinger es
de una línea y guarda los saltos como espacios; el API reconstruye el PEM (PKCS#1 o PKCS#8).

## 4. Señales de que algo falla

- En el log de Hostinger, `FC 107 C1 → C2` con `SNAPSHOT_PUSH_FAILED` o `STATUS_POST_FAILED`:
  GitHub no aceptó la escritura. Revisar <https://www.githubstatus.com> y que la App siga
  instalada (Settings → Applications → Installed GitHub Apps).
- `GITHUB_APP_TOKEN_FAILED: GitHub answered 401`: la llave privada ya no es válida (fue
  revocada o rotada sin actualizar Hostinger). Ver §5.
- El job `📦 API release` falla en el push con `Permission denied (publickey)`: la deploy key no
  está o el secreto no coincide. Ver §6.

Una caída de GitHub nunca tumba el API: se registra y se reintenta en el siguiente ciclo.

## 5. Rotar la llave privada de la App

1. GitHub → Settings → Developer settings → GitHub Apps → `yekora-catalog-publisher` →
   Credentials → **Key pairs** → **New key**. Se descarga un `.pem` nuevo.
2. Guardarlo fuera del repo, junto a la copia segura.
3. Hostinger → app Node.js `apiv1` → variables: reemplazar `GITHUB_APP_PRIVATE_KEY` y guardar
   (redespliega).
4. Comprobar en el log `FC 107 C1 → C2` con `STATUS_POST_SUCCESS`, o `/health` en 200.
5. Solo entonces borrar la llave vieja en **Key pairs**.

Rotar cada año, y de inmediato si la llave pudo quedar expuesta.

## 6. Rotar `API_RELEASE_DEPLOY_KEY` (no caduca sola)

La deploy key no tiene fecha de caducidad, así que se rota a mano **cada 6 meses** y de inmediato
ante cualquier sospecha.

1. En una terminal: `ssh-keygen -t ed25519 -N '' -C 'api-release-deployer' -f api_release_deployer`.
2. GitHub → repo → Settings → Deploy keys → **Add deploy key**, título
   `api-release-deployer (FC 107)`, pegar `api_release_deployer.pub`, **Allow write access**.
3. `gh secret set API_RELEASE_DEPLOY_KEY --app actions < api_release_deployer`.
4. Borrar los dos archivos locales (la privada no se guarda: si hace falta, se genera otra).
5. Volver a desplegar (`deploy.yml` con «Run workflow») y comprobar que `📦 API release` empuja.
6. Borrar la deploy key vieja en Settings → Deploy keys.

El ruleset `protect-api-release-branch` deja pasar a **cualquier** deploy key del repo: no
agregar otras deploy keys con escritura.

## 7. Lo que nunca se hace

- Pegar el `.pem` o la deploy key en el chat, en H, en un issue o en un archivo del repo.
- Dar a la App permiso de **Workflows** o rol de administrador.
- Quitar `StrictHostKeyChecking=yes` o la llave pineada de `github.com` del push de
  `api-release` (la regla A08 `q)` lo impide).
- Escribir en `catalog-data` a mano: la CI solo acepta commits firmados por GitHub de la App
  (F2, T1.1 P).
