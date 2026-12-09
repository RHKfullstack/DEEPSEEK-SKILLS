FROM node:20.11.1-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
USER 10001:10001
EXPOSE 3000
CMD ["node","server.js"]