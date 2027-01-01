# medoteh のイメージ。リポジトリのルートで `docker build -f docker/Dockerfile -t medoteh .` とする。
# ベースと Node.js の入れ方は ADR-0006 に従う。

FROM debian:latest AS node
ARG NODE_VERSION=26.15.1
# 公式の SHASUMS256.txt の値。NODE_VERSION を変えるときは、必ず一緒に変える。
ARG NODE_SHA256_AMD64=382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae
ARG NODE_SHA256_ARM64=47740c479c839dec174bfffccda8207540211c4d33031759fa168472f2fa6420
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl libatomic1 libstdc++6 xz-utils \
  && rm -rf /var/lib/apt/lists/*
# TARGETARCH は BuildKit でしか設定されないので、CPU は dpkg で調べる。
RUN set -eu; \
  cpu="$(dpkg --print-architecture)"; \
  case "$cpu" in \
    amd64) arch=x64; sha="$NODE_SHA256_AMD64" ;; \
    arm64) arch=arm64; sha="$NODE_SHA256_ARM64" ;; \
    *) echo "対応していない CPU: $cpu" >&2; exit 1 ;; \
  esac; \
  curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${arch}.tar.xz"; \
  echo "${sha}  /tmp/node.tar.xz" | sha256sum -c -; \
  mkdir /opt/node; \
  tar -xJf /tmp/node.tar.xz -C /opt/node --strip-components=1; \
  rm /tmp/node.tar.xz

FROM node AS build
ENV PATH=/opt/node/bin:$PATH NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# npm 11 は binding.gyp を見つけると better-sqlite3 をコンパイルしようとする。
# 同梱のバイナリで動くので、コンパイラーを入れずに、スクリプトの実行を止める。
RUN npm ci --ignore-scripts
# 使わないので配らないもの（ADR-0006）。ライセンスを集める前に消し、一覧にも載せない。
ENV UNUSED="node_modules/sharp node_modules/@img node_modules/@playwright node_modules/playwright node_modules/playwright-core"
RUN rm -rf $UNUSED
COPY . .
# ビルドには要るが、動かすときには使わないもの（ADR-0006）。コンパイラー、画像を変換する部品、型だけのパッケージ。
# 最後の @vercel/og は、Next.js に写されている、画像を描く部品（next/og）。使わず、元のソースコードも案内できないので配らない。
ENV BUILD_ONLY="node_modules/@next/swc-* node_modules/@next/safe-image-optimization-* node_modules/@swc/core* node_modules/@swc/types node_modules/@swc/counter node_modules/@types node_modules/csstype node_modules/undici-types node_modules/next/dist/compiled/@vercel/og"
# ビルドの後で開発用の依存を消し、残りをそのまま実行用に使う。
# ライセンスの一覧はビルドの前に作られるので、BUILD_ONLY を消してから作り直す。書体などの開発用の依存も読むので、
# npm prune より先に行う。npm prune は、消した依存を入れ直すことがあるので、もう一度消す。
RUN npm run build && rm -rf .next/cache $BUILD_ONLY && npm run licenses \
  && npm prune --omit=dev --ignore-scripts && rm -rf $UNUSED $BUILD_ONLY node_modules/.bin/playwright*
# 残すパッケージの中の、動かすときに読まないファイル（ADR-0006）。SQLite のソースコード、ほかの OS と CPU 用の部品、
# 圧縮する前のソースとの対応表、型の定義。SQLite のライセンスの文はソースから読むので、一覧を作った後に消す。
RUN rm -rf node_modules/better-sqlite3/deps node_modules/better-sqlite3/src \
  && find node_modules/better-sqlite3/prebuilds -type f ! -name "linux-$(node -p process.arch).node" -delete \
  && find node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete

# 配るイメージの土台。Node.js と better-sqlite3 が使うライブラリだけを /rootfs に写す。シェルや apt は配らない（ADR-0006）。
FROM debian:latest AS system
# 実行に要るのは node だけなので、npm などは入れない。
COPY --from=node /opt/node/bin/node /usr/local/bin/node
# Node.js 26 の公式バイナリに要る libatomic は、debian:latest に入っていない。
# libstdc++ は better-sqlite3 も使うので、明示して入れる。
RUN apt-get update \
  && apt-get install -y --no-install-recommends libatomic1 libstdc++6 \
  && rm -rf /var/lib/apt/lists/*
COPY docker/rootfs.sh /tmp/
# gcc-14-base には、libgcc などのライセンスの文が入っている。
RUN sh /tmp/rootfs.sh /rootfs base-files gcc-14-base libatomic1 libc6 libgcc-s1 libstdc++6

# 配る Node.js と Debian のパッケージのライセンスを、一覧に足す（R-55）。
FROM system AS licenses
WORKDIR /app
COPY --from=node /opt/node/LICENSE /tmp/node.LICENSE
COPY --from=build /app/.licenses ./.licenses
COPY scripts/licenses ./scripts/licenses
RUN node scripts/licenses/collect-system.ts /tmp/node.LICENSE /rootfs/var/lib/dpkg/status.d
# イメージを受け取った人が、起動せずに docker cp で取り出して読めるように、1 つのファイルにもまとめる。
COPY SOURCE_CODE.md ./
COPY messages/ja.json ./messages/
RUN node scripts/licenses/notices.ts THIRD_PARTY_NOTICES.txt

FROM scratch
# GitHub の Container Registry は、source を見て、イメージをリポジトリに結び付ける。
LABEL org.opencontainers.image.source="https://github.com/heognito/medoteh" \
  org.opencontainers.image.title="medoteh" \
  org.opencontainers.image.description="セルフホスト型の薬手帳"
COPY --from=system /rootfs /
COPY --from=node /opt/node/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=licenses /app/.licenses ./.licenses
COPY --from=licenses /app/THIRD_PARTY_NOTICES.txt ./
COPY package.json next.config.mjs server.ts ./
# シェルの代わりに、管理者がコンテナの外で使う道具。docker cp で取り出す。
COPY docker/medoteh-admin ./
COPY drizzle ./drizzle
COPY messages ./messages
COPY src ./src
ENV PATH=/usr/local/bin NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 MEDOTEH_DATA_DIR=/data TZ=Asia/Tokyo
USER 1000:1000
VOLUME /data
EXPOSE 3000 3443
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.MEDOTEH_HTTP_PORT || 3000) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.ts"]
