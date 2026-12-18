# Perdidos y encontrados

Fecha: 14 de diciembre de 2026. Estado: construido y apagado por defecto (`FEATURE_LOST_FOUND`).

## Qué es

Avisos públicos de animales **perdidos** (los publica su familia) y **encontrados** (los publica quien lo recogió: una persona o una fundación). Está pensado para los picos reales: la pólvora de diciembre (7, 24 y 31) y emergencias como sismos o inundaciones, cuando la gente busca a sus animales en grupos de WhatsApp y Facebook sin un lugar común.

También es una puerta de entrada para fundaciones: pueden publicar gratis los animales que reciben, y su aviso enlaza a su portal cuando la organización está aprobada.

## Rutas

| Web                    | Quién                    | Qué                                                      |
| ---------------------- | ------------------------ | -------------------------------------------------------- |
| `/perdidos`            | Cualquiera, sin cuenta   | Avisos activos por tipo, especie y ciudad; reencuentros  |
| `/perdidos/:id`        | Cualquiera, sin cuenta   | Ficha, compartir por WhatsApp, cartel descargable con QR |
| `/perdidos/publicar`   | Con cuenta               | Formulario de publicación                                |
| `/mis-avisos`          | Con cuenta               | Volvió a casa, renovar 30 días, cerrar                   |
| `/plataforma/perdidos` | PlatformAdmin/SuperAdmin | Avisos reportados u ocultos: restaurar u ocultar         |

API: `GET /public/lost-found`, `GET /public/lost-found/:id`, `POST /lost-found/photos`, `POST /lost-found`, `GET /lost-found/mine`, `PATCH /lost-found/:id`, `GET /lost-found/:id/contact`, `POST /lost-found/:id/flag`, `GET /platform/lost-found`, `PATCH /platform/lost-found/:id/moderate`.

## Protecciones (por qué está hecho así)

- **El teléfono nunca es público.** Solo lo ve una cuenta con sesión, y cada consulta queda en la auditoría del tenant que publicó (`lost_found_report.contact_viewed`, con la cuenta que lo vio). Límite: 30 consultas por hora por cuenta. En Colombia hay extorsiones a familias que publican su número.
- **Sin recompensa.** No existe el campo, a propósito: las recompensas atraen estafas.
- **Señal particular privada.** Quien publica guarda un rasgo que no sale en el aviso, para comprobar que quien llama de verdad tiene (o es dueño de) el animal.
- **Ubicación por barrio**, nunca dirección exacta. Las fotos se limpian de metadatos (GPS, cámara) en el servidor (`image-sanitizer.ts`) y el navegador ya las reduce a 1600 px sin EXIF. Se rechazan archivos que no sean JPEG/PNG reales y dimensiones absurdas.
- **Publica al instante, la comunidad modera.** Un animal perdido no puede esperar una revisión. Cada cuenta puede reportar un aviso una vez; con **3 reportes de cuentas distintas** se oculta solo hasta que la plataforma lo revise. Nadie reporta su propio aviso.
- **Tope de avisos activos:** 3 por persona, 50 por organización. Publicar exige cuenta y tiene límite de 20 intentos por hora.
- **Vigencia de 30 días**, renovable. Al marcar "volvió a casa" o cerrar, se borra el teléfono. Los reencuentros se muestran 60 días como final feliz.
- **Una organización** solo aparece con su nombre y enlace a su portal si está **aprobada**; si no, sale como "Una organización" (nadie se hace pasar por una fundación real con una cuenta nueva). Publican Owner, Administrator y Operator.
- Consentimiento expreso (Ley 1581) obligatorio en cada aviso, registrado en la auditoría sin datos personales.
- Aviso anti-estafa visible en la ficha y el formulario, con la línea **Gaula 165**.

## Base de datos

`lost_found_reports` y `lost_found_report_flags`, con RLS `ENABLE + FORCE + tenant_isolation`. El rol de la app solo puede insertar y leer avisos bajo RLS; no puede actualizarlos ni borrarlos. Un trigger fuerza que todo aviso nazca activo, sin reportes y con 30 días. Lo público, el contacto, los reportes, las acciones de quien publicó y la moderación pasan por funciones `SECURITY DEFINER` acotadas. La vista pública nunca devuelve teléfono ni señal particular.

## Encenderlo

1. Desplegar en el VPS (`docs/operacion/DESPLIEGUE_VPS.md`, sección "Actualizar"). La migración `20261214200000_lost_found_reports` la aplica el servicio `migrate` antes de que arranque la API.
2. Poner `FEATURE_LOST_FOUND=true` en `deploy/api.env` y volver a correr el `docker compose ... up -d --wait` de esa sección.
3. Asignar a alguien la revisión diaria de `/plataforma/perdidos` en temporada (24 y 31 de diciembre).

## Fuera de alcance, a propósito

Mapa y alertas por cercanía, búsqueda por foto con IA, avisos anónimos sin cuenta, mensajería dentro de la plataforma, vista previa con foto al compartir el enlace (necesita render en servidor; por ahora se comparte el cartel).
