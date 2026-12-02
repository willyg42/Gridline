FROM golang:1.26-bookworm AS build

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/gridline .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/gridline /gridline
ENV GRIDLINE_LISTEN_ADDR=0.0.0.0:8080 GRIDLINE_OPEN_BROWSER=false
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/gridline"]
