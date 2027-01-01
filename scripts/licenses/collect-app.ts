/**
 * アプリと、npm の依存のライセンスを `node_modules/` から集めて `.licenses/` に書く（R-55）。
 * 開発だけに使うものは、配らないので集めない。
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { extraEntries, type Draft } from "./extras.ts";
import { byName, OUTPUT, saveTexts, writeIndex, type Text } from "./output.ts";

const root = path.join(import.meta.dirname, "../..");
const TEXTS = path.join(import.meta.dirname, "texts");

/** `package.json` のうち、ここで使う項目。古いパッケージは、ライセンスをオブジェクトで書く。 */
interface Manifest {
  readonly name?: string;
  readonly version?: string;
  readonly license?: string | { readonly type: string };
  readonly homepage?: string;
}

const readManifest = (folder: string) =>
  JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")) as Manifest;

const licenseOf = ({ license }: Manifest) => (typeof license === "object" ? license.type : license) ?? null;

/** 標準のライセンスの文を読む。 */
const standard = (id: string): Text => ({ title: id, body: readFileSync(path.join(TEXTS, `${id}.txt`), "utf8") });

/** 文が入っていないパッケージに見せる、標準のライセンスの文。LGPL は GPL への追加として書かれているので、両方を見せる。 */
const STANDARD_TEXTS: Readonly<Record<string, readonly string[]>> = {
  MIT: ["MIT"],
  "Apache-2.0": ["Apache-2.0"],
  "CC0-1.0": ["CC0-1.0"],
  "LGPL-3.0-or-later": ["LGPL-3.0", "GPL-3.0"],
};

/** 改行と空白の違いをなくす。 */
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
const MIT_TERMS = normalize(standard("MIT").body).replace(/^MIT License /, "");

/**
 * 名前が書かれていないパッケージのライセンスを、入っている文から決める。
 * 似た文を取り違えないよう、許諾の文の全体が MIT と一致したときだけ名前を返す。
 */
const nameFromTexts = (texts: readonly Text[]) =>
  texts.some(({ body }) => normalize(body).includes(MIT_TERMS)) ? "MIT" : null;

/** パッケージの中に文がないとき、代わりに見せるもの。 */
interface Upstream {
  readonly license: string;
  /** 文を確かめた場所。 */
  readonly url: string;
  /** 作者が短い記載しか書いていないので、標準の文も一緒に見せるなら `true`。 */
  readonly withStandard?: boolean;
}

const edgeRuntime: Upstream = { license: "MIT", url: "https://github.com/vercel/edge-runtime/blob/main/LICENSE.md" };
const proxyAgents = (name: string): Upstream => ({
  license: "MIT",
  url: `https://github.com/TooTallNate/proxy-agents/blob/main/packages/${name}/LICENSE`,
});

/**
 * 文が入っていないパッケージについて、作者のリポジトリか npm の配布物で確かめたもの。
 * 文は `texts/upstream/<パッケージの名前>/` に写し、ファイルの名前を題名にする。パッケージに文が入ったら、そちらを使う。
 */
const UPSTREAM: Readonly<Record<string, Upstream>> = {
  "@edge-runtime/cookies": edgeRuntime,
  "@edge-runtime/ponyfill": edgeRuntime,
  // 組み込まれている undici の文も、一緒に見せる。
  "@edge-runtime/primitives": edgeRuntime,
  "@next/font": { license: "MIT", url: "https://github.com/vercel/next.js/blob/canary/license.md" },
  "@schummar/icu-type-parser": {
    license: "MIT",
    url: "https://github.com/schummar/schummar-translate/blob/HEAD/LICENSE",
  },
  // Next.js が Babel とその依存を 1 つのファイルにまとめたもの。Babel の文だけでは、ほかの作者の著作権表示が漏れる。
  "babel-packages": {
    license: "MIT AND Apache-2.0 AND BSD-2-Clause AND ISC",
    url: "https://github.com/babel/babel/blob/main/LICENSE",
  },
  "constants-browserify": {
    license: "MIT",
    url: "https://github.com/juliangruber/constants-browserify/blob/master/LICENSE.md",
  },
  "css.escape": { license: "MIT", url: "https://github.com/mathiasbynens/CSS.escape/blob/HEAD/LICENSE-MIT.txt" },
  "data-uri-to-buffer": proxyAgents("data-uri-to-buffer"),
  "drizzle-orm": { license: "Apache-2.0", url: "https://github.com/drizzle-team/drizzle-orm/blob/main/LICENSE" },
  "http-proxy-agent": proxyAgents("http-proxy-agent"),
  "https-proxy-agent": proxyAgents("https-proxy-agent"),
  punycode: { license: "MIT", url: "https://github.com/mathiasbynens/punycode.js/blob/HEAD/LICENSE-MIT.txt" },
  setimmediate: { license: "MIT", url: "https://github.com/yuzujs/setImmediate/blob/HEAD/LICENSE.txt" },
  "string-hash": { license: "CC0-1.0", url: "https://github.com/darkskyapp/string-hash", withStandard: true },
  unistore: { license: "MIT", url: "https://github.com/developit/unistore", withStandard: true },
};

/** 作者のリポジトリから写した文を、題名の順に読む。`@babel/…` のような名前は、フォルダーに分かれている。 */
function upstreamTexts(name: string): Text[] {
  const folder = path.join(TEXTS, "upstream", name);
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => ({ title: path.relative(folder, file), body: readFileSync(file, "utf8") }))
    .sort((a, b) => a.title.localeCompare(b.title, "en"));
}

/** まとめるときに抜き出された、組み込んだライブラリの著作権表示を読む。空のものと、同じ中身のものは除く。 */
function legalTexts(folder: string): Text[] {
  const files = readdirSync(folder).filter((name) => name.endsWith(".LEGAL.txt"));
  const texts = files.map((title) => ({ title, body: readFileSync(path.join(folder, title), "utf8") }));
  return [...new Map(texts.filter(({ body }) => body.trim()).map((text) => [text.body, text])).values()];
}

/**
 * パッケージのフォルダーから 1 件を作る。
 * @param isOnNpm npm から入れたか。違えば、npm にページがないかもしれないので、作者のページを案内する
 * @throws {Error} 文がなく、標準の文も用意していないとき。黙って飛ばすと、表示の漏れに気づけない。写した文と、
 *   パッケージに書かれたライセンスが違うときも止める。作者がライセンスを変えたのに、古い文を見せてしまう
 */
function fromPackage(folder: string, kind: Draft["kind"], isOnNpm = true): Draft {
  const manifest = readManifest(folder);
  const license = licenseOf(manifest);
  const files = readdirSync(folder).filter((name) => /licen[cs]e|copying|copyright|notice/i.test(name));
  const texts = files.map((title) => ({ title, body: readFileSync(path.join(folder, title), "utf8") }));
  // libvips は、組み込んだライブラリとそのライセンスを README だけに書いている。
  if (manifest.name?.startsWith("@img/sharp-libvips"))
    texts.push({ title: "README.md", body: readFileSync(path.join(folder, "README.md"), "utf8") });
  const upstream = files.length === 0 ? UPSTREAM[manifest.name ?? ""] : undefined;
  if (upstream) {
    const { name = "", version = null } = manifest;
    if (license !== null && license !== upstream.license)
      throw new Error(`${folder} のライセンスが ${license} に変わった。scripts/licenses/texts/upstream/ を調べ直す`);
    const { url, withStandard: isStandardText = false } = upstream;
    const extra = isStandardText ? STANDARD_TEXTS[upstream.license]!.map(standard) : [];
    const texts = [...upstreamTexts(name), ...legalTexts(folder), ...extra];
    return { kind, name, version, license: upstream.license, url, isStandardText, texts };
  }
  const isStandardText = files.length === 0;
  if (isStandardText && license !== null) {
    const ids = STANDARD_TEXTS[license];
    if (!ids) throw new Error(`${folder} のライセンス ${license} の文がない。scripts/licenses/texts/ に足す`);
    texts.push(...ids.map(standard));
  }
  // Next.js が組み込んだ React は、版の代わりに `-builtin` の付いた名前になっている。
  const name = (manifest.name ?? path.basename(folder)).replace(/-builtin$/, "");
  const version = manifest.version ?? null;
  const npmUrl = kind === "bundled" || !version ? null : `https://www.npmjs.com/package/${name}/v/${version}`;
  const url = isOnNpm ? npmUrl : (manifest.homepage ?? null);
  return {
    kind,
    name,
    version,
    license: license ?? nameFromTexts(texts),
    url,
    isStandardText: isStandardText && license !== null,
    texts,
  };
}

/** 配る npm のパッケージのフォルダーと、npm から入れたか。CPU が違って入れなかったものは含めない。 */
function distributedPackages(): { readonly folder: string; readonly isOnNpm: boolean }[] {
  const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8")) as {
    readonly packages: Readonly<Record<string, { readonly dev?: boolean; readonly resolved?: string }>>;
  };
  return Object.entries(lock.packages)
    .filter(([location, { dev }]) => location !== "" && !dev && existsSync(path.join(root, location, "package.json")))
    .map(([location, { resolved }]) => ({
      folder: path.join(root, location),
      // 別のパッケージに同梱されたものには、取得先が書かれていない。
      isOnNpm: resolved === undefined || resolved.startsWith("https://registry.npmjs.org/"),
    }));
}

/** Next.js が自分の中に写して配っているパッケージのフォルダー。npm の一覧には出ない。 */
function bundledPackages(folder: string): string[] {
  const found = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  return found.flatMap(({ name }) => {
    const child = path.join(folder, name);
    const isPackage = existsSync(path.join(child, "package.json")) && readManifest(child).name !== undefined;
    return [...(isPackage ? [child] : []), ...bundledPackages(child)];
  });
}

/** 同じ名前、版、文のものを 1 つにまとめる。Next.js は、同じものを用途ごとに分けて何度か写している。 */
function unique(drafts: readonly Draft[]): Draft[] {
  const keyOf = ({ kind, name, version, texts }: Draft) =>
    JSON.stringify([kind, name, version, texts.map(({ body }) => body)]);
  return [...new Map(drafts.map((draft) => [keyOf(draft), draft])).values()];
}

const { version = null } = readManifest(root);
const own: Draft = {
  kind: "self",
  name: "medoteh",
  version,
  license: "Apache-2.0",
  url: null,
  isStandardText: false,
  texts: [{ title: "LICENSE", body: readFileSync(path.join(root, "LICENSE"), "utf8") }],
};
const fonts = readdirSync(path.join(root, "node_modules/@fontsource")).map((name) =>
  fromPackage(path.join(root, "node_modules/@fontsource", name), "font"),
);
const others = [
  ...distributedPackages().map(({ folder, isOnNpm }) => fromPackage(folder, "library", isOnNpm)),
  // 開発用の依存だが、作った CSS の中に、元の CSS の一部が入る。
  fromPackage(path.join(root, "node_modules/tailwindcss"), "library"),
  ...bundledPackages(path.join(root, "node_modules/next/dist/compiled")).map((folder) =>
    fromPackage(folder, "bundled"),
  ),
  ...extraEntries(root, upstreamTexts),
];

// 使わなくなったものを残さない。
rmSync(OUTPUT, { recursive: true, force: true });
const entries = unique([...fonts, ...others]).map((draft) => ({ ...draft, texts: saveTexts(draft.texts) }));
writeIndex([{ ...own, texts: saveTexts(own.texts) }, ...entries.sort(byName)]);
