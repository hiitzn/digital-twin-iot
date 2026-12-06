FROM node:22-alpine
WORKDIR /app

# Сначала зависимости: слой кэшируется, пока package*.json не менялись
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
EXPOSE 3000
CMD ["node", "server.js"]