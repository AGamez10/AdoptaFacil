# Envíos del café con Skydropx

Estado: integrado en código (PR de envíos Skydropx). Apagado hasta que se configuren las
variables `SKYDROPX_*` en el `.env` de la API. Mientras esté apagado, el café cobra el envío fijo
de cada lote, como antes.

## Qué ve el comprador

1. En `/c/:code` escribe departamento (lista fija), ciudad y, si lo sabe, código postal. Si lo deja
   vacío, la API lo pone según la ciudad (Skydropx Colombia lo exige): tabla de los 1.122 municipios
   en `apps/api/src/modules/coffee/colombia-postal-codes.data.ts` (GeoNames, CC BY 4.0, el código
   más bajo de cada municipio). Si no reconoce la ciudad, usa el de la capital del departamento.
2. Toca **Calcular envío**: la API cotiza en vivo con Skydropx y muestra hasta 4 opciones
   (paquetería, servicio, días hábiles y precio), con la más económica preseleccionada.
3. Paga en Mercado Pago el café + la tarifa elegida. El precio va firmado por el servidor
   (HMAC, 60 min, ligado al lote, las bolsas y el destino): el navegador no lo puede cambiar.
4. Al confirmarse el pago, la guía se compra sola (`SKYDROPX_AUTO_LABEL`, encendido por defecto).
5. Le llega el correo **"Tu café ya tiene guía"** con el número y el enlace de rastreo.
6. En `/cafe/pedido/:reference` ve los pasos (pagado → guía → en camino → entregado), el número de
   guía, el botón **Rastrear mi paquete** (página de Skydropx con la marca) y los movimientos.
7. Al entregarse le llega **"Tu café llegó"** con el recordatorio del aporte a su campaña.

## Qué ve el equipo (Panel → Café → Pedidos)

- Paquetería, servicio, estado del envío, número de guía, enlace al rastreo y **PDF de la guía**
  para imprimir y pegar en la caja.
- **Generar guía Skydropx** si la automática falló (p. ej. sin saldo) o si `SKYDROPX_AUTO_LABEL=false`.
- **Actualizar rastreo** para releer el estado al instante.
- El error de Skydropx, si lo hubo, aparece en el pedido.

## Configuración (servidor)

1. Skydropx → **Conexiones → API**: crear credenciales y copiar `client_id` y `client_secret`.
2. En el `.env` de la API (nunca en el chat ni en el repositorio):

```env
SKYDROPX_BASE_URL=https://pro.skydropx.com.co     # cuenta de Colombia; sandbox: https://sb-pro.skydropx.com.co
SKYDROPX_CLIENT_ID=<client_id>
SKYDROPX_CLIENT_SECRET=<client_secret>
SKYDROPX_WEBHOOK_TOKEN=<openssl rand -hex 24>
SKYDROPX_AUTO_LABEL=true
SKYDROPX_TRACKING_URL=<URL de "Compartir URL" de la página de rastreo>?guia={tracking}
# Bodega de origen
SKYDROPX_ORIGIN_NAME=AdoptaFácil
SKYDROPX_ORIGIN_COMPANY=AdoptaFácil
SKYDROPX_ORIGIN_PHONE=<celular>
SKYDROPX_ORIGIN_EMAIL=<correo>
SKYDROPX_ORIGIN_STREET=<dirección>
SKYDROPX_ORIGIN_NEIGHBORHOOD=<barrio>
SKYDROPX_ORIGIN_CITY=<ciudad>
SKYDROPX_ORIGIN_DEPARTMENT=<departamento>
SKYDROPX_ORIGIN_POSTAL_CODE=<6 dígitos; si falta, se usa el de la ciudad de la bodega>
# Caja: cm para hasta 2 bolsas (crece en alto cada 2) y gramos del empaque
SKYDROPX_PARCEL_CM=25x18x10
SKYDROPX_PACKAGING_GRAMS=150
```

La cotización solo se enciende si están las credenciales **y** la dirección de origen completa
(calle, ciudad, departamento, celular y correo). Si falta algo, la API lo avisa al arrancar.

3. Skydropx → **Conexiones → Webhooks → Crear webhook**:
   - **Nombre:** `AdoptaFácil café`.
   - **URL:** `https://adoptafacil.org/api/coffee/webhooks/skydropx` (la API pública de producción).
   - **Sección:** envíos (shipments). **Eventos:** todos los de estado y rastreo del envío.
   - **Método de autenticación:** Header `Authorization` con `Bearer <token>`. El valor que va
     después de `Bearer ` se copia tal cual en `SKYDROPX_WEBHOOK_TOKEN` del `api.env` (y se
     reinicia la API). Debe tener al menos 24 caracteres.
   - Guardar y **Probar API** (debe responder 200; con el token equivocado responde 404).
     Skydropx no documenta una firma verificable, así que el cuerpo del webhook no se cree: solo
     indica qué envío cambió (`data.id` o el número de guía), y la API relee el estado con sus
     credenciales. Si el aviso no se puede atar a un pedido, relee los envíos en curso. Además,
     cuando el comprador abre su pedido, el rastreo se relee si tiene más de 20 minutos.
     (También sirve la URL con el token al final: `/coffee/webhooks/skydropx/<token>`.)
4. Saldo: cada guía se paga del saldo prepagado de Skydropx. Sin saldo, la guía queda como
   "Guía sin generar" y el panel muestra el error.

## Página de rastreo con la marca

Skydropx → **Página de rastreo**:

- Logo: subir `apps/web/public/icon-512.png` (o el logo horizontal de la marca).
- CSS: pegar completo [`skydropx-pagina-rastreo.css`](./skydropx-pagina-rastreo.css). Usa la
  crema, el teal y el amarillo de la marca, con contraste AA. El bloque navideño del final se
  borra en enero.
- **Compartir URL** → copiar la URL a `SKYDROPX_TRACKING_URL` (con `{tracking}` donde va la guía,
  si la página acepta la guía en la URL; si no, se deja la URL sola).
- Correo electrónico y Link de pedido: activar el correo de Skydropx es opcional; AdoptaFácil ya
  manda los suyos con la plantilla de marca (Panel → Correos: `coffee.shipment_on_the_way` y
  `coffee.shipment_delivered`, editables).

## Antes de encender en producción (verificar en sandbox)

La referencia oficial (`pro.skydropx.com/es-MX/api-docs`) no es pública para robots, así que los
campos se tomaron del centro de ayuda de Skydropx y de integraciones abiertas de Skydropx PRO.
Con credenciales de sandbox, hacer una compra completa y revisar:

- [ ] Que la cotización a Colombia acepte `area_level1` = departamento y `area_level2` = ciudad
      tal como los escribe el comprador (p. ej. "Bogotá D.C." / "Bogotá"), con y sin código postal.
- [ ] Que `POST /api/v1/shipments` acepte el bloque `packages` (o ajustar el cuerpo en
      `apps/api/src/modules/coffee/skydropx.client.ts`, función `createShipment`).
- [ ] Que la respuesta traiga el número de guía y el PDF (`included[].attributes.tracking_number`
      y `label_url`).
- [ ] Que `GET /api/v1/shipments/tracking?tracking_number=&carrier_name=` devuelva los movimientos.
- [ ] Que el webhook de prueba llegue y el pedido cambie de estado.

## Datos personales

La dirección, el nombre, el celular y el correo del comprador solo viajan a Skydropx para crear
la guía (autorización de tratamiento del checkout). La página pública del pedido no muestra datos
del comprador ni el PDF de la guía. La bitácora registra solo la referencia y el estado.
