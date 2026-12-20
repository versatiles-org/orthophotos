# Everything that's needed to build a region and look at it, see "Docker" in README.md.
#
#   docker build -t orthophotos .
#   docker run --rm -it -v "$PWD/temp:/data" orthophotos ./run.sh de/bremen 1-2

FROM node:24-trixie-slim AS node

# versatiles with GDAL, which the regions are tiled with
FROM ghcr.io/versatiles-org/versatiles-gdal:latest

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
	&& ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

WORKDIR /app

COPY install-dependencies.sh ./
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates openssh-client procps \
	&& ./install-dependencies.sh \
	&& rm -rf /var/lib/apt/lists/*

# Without scripts: `prepare` sets up the Git hooks.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY . .

# The scripts read config.env, but settings from the environment (`docker run -e`) win.
ENV dir_data=/data dir_temp=/tmp/orthophotos
RUN touch config.env && mkdir -p /data /tmp/orthophotos

EXPOSE 8080
# The base image would pass everything to versatiles.
ENTRYPOINT []
CMD ["./run.sh"]
