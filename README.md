# API y Worker para descarga de manga

API y sistema para la descarga de mangas dentro de servidor local.

## Configuracion.
Variables de entorno necesaria para la ejecucion del sistema (se muestran ejemplos):

- PORT=8001
- RABBITMQ_URL=amqp://guest:guest@localhost:5672/
- SERIES_QUEUE=series.discovered.queue
- CHAPTER_QUEUE=chapter.download.queue
- DATABASE_URL=postgresql://postgre:123456@localhost:32771/manga
- POSTGRES_USER=postgre
- POSTGRES_PASSWORD=123456 
- POSTGRES_DB=manga
- SERIES_PATH=/home/brau25/Documents/rabbitMQ/manga/

Variables opcionales del worker (se muestran los valores por defecto):

- DOWNLOAD_CONCURRENCY=4 — imagenes de un capitulo descargadas en paralelo.
- DOWNLOAD_TIMEOUT_MS=30000 — tiempo maximo por imagen.
- DOWNLOAD_ATTEMPTS=3 — intentos por imagen antes de dar el capitulo por fallido.
- MAX_RETRIES=5 — reintentos del mensaje (via cola `.retry`) antes de ir a la DLQ.
- RETRY_DELAY_MS=30000 — espera entre reintentos del mensaje.
- SHUTDOWN_TIMEOUT_MS=30000 — tiempo para terminar los mensajes en curso al apagar.
- LOG_LEVEL=info — `debug` | `info` | `warn` | `error`.
- LOG_FORMAT=json — `json` (una linea JSON por evento) o `pretty` (legible, para desarrollo).

## Instalacion.
Asegurate de clonar el repositorio. Colocate dentro del directorio donde clonaste la carpeta y ejecuta el script para la instalacion de los paquetes (El administrador de paquetes usado es PNPM).

```bash
pnpm install
```

En este punto tendras la base de datos ejecutandose en un contenedor o localmente, por lo tanto, el siguiente paso sera crear las migraciones.

```bash
pnpm run migration:up
```

Siguiente paso crear los ejecutables de TS, para eso ejecuta el script ya creado.

```bash
pnpm run build
```

Una vez realizado esto podras ejecutar la API y el Worker respectivamente.
```bash
pnpm run api

pnpm run worker
```
## API.

API construida en TypeScript con Express para la creacion del servidor.

## Caracteristicas

- API REST
- Exposicion de recursos.
- Parseo de contenido.

### Tecnologias.

- TypeScript
- Express
- node-pg-migrate
- pg

## Endpoints

### Manga
GET /manga/<br>
Obtiene todas las series almacenadas.
Respuesta esperada:
```json
[

    {

        "id": "c4ea194b-ac0a-4dd3-9096-1173e1fd3257",

        "source": "manhwa18",

        "title": "Title",

        "cover": "https://manhwa18.cc/manga/example-title",

        "serie_url": "https://manhwa18.cc/webtoon/example-title",

        "system_path": "system_path",

        "created": "2026-08-10T00:35:22.901Z",

        "update_at": "2026-08-10T00:35:22.901Z",

        "status": null

    }

]
```

### Manga/:id
GET /manga/:id <br>
Obtiene una serie en especifico.
Respuesta esperada:
```json
{

    "id": "c4ea194b-ac0a-4dd3-9096-1173e1fd3257",

    "source": "manhwa18",

    "title": "Title",

    "cover": "https://manhwa18.cc/manga/example-title.jpg",

    "serie_url": "https://manhwa18.cc/webtoon/example-title",

    "system_path": "Title",

    "created": "2026-08-10T00:35:22.901Z",

    "update_at": "2026-08-10T00:35:22.901Z",

    "status": null

}
```

### Chapter/:id
GET /chapter/:id <br>
Obtiene todos los capitulos relacionados al id.
Respuesta esperada:
```json
[

    {

        "id": "e5e45259-d256-4484-b98b-eecf682eefef",

        "serie_id": "c4ea194b-ac0a-4dd3-9096-1173e1fd3257",

        "chapter_url": "https://manhwa18.cc/webtoon/example-title",

        "chapter_number": 1,

        "system_path": "example-title/chapter-1",

        "created": "2026-08-10T00:35:23.406Z",

        "updated_at": "2026-08-10T00:35:23.406Z"

    }

]
``` 

### Chapter
GET /chapter/:id/images <br>
Obtiene todas las imagenes relacionadas al id.
```json
[

    {

        "id": "5f53e4c0-15d5-4aa3-ad7f-e3c17ec880db",

        "chapter_id": "e5e45259-d256-4484-b98b-eecf682eefef",

        "img_url": "https://manhwa18.cc/webtoon/example-title",

        "img_number": 1,

        "system_path": "/example-title/chapter-1",

        "created": "2026-08-10T00:35:23.958Z",

        "updated_at": "2026-08-10T00:35:23.958Z"

    },

    {

        "id": "a312427c-fc84-456b-85ba-8dcc10ed1d75",

        "chapter_id": "e5e45259-d256-4484-b98b-eecf682eefef",

        "img_url": "https://manhwa18.cc/webtoon/example-title",

        "img_number": 2,

        "system_path": "/example-title/chapter-1",

        "created": "2026-08-10T00:35:24.213Z",

        "updated_at": "2026-08-10T00:35:24.213Z"

    },
...
]
```

## Worker

Worker para la el consumo de mensajes, y procesamiento de descargas en segundo plano.

### Tecnologias

- TypeScript
- amqplib
- pg

### Flujo de trabajo

1. Se detecta/solicita un manga
2. Se genera un mensaje
3. RabbitMQ almacena el mensaje
4. Worker consume el mensaje
5. Worker procesa el capítulo
6. Se descargan las imágenes
7. Se almacenan en el sistema de archivos
8. Se registra la información en PostgreSQL
9. API expone los recursos almacenados

### Queue series.discovered.queue
Mensaje esperado:
```json
{
    "event": "series.discovered.queue",
    "id": "series_uuid",
    "source": "manhwa18",
    "title": "series_title",
    "cover": "series_cover",
    "serie_url": "series_url",
    "status": "series_status",
}
```
Este worker para el consumo de mensajes, se encarga de la creacion de directorios para las series, ademas, almacena los datos en la base de datos, lo cual permite verificar la creacion correcta de los directorios.
<br>

El mensaje se considera ACK cuando los directorios son creados correctamente y los datos son almacenados. Si la serie ya existe (por `id` o `title`) el mensaje tambien se confirma (ACK) sin duplicarla. Los errores se tratan segun la seccion [Reintentos y DLQ](#reintentos-y-dlq).

### Queue chapter.download.queue
Mensaje esperado:
```json
{
    "event": "series.discovered.queue",
    "series_id": "series_uuid",
    "chapter_number": 0,
    "chapter_url": "chapter url",
    "chapter_images": [
        {
            "image":"url image",
            "page_number": 1
        },
        ...
    ],
}
```
Este worker para el consumo de mensajes, se encarga de la creacion de directorios para los capitulos, ademas, procesa la descarga de imagenes por medio de streams de node y almacena los datos en la base de datos.
<br>

El mensaje se considera ACK cuando los directorios son creados correctamente, las imagenes descargadas y los datos son almacenados.

- Las imagenes se descargan en paralelo (`DOWNLOAD_CONCURRENCY`) a un archivo temporal que se renombra al terminar: un archivo `<pagina>.jpg` en disco siempre esta completo.
- En un reintento se omiten las paginas que ya estan en disco.
- El capitulo y sus imagenes se guardan en una sola transaccion y solo cuando todas las paginas se descargaron. Si el capitulo ya existe no se duplica; solo se agregan las imagenes que falten.
- `img_url` guarda la URL de cada imagen.

### Reintentos y DLQ
Por cada cola el worker declara `<cola>.dlq` y `<cola>.retry`.

| Resultado | Destino |
|---|---|
| Exito | ACK |
| Error reintentable (red, timeout, HTTP 5xx/429, BD caida, serie aun no registrada) | `<cola>.retry` → tras `RETRY_DELAY_MS` vuelve a `<cola>`, hasta `MAX_RETRIES` veces |
| Error definitivo (JSON/esquema invalido, HTTP 4xx, ruta invalida) o reintentos agotados | NACK → `<cola>.dlq` |

El numero de intento viaja en el header `x-retry-count` y el codigo del ultimo error en `x-last-error`.

### Logging
Modulo en `src/logger/`. Cada linea es un JSON con `time`, `level`, `msg`, `component` y el contexto del dominio (`queue`, `message_id`, `attempt`, `series_id`, `chapter_number`, `page_number`...).

- `op`: operacion del dominio (`message.received`, `message.retry`, `message.dead_letter`, `series.register`, `series.duplicate`, `chapter.process`, `chapter.persist`, `image.download`, `broker.connect`...). El catalogo completo esta en `src/logger/operations.ts`.
- `outcome` y `duration_ms` en las operaciones medidas (`started` / `succeeded` / `failed`).
- `err`: error serializado con `code`, `retryable`, `context` y la cadena de `cause`. Los errores del dominio estan en `src/worker/errors.ts` (`INVALID_MESSAGE`, `SERIES_NOT_FOUND`, `IMAGE_DOWNLOAD_FAILED`, `CHAPTER_INCOMPLETE`, `STORAGE_FAILED`, `PERSISTENCE_FAILED`, `DATA_INTEGRITY`, `UNEXPECTED`).

`info` y `debug` van a stdout; `warn` y `error` van a stderr.

Ejemplo, para ver solo los mensajes enviados a la DLQ:
```bash
pnpm run worker 2>&1 | grep '"op":"message.dead_letter"'
```