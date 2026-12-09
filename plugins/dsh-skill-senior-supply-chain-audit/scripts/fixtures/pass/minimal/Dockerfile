FROM node:20.11.1@sha256:8a6b2a0f1c3c1d0bf5b9b0f5a5f6d1e2c3b4a5968778695a4b3c2d1e0f9a8b7c

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
CMD ["node", "index.js"]
