# Koop Strategic Advisory — Sistema de gestión jurídica

Aplicación interna de la firma para gestionar expedientes, tareas, documentos y clientes. Este documento describe **los flujos reales que ya están implementados y en uso**, no un plan a futuro.

## Arquitectura

| Capa | Tecnología |
|---|---|
| Backend | Node.js + Express, patrón repositorio (`src/repositories`) + feature-slice (`src/features/<dominio>/<accion>.js`) |
| Base de datos | PostgreSQL real (no Mongo, no PGlite embebido) |
| Frontend | React + Vite, monorepo Turborepo (`v2/front`), app principal en `apps/koop` |
| Almacenamiento de archivos | AWS S3, un bucket, prefijo por expediente |
| Autenticación | JWT (access token 15 min + refresh token 7 días en cookie httpOnly) |

Cada entidad de negocio usa **borrado lógico** (`active boolean`, default `true`) en vez de `DELETE` — "eliminar" un registro lo marca `active = false`, no lo saca de la base de datos. Esto es intencional (trazabilidad/auditoría) y aparece una y otra vez en los flujos de abajo.

## Roles y acceso

```mermaid
flowchart LR
    U[Usuario autenticado] --> R{Rol}
    R -->|admin| A[Acceso total:<br/>expedientes, tareas, clientes,<br/>usuarios, catálogos]
    R -->|lawyer| L[Mismo acceso operativo que admin,<br/>sin gestión de usuarios/catálogos]
    R -->|cliente| C[Portal de cliente:<br/>solo sus propios expedientes,<br/>vía id_cliente en el JWT]
```

El JWT de acceso lleva `roles` e `id_cliente` (si la cuenta está vinculada a un cliente de la firma). Un middleware de alcance (`scopeExpedientesQuery`) usa ese `id_cliente` para forzar el filtro cuando quien pide es un usuario solo-cliente — no depende de que el frontend mande el filtro correcto.

### Quién ve qué (regla general)

Todo se decide **en el servidor** (`src/middleware/clientScope.js`); esconder un botón en pantalla nunca es la protección. Lo que es de otro responde **404** (no 403), para no revelar que existe.

| Módulo | Cliente del portal | Equipo |
|---|---|---|
| Clientes (lista) | 403 | Todo el equipo |
| Clientes (ficha) | Solo la suya | Todo el equipo |
| Tareas, checklist, comentarios, adjuntos, Kanban | **403** (son trabajo interno) | Cada abogado, solo lo de sus expedientes **más las tareas que le asignaron** (delegar) |
| Notificaciones judiciales (términos) | 403 | Cada abogado, solo las de sus expedientes |
| Finanzas (honorarios, pagos, gastos, resumen) | 403 | Ver: admin, socio, contador y paralegal todo; el resto solo sus expedientes. Escribir: admin, socio, contador y abogado (el abogado solo en sus expedientes) |
| Actuaciones | Solo las marcadas `visible_cliente` (por defecto **ocultas**) | Todas las de sus expedientes |
| Audiencias | Las suyas, sin `observaciones` ni `asistentes` | Todas las de sus expedientes |
| Etapas | Nombre, estado y orden; sin notas, fecha límite ni responsable | Todo |
| Documentos | Solo los marcados `visibilidad_cliente` | Todos los de sus expedientes |
| Agenda | Sus audiencias y anuncios; **sin tareas** | La de sus expedientes |

"Equipo" = quien tiene algún rol de staff (`esStaff`). Una cuenta **sin ningún rol** (registro sin activar) tampoco entra a lo interno. Ven todos los expedientes: `admin`, `super_admin`, `socio`, `paralegal` y `secretario` (`VE_TODO_EXPEDIENTES_ROLES`); el resto solo los suyos. El `contador` no ve expedientes: su lugar es finanzas (pantalla pendiente).

**Delegar tareas:** quien recibe una tarea (`id_usuario_asignado`) la ve aunque el expediente sea de un colega y puede cambiar solo `id_estado_tarea` y `observaciones`; el resto lo controla el abogado responsable. **Eliminar una tarea** (`DELETE /tareas/:id`) es solo del `admin`: ni el abogado responsable ni el asignado pueden (403). Para elegir a quién asignar hay un servicio propio, `GET /users/equipo` (cualquiera del equipo), porque `GET /users` es solo de administradores.

**Roles:** `emprendedor` está desactivado (`roles.active = false`, migración `roles-emprendedor.sql`, una sola vez) y `POST /users/:id/roles` rechaza roles desactivados. Solo un `super_admin` puede asignar el rol `super_admin`.

**Responsable de un expediente:** `PUT /expedientes/:id` acepta `id_usuario` solo de un admin o socio, y solo hacia alguien activo del equipo.

**Eliminar conserva los archivos:** eliminar un expediente o documento solo lo marca inactivo; los archivos de S3 **no** se borran (antes se purgaban sin vuelta atrás).

**Horas en hora de Colombia:** una fecha/hora **sin zona** (`2026-11-15T09:00:00`) se interpreta como hora de Colombia (UTC-5) al guardar audiencias (`src/utils/fechas.js`); si trae zona (`...Z`) se respeta. Antes se guardaba como UTC y aparecía 5 horas corrida.

**Listas:** `GET /users?active=todos` incluye desactivados; `GET /users` y `GET /clientes` aceptan hasta `limit=1000` (antes las pantallas solo veían los primeros 50).

**Kanban:** ver y mover tarjetas de un tablero exige ser su propietario, que sea público o haber sido invitado. Cambiar su estructura (renombrar, eliminar, columnas, invitar) solo lo hace el propietario (o un admin).

**Comentarios y adjuntos:** solo quien los escribió (o un admin) puede editarlos o borrarlos.

### Quién puede llamar a la API (CORS) y límite de intentos

- **CORS** (`src/middleware/cors-origins.js`): solo se acepta la página de la propia firma (`FRONTEND_URL`, más `CORS_ORIGINS` separadas por coma). Fuera de producción también `localhost`. Una petición que **cambia** algo (POST/PUT/DELETE) desde otro origen ni se ejecuta (403). **En producción hay que definir `FRONTEND_URL` con la dirección real del front**, o el front dejará de poder llamar a la API.
- **Límite de intentos** (`src/middleware/rate-limit.js`, en memoria): login (10 fallos por cuenta y conexión cada 15 min, 100 por conexión), recuperar contraseña (5 por hora por correo) y registro (10 por hora por correo). Detrás de un proxy (Heroku) hay que definir `TRUST_PROXY=1` para que use la IP real. Se desactiva en pruebas (`NODE_ENV=test`, `RATE_LIMIT_DISABLED=1`).

---

## Flujo 1 — Registro y auto-vinculación de cliente

El punto más delicado del sistema: cuando alguien se registra desde el sitio público, el backend intenta **encontrarlo automáticamente** entre los clientes que la firma ya cargó (por cédula), sin nunca revelar si esa cédula pertenece a alguien.

```mermaid
sequenceDiagram
    participant P as Persona (público)
    participant API as POST /auth/register
    participant DB as Postgres
    participant Mail as Resend (email)

    P->>API: nombre, email, password, cédula (opcional)
    API->>DB: buscar cliente por (tipo_documento, numero_documento)
    alt cédula coincide con un cliente cargado por la firma
        DB-->>API: cliente encontrado
        API->>DB: crear/actualizar users con id_cliente vinculado
        alt el cliente tiene email de contacto en archivo
            API->>Mail: enviar link de verificación AL CORREO EN ARCHIVO<br/>(nunca al que la persona acaba de escribir)
        else sin email en archivo
            Note over API: cuenta queda pendiente de activación manual por un admin
        end
    else sin coincidencia
        API->>DB: crear users sin id_cliente, active=false
        Note over API: queda pendiente de activación manual
    end
    API-->>P: SIEMPRE el mismo mensaje genérico<br/>("revisa tu correo"), match o no
```

**Por qué la respuesta es siempre igual:** si el mensaje cambiara según hubo match o no, cualquiera podría probar cédulas al azar y usar la respuesta para averiguar quién es cliente de la firma. El link de verificación real solo lo ve quien tiene acceso a la bandeja de correo ya registrada — conocer la cédula de alguien no es suficiente para entrar a su expediente.

También reintentos: si alguien vuelve a registrarse (mismo correo o misma cédula) antes de activar la cuenta anterior, se reutiliza esa fila pendiente en vez de chocar con "el email ya existe" — un problema real que pasaba seguido con errores de tipeo.

---

## Flujo 2 — Creación de un expediente

```mermaid
flowchart TD
    Start([Nuevo Expediente]) --> S1[Paso 1: Datos básicos]
    S1 --> S1a["N° expediente = KOOP-AÑO-SECUENCIA<br/>(prefijo fijo, guiones automáticos;<br/>secuencia se sugiere sola contando<br/>expedientes activos + inactivos del año)"]
    S1a --> S1b[Cliente]
    S1b --> S1c["Calidad en el proceso — opcional<br/>(Demandante/Demandado/...)<br/>filtra las tareas automáticas,<br/>ver Flujo 3.1"]
    S1c --> S2[Paso 2: Materia del caso]
    S2 --> S2a[Tipo de proceso] --> S2b[Subtipo] --> S2c[Tipo de pretensión<br/>— el dato específico del caso]
    S2c --> S3[Paso 3: Contraparte y juzgado]
    S3 --> S3a["Contraparte *<br/>(texto libre, NO catálogo —<br/>varía en cada caso)"]
    S3a --> S3b[Juzgado/autoridad]
    S3b --> S3c[Correo del juzgado/entidad *]
    S3c --> S3d[Dirección del juzgado — opcional]
    S3d --> Submit[POST /expedientes]
    Submit --> Valid{Validación backend}
    Valid -->|falta número, materia,<br/>contraparte o correo| Error[400 — no se crea]
    Valid -->|ok| Insert[INSERT expediente]
    Insert --> Auto{"¿La materia (tipo/subtipo/pretensión)<br/>tiene plantilla de iter procesal cargada?"}
    Auto -->|sí| Etapas["Se generan automáticamente<br/>las etapas + tareas del trámite<br/>(orden real del proceso)"]
    Auto -->|no| Manual[Expediente queda creado;<br/>etapas se agregan a mano después]
    Etapas --> Done([Expediente listo])
    Manual --> Done
```

Campos obligatorios al crear: **número de expediente, cliente, materia, contraparte, correo del juzgado/entidad**. La dirección del juzgado es el único dato opcional de ese bloque.

La generación automática de etapas es *best-effort*: si la materia todavía no tiene una plantilla cargada en el catálogo de iter procesal, simplemente no genera nada — no es un error, el expediente queda creado igual.

---

## Flujo 3 — Ciclo de vida de un expediente

```mermaid
flowchart LR
    E[Expediente] --> Et[Etapas<br/>manuales o generadas desde plantilla]
    E --> Ac[Actuaciones<br/>hitos procesales]
    E --> Au[Audiencias<br/>presencial/virtual/mixta]
    E --> Doc[Documentos<br/>ver Flujo 5]
    E --> Ta[Tareas<br/>ver Flujo 4]
    E --> Rp[Radicados públicos<br/>uno por organismo externo:<br/>Rama Judicial, Fiscalía, SIUGJ...]
    E --> Est[Estado del proceso<br/>editable en línea desde el detalle]
```

Todas estas sub-entidades cuelgan de `id_expediente`. Eliminar el expediente (borrado lógico) **no** las elimina automáticamente en la base de datos — solo los documentos en S3 se limpian de verdad (ver Flujo 5); el resto queda huérfano pero invisible porque el expediente padre ya no aparece en los listados.

---

### Flujo 3.1 — Etapas por calidad (de quién es cada paso del trámite)

Un mismo trámite tiene pasos que le tocan al demandante, otros al demandado y otros al juzgado (o a ambas partes). Antes la plantilla (`iter_procesal_plantilla`) era una sola lista sin distinguir eso, así que "Generar desde plantilla" creaba tareas para pasos que no eran responsabilidad del cliente de la firma.

```mermaid
flowchart TD
    Plantilla["iter_procesal_plantilla<br/>(pasos de una materia)"] --> Tag{"¿id_calidad_actor?"}
    Tag -->|NULL| Ambos["Aplica a ambas partes / juzgado<br/>(comportamiento de siempre)"]
    Tag -->|Demandante / Demandado / ...| Propio["Le corresponde a esa calidad"]
    Exp["Expediente<br/>id_calidad_usuario (opcional)"] --> Gen["Generar desde plantilla"]
    Plantilla --> Gen
    Gen --> Full["Se generan TODAS las etapas<br/>(línea de tiempo completa, siempre)"]
    Gen --> Filter{"¿el paso es NULL o coincide<br/>con la calidad del expediente?"}
    Filter -->|sí| TareaSi["Se crea también su tarea automática"]
    Filter -->|no, es de la contraparte| TareaNo["No se crea tarea —<br/>la etapa igual queda visible como contexto"]
```

Puntos clave:

- **La línea de tiempo siempre es completa.** Lo que se filtra son las *tareas automáticas*, nunca las etapas: el equipo sigue viendo el trámite entero, solo que las tareas que le tocan a la otra parte no le llegan como pendiente.
- **Es opcional y no rompe nada existente.** Un expediente sin `id_calidad_usuario`, o una plantilla sin ningún paso etiquetado, se comporta exactamente igual que antes de esta función (se generan todas las tareas).
- **Etiquetar los pasos es trabajo jurídico**, no algo que el sistema adivine. Se hace materia por materia desde `/admin/plantillas-tramite` (roles admin y lawyer), a medida que el equipo va revisando y robusteciendo cada plantilla. `tipo_proc_subtipo_proc_tipo_pre.plantilla_revisada` es solo una marca informativa de seguimiento — no condiciona la generación.
- La pestaña **Etapas** del expediente muestra una insignia por paso: **"✓ Te corresponde a ti"** (propia), **"De la contraparte (…)"**, o ninguna (aplica a ambos / sin etiquetar).

---

## Flujo 4 — Tareas: lista y tablero Kanban unificados

Antes el Kanban era una página aparte (`/admin/kanban`) sin relación visible con la lista de tareas, aunque eran el mismo dato. Ahora es una sola pantalla con un selector de vista.

```mermaid
flowchart TD
    Tareas["/admin/tareas"] --> Toggle{Selector de vista}
    Toggle -->|Lista| L[Tarjetas con filtro,<br/>búsqueda, color por estado real:<br/>pendiente/en curso/completada/<br/>vencida/cancelada/reasignada]
    Toggle -->|Tablero| K[Kanban embebido en la misma página]
    K --> Auto["Tablero 'Mis tareas' se crea y<br/>autopobla solo la primera vez<br/>que cada usuario entra —<br/>incluida su columna final<br/>'Tareas realizadas' (cian neón)"]
    K --> Drag["Arrastrar tarjeta entre columnas<br/>(mouse-based, NO HTML5 drag nativo —<br/>el nativo resultó poco confiable con mouse real)"]
    Drag --> Sync[Actualiza el id_estado_tarea real<br/>de la tarea — no es solo visual]
    K --> Confirmar["Tarjeta Completada: botón<br/>'Confirmar terminación'"]
    Confirmar --> Final["Pasa a la columna es_final<br/>('Tareas realizadas'). El estado real<br/>NO cambia — sigue Completada,<br/>solo cambia dónde vive en el tablero"]
    K --> Click[Clic en tarjeta abre el mismo<br/>modal de edición que la Lista]
    L --> Click
```

El color de cada tarjeta/columna sale directo del catálogo real de `estado_tarea` (no es un binario hecho/pendiente inventado). Tanto la Lista como el Tablero comparten el mismo hook de datos y el mismo modal de edición — no hay dos formularios distintos que puedan desincronizarse.

Una columna se puede marcar `es_final` (hoy solo "Tareas realizadas", creada sola en todo tablero nuevo, y agregada sola —"backfill"— al primero que abra su dueño en un tablero más viejo que todavía no la tenga). Una columna así:
- Solo lista lo confirmado **dentro de la semana en curso, de lunes a domingo, hora de Bogotá** (`columna_kanban.es_final` + `tarea_kanban_position.fecha_movimiento`, filtrado en `kanban.findPosicionesByColumna`): lo de semanas anteriores no se borra, solo deja de listarse ahí; la lista de Tareas conserva todo el historial. El tablero personal no vuelve a poner esas tareas en "Completada" (`KanbanBoard.jsx`, `yaArchivada`).
- Queda **exenta de la reconciliación automática** (`KanbanBoard.jsx`): una tarjeta confirmada no vuelve sola a su columna por estado, aunque el estado real siga siendo Completada.

Al crear o editar cualquier columna, su color es libre (`columna_kanban.color`, hex `#RRGGBB`) — no hay paleta fija, se elige con un selector de color en el formulario.

---

## Flujo 5 — Documentos: subida y eliminación con S3

```mermaid
sequenceDiagram
    participant F as Frontend
    participant API as Backend
    participant S3 as AWS S3

    Note over F,API: Subida (individual o en lote)
    F->>API: POST /documentos (o /documentos/bulk, hasta 20 archivos)
    API->>API: busca el expediente para obtener su numero_de_expediente real
    loop por cada archivo
        API->>S3: PutObject en documentos/{numero_de_expediente}/{timestamp}-{nombre}
        API->>API: INSERT fila en documentos con esa key
    end
    API-->>F: { creados, errores } — un archivo fallido<br/>no tumba el resto del lote

    Note over F,API: Eliminar UN documento
    F->>API: DELETE /documentos/:id
    API->>S3: DeleteObject (la key real del documento)
    API->>API: solo si S3 confirma, marca el documento inactivo

    Note over F,API: Editar el numero de un expediente con documentos
    F->>API: PUT /expedientes/:id (numero_de_expediente distinto)
    API->>S3: renombra la carpeta completa (copiar + borrar)
    API->>API: actualiza url_storage de cada documento afectado

    Note over F,API: Eliminar el EXPEDIENTE completo
    F->>API: DELETE /expedientes/:id
    API->>API: marca el expediente inactivo (siempre)
    API->>S3: borra TODO el prefijo documentos/{numero_de_expediente}/<br/>(best-effort — no revierte el borrado del expediente si falla)
```

Esto corrigió dos problemas reales: (1) antes "eliminar" solo cambiaba `active` en la base de datos y el archivo se quedaba en S3 para siempre, visible únicamente entrando directo a la consola de AWS; (2) la carpeta en S3 se llamaba `expediente-<id interno>` (ej. `expediente-17`), que no dice nada fuera del sistema — ahora se llama como el número real del expediente (ej. `KOOP-2026-3`), y si ese número se corrige después, la carpeta se renombra sola.

---

## Flujo 6 — Gestión de clientes

```mermaid
flowchart TD
    Crear[Crear cliente] --> Check{"¿Ya existe un cliente<br/>ACTIVO con ese<br/>(tipo_documento, numero_documento)?"}
    Check -->|sí| Conflict[409 — El registro ya existe]
    Check -->|no| Insert["Se crea, aunque exista un cliente<br/>INACTIVO con el mismo documento"]
    Insert --> Edit[Editar: nombre, email, documento,<br/>teléfono — todos editables]
    Edit --> Delete[Eliminar = borrado lógico]
    Delete -.->|el documento queda libre<br/>para un cliente nuevo| Crear
```

El índice de unicidad de `(tipo_documento, numero_documento)` es **parcial** (`WHERE active`), no de toda la tabla — un cliente eliminado no bloquea para siempre volver a crear a esa misma persona si se equivocaron en un dato y tuvieron que borrar y rehacer el registro.

---

## Seguimiento diario: lista y alta en cascada

La pantalla de **Consulta diaria de procesos** muestra directamente la lista permanente. Inicia vacía y ofrece **Agregar primer proceso**; no importa todos los expedientes de la firma.

El alta sigue este orden: **cliente → expediente identificado por su radicado externo → página de consulta → modalidad**. Solo aparecen expedientes del cliente con `numero_radicado_despacho`. Se expone ese radicado en el selector, la lista, el formulario de revisión y el PDF; el número interno KOOP no se usa como radicado. El backend obtiene el número desde el expediente y crea el seguimiento en una transacción.

- Rama Judicial ofrece consulta manual o automática (6:00 a.m. de Bogotá, con el servidor funcionando).
- Fiscalía, SIUGJ, Publicaciones Procesales y SuperFinanciera ofrecen solo manual. El abogado completa el acceso/captcha en la página y registra el resultado.
- Cada fila permite abrir la página, copiar el radicado y registrar o corregir la revisión de hoy.
- La constancia PDF del día se habilita cuando todos los procesos tienen resultado. La API verifica también esa condición. Las correcciones se conservan y el PDF incluye la última versión de cada proceso.
- Retirar detiene el seguimiento desde hoy sin borrar expediente ni constancias. Agregar nuevamente el mismo expediente/portal lo reincorpora sin duplicar filas activas.
- Se eliminaron de la pantalla las secciones independientes de revisión puntual, directorio de portales y administración de lista.
- Cuando un expediente pasa a un estado terminal (`Terminado por sentencia`, `Archivado`, `Ganado` o `Perdido`), `expedientes.update` cierra solo, en ese mismo momento, todos los períodos de seguimiento abiertos de sus radicados activos — igual que un retiro manual, sin borrar nada. Mientras el expediente siga en uno de esos estados, `agregar`/`configurar` rechazan agregarlo o reactivar su seguimiento (retirarlo sigue permitido siempre). `src/db/retirar-seguimiento-terminados.sql` aplica esto mismo, una sola vez, a los expedientes que ya estaban en un estado terminal antes de que existiera esta regla.

`src/db/seguimiento-diario.sql` se aplica al iniciar. Crea una lista vacía; si existían altas implícitas de la versión anterior (sin usuario), las retira conservando el historial. Respeta las altas explícitas. La fecha de retiro es exclusiva y las fechas se calculan en Bogotá.

**Bitácora por correo.** Cada vez que se genera el PDF (`GET /api/consultas-externas/pdf`) se envía, adjunto, a `koopstrategicadvisory@gmail.com` (cambiable con `BITACORA_CORREO_A`, `no` lo apaga) usando `notificacionesCorreo.bitacoraDiaria`. No depende de `CORREO_EVENTOS`; si el envío falla o tarda más de 10 s, la descarga del PDF sigue igual.

**Historial de cada radicado.** Nada se borra: cada revisión diaria queda en `consulta_externa_diaria` (con el portal donde se hizo), cada período en `seguimiento_diario`, y desde `src/db/historial-radicado.sql` la tabla `radicado_actuacion_externa` guarda TODAS las actuaciones que el portal muestra (la Rama Judicial devuelve la lista completa; antes solo se recordaba la última), sin repetir (`huella`), y marca `carga_inicial` lo que ya existía cuando se empezó a vigilar el radicado (lo posterior es "novedad"). `GET /api/consultas-externas/radicados/:id/historial` reúne, para ese radicado y TODAS sus páginas, el seguimiento, las revisiones y los movimientos del portal. Un mismo radicado puede vigilarse en varias páginas a la vez (p. ej. SIUGJ a mano y Rama Judicial automática): cada página es una fila de la lista con su propia revisión diaria (`POST /seguimientos` con otro `organismo`).

**Contexto de cada fila de la lista.** `GET /api/consultas-externas/radicados?fecha=` trae además, por fila y reuniendo todas las páginas del mismo radicado (igual que el historial): `seguimiento_desde`, la revisión anterior al día consultado (`ultima_revision_fecha`, `_resultado`, `_usuario`, `_automatica`; la corrección más reciente de ese día), `ultima_novedad_fecha` (última `actuacion_nueva` que no es repetición, hasta ese día) y `total_revisiones` (días revisados por página, no filas: las correcciones no suman). La pantalla los muestra bajo el radicado, con un enlace directo al historial.

API: `POST /api/consultas-externas/seguimientos` recibe `id_expediente`, `organismo` y `modalidad`. `PUT /api/consultas-externas/radicados/:id/seguimiento` con modalidad `null` retira. `PUT /api/consultas-externas/radicados/:id/revision` (`organismo`, `modalidad` opcional) cambia la página donde se revisa un proceso de la lista: cierra hoy el seguimiento del portal anterior (sus constancias conservan el portal donde se revisó) y abre uno nuevo en el portal elegido, o reactiva el radicado si ya existía allí; la automática solo en Rama Judicial y con el radicado del despacho; sin `modalidad`, se conserva (o pasa a manual si el portal nuevo no es Rama). `POST /api/consultas-externas` registra un resultado del día usando `id_radicado_publico`; el servidor resuelve radicado y portal. Solo admin/roles de abogado.

La consulta automática muestra la última actuación conocida y su fecha de verificación. El abogado debe seleccionar el resultado; el sistema no asume que un texto almacenado sea una novedad.

## Flujo 7 — Consultas externas diarias y verificación automática de Rama Judicial

Cada radicado incorporado a la lista permanente debe revisarse a diario en su portal externo. El checklist muestra los seguimientos vigentes para la fecha seleccionada de expedientes y radicados activos.

```mermaid
flowchart TD
    Cron["Cron diario 6:00 a.m.<br/>(o botón manual 'Verificar Rama Judicial ahora')"] --> Buscar{"¿Ya se conoce<br/>el idProceso<br/>de este radicado?"}
    Buscar -->|no| API1["API pública Rama Judicial:<br/>Consulta por número de radicación<br/>(sin login, sin captcha)"]
    API1 --> Cache[Guarda el idProceso encontrado]
    Buscar -->|sí| API2
    Cache --> API2["API pública Rama Judicial:<br/>última actuación de ese proceso"]
    API2 --> Compara{"¿La fecha es distinta<br/>a la ya conocida?"}
    Compara -->|no/sí| Genera{"¿Hoy ya tiene registro<br/>Y no hubo novedad?"}
    Genera -->|sí, nada que hacer| Fin[Solo actualiza el cache<br/>de última actuación conocida]
    Genera -->|no: es la primera vez hoy,<br/>o apareció una actuación distinta| Registro["Genera el registro del día:<br/>fecha de actuación, actuación y anotación,<br/>a nombre de la cuenta de servicio<br/>'Sistema Koop (verificación automática)'"]
    Registro --> Humano["El abogado puede abrir 'Corregir registro'<br/>si algo no coincide con la realidad"]
```

**"Actuación nueva" solo cuando es nueva.** La revisión automática marca `actuacion_nueva` únicamente cuando el sistema detecta algo que no tenía (cambió la última actuación o apareció una no guardada en `radicado_actuacion_externa`); al día siguiente la misma actuación ya sale `sin_movimiento`. Solo la PRIMERA consulta de un radicado (no hay con qué comparar) usa una regla de recencia: nueva si es de los últimos 10 días (hora de Bogotá). `GET /api/consultas-externas/actuaciones-nuevas?dias=7` alimenta la tarjeta "Actuaciones nuevas de la semana" del escritorio: cada actuación una sola vez, con el día en que se detectó. **Filas anteriores a este cambio:** durante un tiempo la regla de los 10 días registró la misma actuación un día tras otro; cada fila lleva `consulta_externa_diaria.repeticion`: `false` el día en que la actuación aparece de verdad (cambia la fecha conocida) y `true` en los días siguientes en que solo se repite. Las repeticiones **no se borran** (cada día queda constancia de la revisión), pero el historial del radicado las pliega en una sola tarjeta, y ni "con novedad" ni las métricas (`resultados_30d`, `actuaciones_nuevas_por_mes`) ni el correo las cuentan como novedad. Solo la revisión automática marca la columna (la API manual la ignora). Al crear la columna, `historial-radicado.sql` marcó una sola vez las filas ya guardadas con el mismo texto que una anterior del mismo radicado.

**Por qué solo Rama Judicial:** se encontró que su portal (`consultaprocesos.ramajudicial.gov.co`) tiene una API JSON pública real detrás del formulario, sin captcha ni login. Fiscalía, SIUGJ y SuperFinanciera sí piden captcha o autenticación, así que sus radicados se siguen revisando a mano como siempre.

**Quién queda como autor del registro automático:** `consulta_externa_diaria.id_usuario` exige un usuario real (no admite NULL), así que `src/db/sistema-usuario.sql` crea una cuenta de servicio (`sistema.rama-judicial@koop.internal`, `active=false`, sin contraseña utilizable — no se puede iniciar sesión con ella) que queda como autora de estos registros. Así la bitácora deja claro cuáles revisiones las generó el sistema y cuáles un abogado real; el abogado puede corregir cualquiera con "Corregir registro" si hace falta.

---

## Flujo 8 — Correos automáticos (plantilla de KOOP + Resend)

Todos los correos salen por el mismo servicio (`src/services/email.js`, Resend) y con la misma plantilla (`src/services/plantillaCorreo.js`): encabezado y pie con el logo, como el Word "Formato escritos Koop". Las dos imágenes viajan dentro del correo (adjuntas en línea, `cid:`), así se ven sin que la aplicación esté publicada. Si cambia el logo o el diseño: `node scripts/correo/generar-imagenes.cjs` y `node scripts/correo/vista-previa.cjs` (deja los 8 correos de ejemplo en `reports/correos/`).

**Todos los avisos de la tabla están APAGADOS por defecto** (solo el correo de confirmar cuenta y el de restablecer contraseña salen siempre). Cada evento se enciende a propósito, con su nombre en `CORREO_EVENTOS` del `.env` (separados por coma, p. ej. `CORREO_EVENTOS=tarea_asignada,tarea_por_vencer`) y reiniciando el backend. Nombres: `expediente_creado`, `tarea_asignada`, `tarea_estado`, `tarea_finalizada`, `consulta_externa`, `tarea_por_vencer`, `revisor_par` y `recordatorio`. Mover tarjetas en el tablero no manda correo ni aviso.

| Evento | Quién lo recibe | Dónde se dispara |
|---|---|---|
| Registro en el sistema | La persona que se registra (confirmar cuenta) | `features/auth/register.js` |
| Creación de un expediente | El cliente (su correo del portal si lo tiene; si no, el de su ficha) | `create-expediente.js` |
| Nueva tarea asignada | El asignado (también si la reasignan a otra persona) | `create-tarea.js`, `update-tarea.js` |
| Cambio de estado de una tarea | El asignado y quien la creó | `update-tarea.js` |
| Finalización de una tarea | Quien la creó, el responsable del expediente y el asignado | `update-tarea.js` |
| Actualización por consultas externas | El abogado responsable del expediente | `verificarRamaJudicial.js` (solo con una actuación realmente distinta a la conocida) y `create-consulta.js` |
| Tarea cerca de finalizar | El asignado: vence hoy o en los próximos 2 días | cron diario 7:30 a. m. (`index.js`) |
| Recordatorio del calendario | Su responsable (o quien lo creó), a la hora marcada o con la anticipación elegida (`aviso_minutos_antes`) | cron **cada minuto** (`index.js` → `enviarRecordatorios`); evento `recordatorio` |
| Tarea finalizada asignada a un revisor par | El revisor | Plantilla lista (`tareaRevisorPar`), sin disparador todavía |

**Recordatorios:** el asunto lleva el título y el cuándo (`⏰ Título — hoy 3:00 p. m.`) y la vista previa el expediente y el detalle, que es lo que se alcanza a leer en la notificación del celular. Cada uno sale una sola vez (`aviso_enviado_at`); si se cambia la fecha, la hora o el "avisar antes" vuelve a quedar pendiente; sin hora se toma como las 8:00 a. m.; y pasadas 24 horas de su hora ya no se envía. La revisión diaria de "tarea por vencer" (7:30 a. m.) sigue en el código pero apagada: no está en `CORREO_EVENTOS`.

Reglas: el correo **nunca** frena ni rompe la acción (se envía sin esperar y un fallo solo queda en la terminal); a quien hizo la acción no se le avisa de lo suyo; solo a cuentas activas con correo y sin repetidos; sin `RESEND_API_KEY` no se envía nada. El aviso de tareas por vencer se manda **una sola vez por fecha límite** (columna `tareas.aviso_vencimiento_para`; si cambian la fecha, avisa de nuevo). Todo texto que escriben las personas se escapa en la plantilla.

---

## Otros módulos del backend

Implementados como CRUD (crear/listar/ver/editar/eliminar) sobre su propia tabla, montados en `src/index.js`:

| Módulo | Qué gestiona |
|---|---|
| `iter-procesal` | Catálogo de "plantillas de trámite" (orden real de etapas y tareas por tipo de proceso) — es lo que usa el Flujo 2 para autogenerar etapas |
| `actuaciones` | Hitos procesales dentro de un expediente |
| `audiencias` | Audiencias programadas/celebradas, con modalidad y resultado |
| `notificaciones` | Notificaciones judiciales/administrativas ligadas a un expediente |
| `consultas-externas` | Registro de consultas hechas a portales externos (Rama Judicial, etc.) y sus PDFs |
| `financiero` | Honorarios, pagos y gastos por expediente, con resumen |
| `colaboracion` | Comentarios, adjuntos, etiquetas y dependencias entre tareas |
| `catalogos` | Catálogos param con CRUD genérico (roles, tipo de proceso, prioridad, tipo de documento, etc.) |

Estos módulos tienen API completa en el backend; este documento se enfoca en los flujos de negocio (1–6) que están además construidos y verificados de punta a punta en el frontend.

---

## Convenciones que vale la pena conocer

- **`numero_de_expediente`** siempre tiene el formato `KOOP-AÑO-SECUENCIA`, armado por el frontend a partir de dos campos separados — nunca texto libre.
- **`contraparte`** en expediente es texto plano, no un catálogo — se escribe cada vez porque varía caso a caso.
- Los identificadores numéricos de Postgres (`bigint`) llegan como **strings** en JSON; las comparaciones en frontend usan `String(a) === String(b)`, nunca `===` directo.
- Todas las claves de S3 siguen el patrón `documentos/{numero_de_expediente}/{timestamp}-{nombre-sanitizado}` (ej. `documentos/KOOP-2026-3/...`) — es lo que permite purgar por prefijo al borrar un expediente completo, y renombrar la carpeta si el número de expediente cambia.

---

## Pruebas, reporte y manual (cómo se entrega un cambio)

Todo cambio (funcionalidad, corrección, flujo) se entrega con **pruebas, reporte de pruebas y manual de usuario al día**. El procedimiento paso a paso y las plantillas están en `.claude/skills/entrega-koop/` (y resumidos en `CLAUDE.md`).

| Capa | Dónde | Cómo correrla |
|---|---|---|
| Unitarias (backend) | `__tests__/features` | `npm test` |
| Funcionales e integración (backend, Postgres en memoria) | `__tests__/functional`, `__tests__/integration` | `npm run test:functional` |
| Navegador (E2E, Playwright, instancia aislada) | `v2/front/apps/koop/e2e` | `pnpm test:e2e` (desde `apps/koop`) |
| Manual de usuario (capturas + PDF) | `v2/front/apps/koop/docs/manual` | `pnpm manual` (desde `apps/koop`) |

**Todo junto, con reporte:** `npm run verificar` → genera `reports/reporte-de-pruebas.html` (y `.md`), con el resultado por capa, cada prueba y un aviso si el manual quedó atrás de la interfaz. Con `-- --con-manual` también regenera el manual; con `-- --sin-e2e` corre solo el backend. El E2E necesita Docker Desktop abierto. GitHub Actions corre `npm run test:all` en cada push.
