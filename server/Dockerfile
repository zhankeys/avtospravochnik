FROM node:24-alpine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/index.js server/ask.js server/auth.js server/user.js server/schema.sql ./
COPY index.html catalog.html cabinet.html /app/
COPY assets /app/assets
COPY data/data.js /app/data/
RUN mkdir /photos && chown node /photos
ENV HOST=0.0.0.0 PORT=8790 PHOTOS=/photos
USER node
CMD ["node", "index.js"]
