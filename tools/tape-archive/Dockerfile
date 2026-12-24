# The storage service runs locally for one TapeDeck operation without a network.
FROM docker.io/library/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS server
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl
# Public Homebrew Core MinIO bottles. Keep the notices with the unmodified binary.
RUN set -eu; case "$(dpkg --print-architecture)" in \
      arm64) sum=c4097405967ef5849556ed9d301a74545d53a725bd64fe8617dc5d3f039f4f77 ;; \
      amd64) sum=a36e522f309bb9a9c4487133ccab4c1b8c62b1f31f5afb177f090ea3e3eb78e5 ;; \
      *) exit 1 ;; esac; \
    curl -fsSL --retry 2 --max-time 180 -H 'Authorization: Bearer QQ==' \
      "https://ghcr.io/v2/homebrew/core/minio/blobs/sha256:$sum" -o /tmp/minio.tgz; \
    echo "$sum  /tmp/minio.tgz" | sha256sum -c -; \
    mkdir /minio; tar -xzf /tmp/minio.tgz --strip-components=2 -C /minio; \
    /minio/bin/minio --version | grep -F 'RELEASE.2025-10-15T17-29-55Z'

FROM docker.io/library/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
RUN apt-get update && apt-get install -y --no-install-recommends python3-boto3 openssl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -m 1777 /store && mkdir /input /output
COPY --from=server /minio/bin/minio /usr/local/bin/
COPY --from=server /minio/LICENSE /minio/NOTICE /minio/.brew/minio.rb /usr/share/doc/minio/
COPY storage.py local_minio.py /opt/tapedeck/
USER 65532:65532
ENTRYPOINT ["python3","-IB","/opt/tapedeck/local_minio.py"]
CMD ["--help"]
