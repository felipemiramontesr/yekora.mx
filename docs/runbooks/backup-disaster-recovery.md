# Procedimiento R · Respaldos y recuperación ante desastres

Cómo se respalda la base de Yekora, cuánto se puede perder y en cuánto tiempo se recupera, y
cómo restaurar un respaldo real (FC 090, K-50; cierra K-12 #1). La restauración nunca toca la
base de producción: siempre va a una base local de trabajo (`yekora_restore`).

## 1. Objetivos

| Objetivo                             | Valor                                                | Cómo se mide                                                                       |
| ------------------------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **RTO** (tiempo de recuperación)     | ≤ 15 min (900 000 ms): descifrar y cargar en MariaDB | `restoreDbBackup.ts` cronometra el descifrado y la carga y falla si pasa de 15 min |
| **RPO** (datos que se pueden perder) | ≤ 1 h (3 600 000 ms)                                 | `backup-rpo-check.yml` cada hora, con la marca `createdAt` del respaldo más nuevo  |

## 2. Las tres capas de respaldo

1. **Respaldo horario cifrado** (FC 090, la red principal del RPO). Un cron de Hostinger corre
   `scripts/hourlyBackup.ts` cada hora: `mysqldump | gzip`, cifrado en `YEKORA_HYB_V1` con la
   **clave pública**. Guarda las últimas 48 copias (dos días). Hostinger no tiene la clave privada,
   así que nadie que entre al servidor puede abrir esas copias.
2. **Respaldo diario de Hostinger** (segunda red). Lo hace el panel de Hostinger una vez al día a
   una hora variable; entre dos puntos pueden pasar ~34 h, y guarda 25 días. No cumple el RPO de
   1 h por sí solo: sirve si se pierden las copias horarias.
3. **Respaldo antes de cada migración** (`db-migrations.yml`). `YEKORA_GCM_V1` con
   `DB_BACKUP_ENCRYPTION_KEY`, guardado como artifact del run.

## 3. Formatos

| Formato            | Dónde                     | Llave para abrirlo                                                                         |
| ------------------ | ------------------------- | ------------------------------------------------------------------------------------------ |
| `YEKORA_GCM_V1`    | Respaldos antes de migrar | `RESTORE_BACKUP_KEY` (el secreto compartido, el mismo valor de `DB_BACKUP_ENCRYPTION_KEY`) |
| `YEKORA_HYB_V1`    | Respaldo horario          | `RESTORE_PRIVATE_KEY`: la clave privada RSA en PEM, o la ruta al archivo                   |
| openssl `Salted__` | Respaldos de FC 008–009   | `RESTORE_BACKUP_KEY` y `OPENSSL_BIN`                                                       |

`YEKORA_HYB_V1` guarda: el nombre del formato, `createdAt` (hora UTC del servidor tomada **antes**
del volcado, en ms), la llave AES envuelta con RSA-OAEP-SHA256, el IV, el contenido cifrado con
AES-256-GCM y la etiqueta. **Toda la cabecera, incluida `createdAt`, la autentica GCM**: si alguien
cambia un byte de la marca o del contenido, la etiqueta falla y no se escribe nada.

## 4. De dónde sale la edad del respaldo

- La edad es `hora del runner de GitHub (UTC) − createdAt`. No se usa la hora de descarga ni el
  `mtime` del archivo: un respaldo viejo descargado ahora seguiría pareciendo nuevo.
- Si el reloj del servidor va adelantado hasta 5 min, la edad cuenta como 0. Si va más adelantado,
  la edad sale negativa y el chequeo falla (`DR_RPO_EXCEEDED`).
- El nombre del archivo lleva la misma marca (`yekora_<createdAt ISO>.sql.gz.hyb`, por ejemplo
  `yekora_20261205T130000.000Z.sql.gz.hyb`) y el workflow exige que nombre y cabecera coincidan.
- `backup-rpo-check.yml` corre al minuto 15 de cada hora, baja la copia más nueva y decide con
  `bun scripts/hourlyBackup.ts --verify <archivo>`: `DR_RPO_COMPLIANT`, `DR_RPO_EXCEEDED` o
  `DR_NO_BACKUP_EVIDENCE` (sin copia, de menos de 1 KB, sin cabecera `YEKORA_HYB_V1`, o con nombre
  y cabecera distintos). Si no cumple, la corrida queda en rojo. La copia cifrada se guarda como
  artifact 3 días.

**Límite honesto.** `backup-rpo-check.yml` no tiene la clave privada, así que lee `createdAt` en
claro y **no puede comprobar la etiqueta GCM cada hora**. Quien controle el servidor podría escribir
una marca falsa (igual que podría dejar de respaldar). La autenticidad de la marca se comprueba en
cada restauración `--from` de Ω y en el simulacro del CI, que altera un byte de la cabecera y exige
el rechazo.

## 5. Las llaves

- El par RSA lo genera Ω en su equipo. La **clave privada** se queda solo con Ω, en su gestor de
  contraseñas: nunca en Hostinger, en el repositorio, en GitHub Actions ni en un mensaje.
- La **clave pública** es la única que va a Hostinger, para cifrar.
- `RESTORE_BACKUP_KEY` y `RESTORE_PRIVATE_KEY` se ponen solo para el comando de restauración; no
  viven en `.env.local`.
- El workflow horario baja las copias con su **propia llave SSH** (`BACKUP_SSH_PRIVATE_KEY`),
  limitada con `rrsync -ro` a la carpeta de respaldos: sin shell y sin escritura. Nunca usa la llave
  del deploy, que solo llega a `public_html`. Cada corrida lo comprueba (sonda A1) antes de bajar.

## 5.1 Activación del respaldo horario (F2, con Ω)

Nada de esto se toca en Hostinger sin la aprobación de Ω.

1. Ω genera el par RSA de 3072 bits en su equipo y guarda la privada en su gestor.
2. En Hostinger, fuera de `public_html`: la carpeta de respaldos, la clave pública y un archivo de
   entorno con permisos `600` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`,
   `MYSQLDUMP_BIN`, `BACKUP_PUBLIC_KEY`, `BACKUP_DIR`).
3. El script llega con cada despliegue de la API: la rama `api-release` lleva `hourlyBackup.mjs`
   junto a `index.js`. El cron de cada hora corre
   `node --env-file=<archivo de entorno> <carpeta de la app>/hourlyBackup.mjs`. Escribe la copia
   como `.partial` y la renombra solo cuando está completa; si `mysqldump` falla no queda nada.
4. La llave SSH de respaldos se agrega con `rrsync -ro <carpeta de respaldos>`, y en GitHub se
   guarda como el secreto `BACKUP_SSH_PRIVATE_KEY`.
5. Con la primera copia en el servidor, Ω crea la variable del repositorio
   `DR_HOURLY_BACKUP_ACTIVE = true`. Hasta entonces el workflow no corre, para no quedar en rojo
   sin nada que revisar.

## 6. Restaurar un respaldo real (`--from`)

Solo Ω, en su equipo, hacia una base local de trabajo.

1. Descarga el respaldo: el artifact del run (`db-migrations.yml` o `backup-rpo-check.yml`) o una
   copia horaria de Hostinger.
2. Prepara el entorno local: `DB_HOST=localhost`, `DB_NAME=yekora_dev`,
   `RESTORE_DB_NAME=yekora_restore`, `MYSQL_BIN=C:\xampp\mysql\bin`.
3. Pon la llave del formato solo para este comando:
   - `YEKORA_GCM_V1`: `RESTORE_BACKUP_KEY=<secreto>`
   - `YEKORA_HYB_V1`: `RESTORE_PRIVATE_KEY=<ruta al .pem>`
4. Corre `bun scripts/restoreDbBackup.ts --from <archivo> --expect-tables <n>`.
5. Lee la salida:
   - `[RPO]` (solo `YEKORA_HYB_V1`): `createdAt` y su edad; es informativo, una restauración puede
     ser de cualquier edad.
   - `[OK]`: tablas y filas restauradas.
   - `[MEDIA]`: imágenes, bytes y cuántas ya no coinciden con su SHA-256 (debe ser 0).
   - `[PARITY]`: la huella estructural; compárala con `EXPECTED_FINGERPRINT` de `deploy.yml`.
   - `[RTO]`: tiempo de descifrado y carga.
6. El comando sale con error si la llave no abre el archivo, si un byte fue alterado (incluida la
   marca `createdAt`), si una imagen no coincide con su SHA-256 o si pasó de 15 min.
7. Solo después de revisar la copia en `yekora_restore` se decide si y cómo llevarla a producción,
   desde el equipo autorizado.

## 7. El simulacro del CI (`--rehearse`)

En cada despliegue, el job `database-validation` de `deploy.yml` migra `yekora_ci` en MariaDB
11.8.9, la siembra con `scripts/seedDrFixture.ts` (tablas de negocio y 6 imágenes de 200 KB,
1.2 MB) y corre `bun scripts/restoreDbBackup.ts --rehearse --min-media 6`. El simulacro:

1. Respalda la base y la cifra en los dos formatos, con llaves creadas solo para esa corrida.
2. Altera un byte dentro del contenido cifrado de cada formato y uno de `createdAt` en
   `YEKORA_HYB_V1`, y exige que los tres se rechacen sin escribir nada.
3. Restaura la copia `YEKORA_HYB_V1` en `yekora_restore` y compara tablas, filas por tabla, cada
   imagen contra su SHA-256 (al menos 6) y la huella estructural.
4. Imprime `[DR_DRILL_CERTIFIED]` o el código que falló (`DR_TAMPER_GUARD_FAILED`,
   `DR_ROW_COUNT_MISMATCH`, `DR_MEDIA_INTEGRITY_FAILED`, `DR_SCHEMA_DRIFT`, `DR_RTO_EXCEEDED`).

Ensayo local de F0 (2026-12-05, XAMPP MariaDB, `yekora_ci` → `yekora_restore`): 56 tablas con las
mismas filas, 6 de 6 imágenes (1 228 800 bytes, 0 distintas), misma huella
(`6299a5f62c530074813ce4bb374d75fb`, 1020 elementos), descifrado y carga en 2.4 s,
`[DR_DRILL_CERTIFIED]`. Con `--min-media 7` falla con `DR_MEDIA_INTEGRITY_FAILED`.

## 8. Forks y pull requests externos (K-12 #2)

Los workflows con secretos no corren para pull requests de forks. **K-12 #2 sigue abierta**: falta
probarlo con una cuenta de GitHub externa que abra un PR desde un fork.

## 9. Evidencia K-12 #1 (corrida obligatoria de Ω)

Pendiente de F2. Se registra aquí: fecha, archivo y formato, tablas restauradas, imágenes y su
verificación, huella y tiempo medido de descifrado y carga.
