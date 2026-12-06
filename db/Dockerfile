# postgis/postgis publishes amd64 only. The Debian PostGIS package works on amd64 and arm64.
FROM postgres:17-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-17-postgis-3 \
 && rm -rf /var/lib/apt/lists/*
