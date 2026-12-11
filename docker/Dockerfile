# Image du serveur de jeu, construite depuis la racine du dépôt :
#   docker build -f docker/Dockerfile -t rift-arena-server .
# Build en deux étapes : l'image finale ne contient que le binaire et shared/.
FROM golang:1-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /rift ./cmd/server

FROM gcr.io/distroless/static
COPY --from=build /rift /rift
COPY shared/config.json /shared/config.json
COPY shared/maps/arena.json /shared/maps/arena.json
ENV SHARED_DIR=/shared
USER nonroot
# Render fournit le port dans la variable PORT (8080 par défaut).
EXPOSE 8080
ENTRYPOINT ["/rift"]
