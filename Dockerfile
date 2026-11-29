# Stage 1: Build Frontend
FROM node:20-alpine AS builder-frontend

WORKDIR /app

# Enable yarn / corepack
RUN corepack enable

# Copy dependency files
COPY package.json yarn.lock ./

# Install dependencies
RUN yarn install --frozen-lockfile

# Copy frontend source
COPY index.html vite.config.js jsconfig.json ./
COPY public ./public
COPY src ./src

# Build static assets to dist/
RUN yarn build

# Stage 2: Build Go Binary with Embedded Frontend
FROM golang:1.23-alpine AS builder-backend

WORKDIR /app

# Copy Go dependencies
COPY go.mod go.sum ./
RUN go mod download

# Copy Go source code
COPY main.go ./

# Copy built frontend dist from previous stage for go:embed
COPY --from=builder-frontend /app/dist ./dist

# Build statically linked binary
RUN CGO_ENABLED=0 GOOS=linux go build -a -installsuffix cgo -ldflags="-s -w" -o seenvoy .

# Stage 3: Minimal Runtime Container
FROM alpine:3.20

RUN apk --no-cache add ca-certificates tzdata

WORKDIR /app

# Copy binary from builder
COPY --from=builder-backend /app/seenvoy /app/seenvoy

# Default port
EXPOSE 8080

# Run entrypoint
ENTRYPOINT ["/app/seenvoy"]
