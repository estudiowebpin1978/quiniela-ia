# Pasos para publicar en Railway

1. Conecta el repositorio a un servicio Railway con el `Dockerfile` de la raíz.
2. En **Settings → Networking**, genera un dominio público.
3. Configura las variables requeridas en [RAILWAY_DEPLOY.md](./RAILWAY_DEPLOY.md),
   usando `https://${{ RAILWAY_PUBLIC_DOMAIN }}` para `NEXT_PUBLIC_BASE_URL`.
4. Revisa las variables de build `NEXT_PUBLIC_*` y vuelve a desplegar.
5. Configura `/api/live` como healthcheck y despliega.
6. Cambia las URLs de los cron jobs recurrentes al nuevo dominio y envía
   `Authorization: Bearer <CRON_SECRET>`.
7. Verifica la aplicación y las rutas protegidas siguiendo la lista de
   comprobaciones de [RAILWAY_DEPLOY.md](./RAILWAY_DEPLOY.md).

No uses URLs `workers.dev` ni secretos reales en documentos. Railway asigna
`PORT` automáticamente; no lo fijes manualmente.
