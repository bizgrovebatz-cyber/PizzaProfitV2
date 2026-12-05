FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data
# Copy whatever is in the build context (server.js, package.json, renderer.html, optional assets)
COPY . .
RUN mkdir -p /data
EXPOSE 8080
CMD ["sh", "-c", "node server.js || node cloud/server.js"]
