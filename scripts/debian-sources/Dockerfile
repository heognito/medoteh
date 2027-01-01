# Debian のソースコードを入れたイメージ。scripts/debian-sources/build.ts が、一覧を渡して作る。

FROM debian:latest AS fetch
RUN apt-get update \
  && apt-get install -y --no-install-recommends bzip2 ca-certificates curl dpkg-dev jq xz-utils
COPY fetch.sh sources.txt /tmp/
RUN sh /tmp/fetch.sh /tmp/sources.txt /sources

# 手元で読むためのもの。Debian の道具も入るので、公開しない。
FROM debian:latest
COPY --from=fetch /sources /sources
COPY README.txt sources.txt /sources/
WORKDIR /sources
CMD ["bash"]
