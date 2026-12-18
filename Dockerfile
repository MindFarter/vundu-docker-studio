FROM node:22-alpine
# docker CLI + compose are needed by "kool" (Projects page); bash/curl by the tool installer
RUN apk add --no-cache docker-cli docker-cli-compose bash curl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY scripts scripts
RUN bash scripts/fetch-tools.sh
COPY server server
COPY public public
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data WORKSPACE=/workspace
VOLUME /data
EXPOSE 3000
CMD ["node", "server/index.js"]
