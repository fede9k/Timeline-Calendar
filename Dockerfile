# syntax=docker/dockerfile:1.7
# Multi-stage hardened production build -> gcr.io/distroless/static-debian12:nonroot (~20 MB, zero shell)

FROM node:24-alpine AS web-builder
WORKDIR /build/web
COPY specs/ /build/specs/
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM golang:1.27-alpine AS go-builder
WORKDIR /build/backend
COPY specs/ /build/specs/
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/tlc-api ./cmd/tlc-api

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=go-builder /out/tlc-api /app/tlc-api
COPY --from=web-builder /build/web/dist /app/public
COPY backend/migrations /app/migrations
USER nonroot:nonroot
ENV TLC_LISTEN_ADDR=":8080"
EXPOSE 8080
ENTRYPOINT ["/app/tlc-api"]
