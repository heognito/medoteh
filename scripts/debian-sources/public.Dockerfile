# 公開するソースコードのイメージ。手元に残したイメージから、Debian が配っているままのソースだけを写す（ADR-0007）。
# 土台に Debian を使うと、その分のソースコードも渡す必要が生じるので、scratch にする。
ARG SOURCES=medoteh-debian-sources
FROM ${SOURCES} AS local

FROM scratch
LABEL org.opencontainers.image.source="https://github.com/heognito/medoteh" \
  org.opencontainers.image.title="medoteh-debian-sources" \
  org.opencontainers.image.description="medoteh のイメージに入っている Debian のパッケージのソースコード"
COPY --from=local /sources/original /sources/original
COPY --from=local /sources/sources.txt /sources/
