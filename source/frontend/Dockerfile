# Builds the Angular SPA and serves the static bundle behind Caddy on the internal network, together with the
# leoclassroom downloads. The build context is the parent folder, because the CLI lives next to the SPA.
FROM mcr.microsoft.com/dotnet/sdk:11.0 AS cli
WORKDIR /src
COPY cli/ .
# One file per platform; the Teacher CLI page (cli-download.ts) links the same names.
RUN for rid in linux-x64 win-x64; do dotnet publish -c Release -r "$rid" -o "/out/$rid" || exit 1; done

FROM docker.io/library/node:22-alpine AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build

FROM docker.io/library/caddy:2-alpine AS runtime
COPY --from=build /src/dist/leo-classroom/browser /srv
COPY --from=cli /out /srv/downloads/cli
COPY frontend/frontend.Caddyfile /etc/caddy/Caddyfile
# Writes /srv/config.json from the environment on boot, then hands over to Caddy.
COPY frontend/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
