# Ensayo general de compra y su limpieza

Cómo probar la tienda de punta a punta con pagos de prueba (sandbox) y dejarla limpia después
(FC 097, K-84). Cierra el punto Y8 de la lista de salida a producción de los pagos
(`protocols/annex/security/ENV_PROMOTION.md` §4) y la comprobación pendiente de K-74: que la
tarjeta guardada queda con `allow_redisplay = always`.

> **Este ensayo NO autoriza el paso a producción real.** Cambiar a pagos reales (`PAYMENTS_MODE=live`)
> es otro acto, con la firma soberana de Ω en el chat (Y11 de `ENV_PROMOTION` §4) y el
> procedimiento de `payments-credentials.md` §3. Tampoco cubre la cotización real de DHL (K-90) ni
> las cuentas de negocio de Stripe y Mercado Pago (K-26): esas esperan a que Ana Karen entregue sus
> datos y credenciales.

## Antes de empezar

- Quien ensaya: el Dueño (Ω) o quien él indique, con su cuenta y segundo factor.
- **Todo lo que se cree en el ensayo es de prueba y se borra al final.** Anota en la tabla de
  evidencia cada identificador que crees (producto, tarifa, pedidos), para retirarlo en el paso 7.
- Mientras dure el ensayo no deben entrar pedidos reales. Si por cualquier razón los hubiera, la
  limpieza se hace con `--orders` (lista exacta) y nunca con `--all-test`.
- La limpieza solo borra pedidos marcados como de prueba (`is_test = 1`). En modo sandbox, los
  pedidos en línea y las ventas de mostrador nacen así; en modo `live` nacen reales y la purga se
  niega a tocarlos.

## Paso 1. Comprobar que la tienda está en modo de prueba

1. Entra a Administración con tu sesión de administrador y el código del autenticador, y abre la
   tarjeta **Operación de la tienda** (`{area}operacion/`, FC 099), pestaña **Pagos**. La cabecera del
   panel muestra además la insignia **Modo de pruebas** mientras la tienda cobra en sandbox.
2. Debe decir modo **Pruebas**, y **Responde** en cada procesador configurado (Stripe y Mercado Pago).

Si la consola no carga, en el mismo navegador abre una pestaña nueva y pega
`https://apiv1.yekora.mx/v1/admin/payments/health`: debe decir `mode: sandbox` y `status: ok`.

Evidencia: una captura de la pestaña Pagos (o la respuesta guardada). Si dice **Real** (`live`),
**detente**: el ensayo no se hace en modo real.

## Paso 2. Producto y tarifa de prueba

1. En la consola de catálogo crea un producto para el ensayo, con existencias suficientes y un
   nombre que lo distinga (por ejemplo «PRUEBA – no comprar»), y publica los cambios. La consola no
   tiene una casilla de «producto de prueba»: lo que marca los pedidos como de prueba es el modo
   sandbox. Anota su SKU y el stock inicial.
2. Carga una tarifa de envío de prueba para la zona que vas a usar (la tarifa real de DHL llega con
   K-90). Anota su nombre.

Evidencia: SKU, stock inicial y nombre de la tarifa.

## Paso 3. Compras con Stripe y con Mercado Pago, y sus correos

1. Compra el producto de prueba pagando con tarjeta de prueba de Stripe (`4242 4242 4242 4242`,
   cualquier fecha futura y CVC), y otra vez con Mercado Pago sandbox (transferencia o saldo de
   prueba).
2. Comprueba que el webhook llega y que cada pedido pasa a `PAID` en la consola de pedidos.
3. Comprueba los correos del pedido: uno en `es-MX` y otro en `en` (cambia el idioma de la cuenta
   o de la compra).

Evidencia: números de pedido, estado `PAID` y captura o texto de los correos.

## Paso 4. Tarjeta guardada y pago rápido (cierra K-74)

1. Con una cuenta de comprador, haz una compra con tarjeta marcando guardarla.
2. En el panel del procesador de pruebas confirma que el método de pago quedó con
   `allow_redisplay = always`.
3. Haz una segunda compra con el pago rápido y comprueba que la tarjeta guardada aparece y cobra.

Evidencia: el valor de `allow_redisplay` y el número del segundo pedido.

## Paso 5. Entrega, devolución, reembolso y factura

1. Prepara, envía y entrega uno de los pedidos (guía de prueba).
2. Pide una devolución y llévala hasta `REFUNDED`, **una vez con reposición al inventario**
   (`restock`). Quien prepara y quien confirma son personas distintas.
3. En otro pedido pide la factura (CFDI) con datos de prueba y sube un XML y un PDF de ejemplo.

Evidencia: números de pedido, la devolución en `REFUNDED` y la factura subida.

## Paso 6. Venta de mostrador

1. Abre un turno de caja y haz una venta con efectivo y otra con terminal manual (comprobante y
   folio de prueba). En modo sandbox esas ventas quedan marcadas como de prueba.
2. Imprime o abre el recibo y cierra el turno.

Evidencia: números de venta y el cierre de turno.

## Paso 7. Limpieza

1. Enciende el runner `yekora-db` (`C:ctions-runner-yekora\`), como para una migración.
2. En GitHub → Actions → **🧪 Sandbox Purge (PROD)** → _Run workflow_ con `action: dry-run` (deja
   `orders` vacío; solo si hay pedidos reales mezclados pon la lista exacta, separada por comas).
   Aprueba `production-db`. No borra nada.
3. Revisa en el resumen los conteos: pedidos, líneas, eventos de pago, devoluciones y sus líneas,
   solicitudes de factura, facturas y correos en cola. Deben coincidir con lo que anotaste. Copia la
   huella (`[FINGERPRINT]`).
   Si se niega (`STORE_IS_LIVE`, `LIVE_ORDER_IN_BATCH`, `LIVE_EVENT_IN_BATCH`,
   `UNSETTLED_ORDER_IN_BATCH`…), **no borró nada**. El resumen no muestra números de pedido: el que
   causa el rechazo se ve en la consola de pedidos, o con el comando local en seco.
4. **Respaldo previo**: el botón lo toma y lo verifica solo antes de borrar. Vuelve a _Run
   workflow_ con `action: execute`, pega la huella en `expected_fingerprint` y aprueba. Si el lote
   cambió desde que lo viste (`BATCH_CHANGED_SINCE_PREVIEW`), no borra nada: repite el dry-run.
   **Guarda la salida completa** del resumen (fecha y conteos; no lleva datos personales) en el
   registro de evidencia, y apaga el runner.

   Si el botón no está disponible, el mismo trabajo a mano: confirma un respaldo reciente
   (`backup-disaster-recovery.md`) y, con las variables de conexión de la base (las de
   `scripts/migrateDb.ts`: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`) y
   `PAYMENTS_MODE=sandbox`, corre primero en seco:

   ```
   bun scripts/purgeSandboxOrders.ts --all-test
   ```

   (o `--orders YEK-2026-XXXXXXXX,…` con la lista exacta). Revisados los conteos, el mismo comando
   con `--execute`.

5. **Inventario**: la purga no toca las existencias. La línea `[STOCK]` dice cuántas unidades
   salieron del inventario (ya restadas las que volvieron por devoluciones con reposición). Si es
   mayor que cero, corrige el inventario con un movimiento de Kardex en la consola de inventario
   (nunca con SQL a mano), con el motivo «ensayo K-84».
6. Retira (no se borra) el producto del paso 2, publica los cambios y quita la tarifa de prueba.

Evidencia: el resumen del dry-run, el de `execute` y el movimiento de Kardex.

## Paso 8. Comprobación final

1. La consola de pedidos no muestra ningún pedido de ensayo.
2. La consola de retención (`/cuenta/retencion`) no cuenta pedidos de ensayo.
3. La cola de correos (`outbox_events`) no tiene eventos pendientes de pedidos que ya no existen.
4. El stock del producto de prueba coincide con el de antes de empezar, o el producto está retirado.

Evidencia: una captura o consulta de cada punto.

## Mantenimiento durante un despliegue (FC 099)

Si un redespliegue del ensayo (por ejemplo, tras cambiar el modo de pagos) debe hacerse con la
tienda en pausa, hay dos caminos:

1. **Desde el panel:** `{area}operacion/`, pestaña **Mantenimiento**. Motivo, mensaje público en
   español e inglés, duración de 5 a 240 minutos y el código del autenticador. Se apaga sola al
   vencer, o antes con **Desactivar** y un código nuevo.
2. **Desde el despliegue:** en GitHub, Actions → **🚀 Yekora Deployment** → _Run workflow_ en
   `main`, con la casilla `maintenance_window` marcada. El job `api-release` abre una ventana de
   15 minutos antes de publicar la API y la cierra cuando la nueva pasa su prueba de humo. Si el
   despliegue falla a medio camino, la ventana vence sola a los 15 minutos. Un `push` a `main` nunca
   abre ventana: la casilla viene desmarcada.

El despliegue nunca pisa ni apaga una ventana abierta desde el panel. El segundo camino aplica desde
el despliegue siguiente al pase de F1 a producción (V.0.111.1) y pide el mismo
`MAINTENANCE_DEPLOY_TOKEN` (32 caracteres o más) en la app Node.js de Hostinger y como secreto del
repositorio en GitHub; sin él, el job se detiene antes de publicar y lo dice.

Durante la ventana, el sitio sigue en línea con un aviso, la mochila se puede armar pero el pago
espera, el mostrador no vende ni devuelve (turnos y caja sí), y los pedidos pendientes de pago no
vencen.

## Cuando termine

Guarda la tabla de evidencia fuera del repositorio. El ensayo cierra el punto Y8; el paso a
producción real (Y11) sigue esperando la firma de Ω y las cuentas de K-26.
