# ===== build stage =====
FROM node:22-alpine AS builder
WORKDIR /app

# Ставим все зависимости (включая dev — нужны для сборки)
COPY package*.json ./
RUN npm ci

# Собираем приложение
COPY . .
RUN npm run build

# ===== runtime stage =====
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Только прод-зависимости в финальном образе
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Скомпилированный код из билд-стадии
COPY --from=builder /app/dist ./dist

EXPOSE 3000
CMD ["node", "dist/main"]
