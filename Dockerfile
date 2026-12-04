FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    APP_DIR=/app/public \
    DATA_DIR=/data
COPY package.json ./
COPY server.js ./
COPY public ./public
RUN mkdir -p /data
EXPOSE 8080
CMD ["node", "server.js"]
