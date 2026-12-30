FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY server.js ./
COPY public ./public
ENV NODE_ENV=production HAWSERDESK_BIND=0.0.0.0 HAWSERDESK_PORT=21114 HAWSERDESK_DATA=/data
VOLUME ["/data"]
EXPOSE 21114
USER node
CMD ["node", "server.js"]
