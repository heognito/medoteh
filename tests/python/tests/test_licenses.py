"""配るもののライセンスが、漏れなく画面に出ることを確かめる（R-55）。"""

import json
import re
from pathlib import Path
from urllib.parse import quote

import httpx
import pytest
from conftest import Server, docker

# イメージに入っている npm のパッケージの名前と版を、フォルダーをたどって調べる。
LIST_PACKAGES = """
const fs = require("fs"), path = require("path"), found = [];
(function walk(folder) {
  for (const { name } of fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const child = path.join(folder, name);
    if (name.startsWith("@")) { walk(child); continue; }
    if (!fs.existsSync(child + "/package.json")) continue;
    const { name: id, version } = JSON.parse(fs.readFileSync(child + "/package.json"));
    found.push([id, version]);
    if (fs.existsSync(child + "/node_modules")) walk(child + "/node_modules");
  }
})("/app/node_modules");
console.log(JSON.stringify(found));
"""

# イメージに入っている npm のパッケージの、すべてのファイル。
LIST_FILES = """
const files = require("fs").readdirSync("/app/node_modules", { recursive: true });
console.log(JSON.stringify(files));
"""

# 残してある Debian のパッケージの記録と、書体のライセンスの文。
LIST_DEBIAN = """
const fs = require("fs"), folder = "/var/lib/dpkg/status.d/";
console.log(JSON.stringify(fs.readdirSync(folder).map((name) => fs.readFileSync(folder + name, "utf8"))));
"""
LIST_FONTS = """
const files = require("fs").readdirSync("/app/public/fonts");
console.log(JSON.stringify(files.filter((name) => name.endsWith(".LICENSE.txt"))));
"""


def test_everything_in_the_image_is_listed(server: Server) -> None:
    """イメージに入っている npm と Debian のパッケージ、Node.js、書体が、すべて一覧にある。"""
    api = server.member("licenses")
    licenses = api("get", "/licenses").json()["licenses"]
    of = lambda kind: {(item["name"], item["version"]) for item in licenses if item["kind"] == kind}  # noqa: E731
    container = server.container.id
    packages = {tuple(item) for item in json.loads(docker("exec", container, "node", "-e", LIST_PACKAGES))}
    assert packages and packages <= of("library")
    records = json.loads(docker("exec", container, "node", "-e", LIST_DEBIAN))
    debian = {tuple(re.search(rf"^{key}: (.*)$", one, re.M)[1] for key in ("Package", "Version")) for one in records}
    assert debian == of("system") and "libc6" in dict(debian)
    assert of("app") == {("Node.js", docker("exec", container, "node", "-v").strip().removeprefix("v"))}
    fonts = json.loads(docker("exec", container, "node", "-e", LIST_FONTS))
    assert len(fonts) == len(of("font")) > 0
    assert licenses[0]["name"] == "medoteh" and licenses[0]["kind"] == "self"


def test_unused_packages_are_not_shipped(server: Server) -> None:
    """使わない道具と、ビルドだけに使う道具は、イメージにも一覧にも入れない（ADR-0006）。"""
    unused = ("sharp", "@img/", "playwright", "@playwright/", "@next/safe-image-optimization-")
    unused += ("@next/swc-", "@swc/core", "@swc/types", "@swc/counter", "@types/", "csstype", "undici-types")
    packages = json.loads(docker("exec", server.container.id, "node", "-e", LIST_PACKAGES))
    licenses = server.member("license-unused")("get", "/licenses").json()["licenses"]
    names = {name for name, _ in packages} | {item["name"] for item in licenses}
    assert "next" in names and not [name for name in names if name.startswith(unused)]
    # Next.js の中に写されていて、フォルダーの一覧には出ないもの。MPL-2.0 の部品と、その中の書体。
    files = json.loads(docker("exec", server.container.id, "node", "-e", LIST_FILES))
    assert not [name for name in files if name.startswith("next/dist/compiled/@vercel/og")]
    assert not [name for name in names if name.startswith(("@vercel/og", "Geist"))]


def test_unused_files_are_not_shipped(server: Server) -> None:
    """動かすときに読まない、対応表、型の定義、SQLite のソースコード、ほかの環境用の部品を入れない（ADR-0006）。"""
    files = json.loads(docker("exec", server.container.id, "node", "-e", LIST_FILES))
    assert "next/package.json" in files
    assert not [name for name in files if re.search(r"\.(map|d\.[cm]?ts)$", name)]
    sqlite = [name for name in files if name.startswith("better-sqlite3/")]
    assert not [name for name in sqlite if name.startswith(("better-sqlite3/deps/", "better-sqlite3/src/"))]
    # この CPU 用の 1 つだけが残る。
    arch = docker("exec", server.container.id, "node", "-p", "process.arch").strip()
    assert [name for name in sqlite if name.endswith(".node")] == [f"better-sqlite3/prebuilds/linux-{arch}.node"]


def test_image_conversion_is_closed(server: Server) -> None:
    """画像の変換の入口を閉じる。ログインしていない人に、重い処理をさせない。"""
    # 変換が動いていれば、画像を指定しないと 400 になる。
    assert httpx.get(f"{server.url}/_next/image").status_code == 404


def test_every_text_can_be_read(server: Server) -> None:
    """どの項目も開ける。文がないのは、配布元が名前も文も書いていないものだけとする。"""
    api = server.member("license-texts")
    for item in api("get", "/licenses").json()["licenses"]:
        detail = api("get", "/licenses/{id}", id=item["id"]).json()
        assert all(text["body"].strip() for text in detail["texts"]), item
        assert detail["texts"] or item["license"] is None, item
        if item["kind"] == "system":
            assert detail["url"].startswith("https://snapshot.debian.org/package/"), item


def test_notices_can_be_taken_out_without_starting(server: Server, image: str, tmp_path: Path) -> None:
    """起動もログインもせずに取り出せる 1 つのファイルに、画面と同じ全項目と全文が入っている。"""
    container = docker("create", image)
    try:
        docker("cp", f"{container}:/app/THIRD_PARTY_NOTICES.txt", str(tmp_path))
    finally:
        docker("rm", "-v", container)
    notices = (tmp_path / "THIRD_PARTY_NOTICES.txt").read_text(encoding="utf-8")
    line = "=" * 80
    api = server.member("license-notices")
    for item in api("get", "/licenses").json()["licenses"]:
        detail = api("get", "/licenses/{id}", id=item["id"]).json()
        name = " ".join(filter(None, (detail["name"], detail["version"])))
        # 同じ名前と版で、種類の違う項目がある。どれか 1 つに、この項目の文がすべてあればよい。
        sections = [part.split(f"\n{line}\n", 2) for part in notices.split(f"{line}\n{name}\n")[1:]]
        assert any(all(text["body"].strip() in part[1] for text in detail["texts"]) for part in sections), name
        assert f"  {name} — {detail['license'] or 'ライセンスの名前の記載なし'}\n" in notices


def test_source_code_is_offered(server: Server) -> None:
    """Debian のソースコードの取り方と、入っている版のページを、イメージの中のファイルに書く（ADR-0007）。"""
    read = 'console.log(require("fs").readFileSync("/app/THIRD_PARTY_NOTICES.txt", "utf8"))'
    notices = docker("exec", server.container.id, "node", "-e", read)
    guide = (Path(__file__).parents[3] / "SOURCE_CODE.md").read_text(encoding="utf-8").strip()
    assert guide in notices and "ghcr.io/heognito/medoteh-debian-sources" in guide
    for record in json.loads(docker("exec", server.container.id, "node", "-e", LIST_DEBIAN)):
        fields = dict(re.findall(r"^([A-Z][\w-]*): (.*)$", record, re.M))
        # Source は、名前か版がパッケージと違うときだけ書かれる。
        source, version = re.match(r"(\S+)(?: \((.+)\))?", fields.get("Source", fields["Package"])).groups()
        # 別のソースを取り込んで作られたパッケージが入ったら、そのソースも案内する。
        embedded = f"{fields.get('Built-Using', '')}, {fields.get('Static-Built-Using', '')}"
        for name, one in [(source, version or fields["Version"]), *re.findall(r"([^\s,]+) \(= ([^)]+)\)", embedded)]:
            assert f"https://snapshot.debian.org/package/{name}/{quote(one, safe='')}/\n" in notices, name


def test_common_texts_come_with_debian_packages(server: Server) -> None:
    """場所だけが書かれた GPL などの全文を、パッケージの文と一緒に見せる。"""
    api = server.member("license-common")
    [libc] = [item for item in api("get", "/licenses").json()["licenses"] if item["name"] == "libc6"]
    texts = {text["title"]: text["body"] for text in api("get", "/licenses/{id}", id=libc["id"]).json()["texts"]}
    assert "GNU GENERAL PUBLIC LICENSE" in texts["GPL-2"] and "copyright" in texts


def test_name_is_read_from_the_text(server: Server) -> None:
    """名前が書かれていなくても、入っている文が MIT と同じなら、名前を見せる。"""
    licenses = server.member("license-names")("get", "/licenses").json()["licenses"]
    names = {item["name"]: item["license"] for item in licenses if item["kind"] == "bundled"}
    assert names["busboy"] == names["react-dom"] == "MIT"
    # 名前のないものが新しく入ったら、ここで気づいて、作者のリポジトリで確かめる。
    assert [name for name, license in names.items() if license is None] == []


def test_upstream_text_fills_the_gap(server: Server) -> None:
    """パッケージに名前も文もなければ、作者のリポジトリから写した文を見せる。"""
    api = server.member("license-upstream")
    licenses = api("get", "/licenses").json()["licenses"]
    [item] = [item for item in licenses if item["name"] == "constants-browserify"]
    detail = api("get", "/licenses/{id}", id=item["id"]).json()
    assert detail["license"] == "MIT" and not detail["isStandardText"]
    assert "Copyright (c) 2013 Julian Gruber" in detail["texts"][0]["body"]


def test_standard_text_is_the_last_resort(server: Server) -> None:
    """標準の文で代えるのは、作者の文が見つからなかったものだけとする。新しく増えたら、作者のリポジトリを調べる。"""
    api = server.member("license-standard")
    details = [
        api("get", "/licenses/{id}", id=item["id"]).json() for item in api("get", "/licenses").json()["licenses"]
    ]
    names = {item["name"] for item in details if item["isStandardText"]}
    assert names == {"client-only", "server-only", "string-hash", "unistore"}
    texts = {item["name"]: "\n".join(text["body"] for text in item["texts"]) for item in details}
    assert "Jason Miller" in texts["unistore"] and "Permission is hereby granted" in texts["unistore"]
    assert "Nathan Rajlich" in texts["https-proxy-agent"] and "Marco Schumacher" in texts["@schummar/icu-type-parser"]
    # まとめるときに抜き出された、組み込んだライブラリの著作権表示も見せる。
    assert "Jimmy Wärting" in texts["@edge-runtime/primitives"] and "Undici" in texts["@edge-runtime/primitives"]


def test_bundle_shows_every_author(server: Server) -> None:
    """Babel とその依存をまとめたものでは、Babel 以外の作者の文も見せる。"""
    api = server.member("license-bundle")
    [item] = [item for item in api("get", "/licenses").json()["licenses"] if item["name"] == "babel-packages"]
    detail = api("get", "/licenses/{id}", id=item["id"]).json()
    texts = {text["title"]: text["body"] for text in detail["texts"]}
    assert detail["license"] == "MIT AND Apache-2.0 AND BSD-2-Clause AND ISC" and not detail["isStandardText"]
    assert "Sebastian McKenzie" in texts["Babel"] and "Copyright (c) 2020 Babel" in texts["@babel/preset-modules"]
    assert "Julian Viereck" in texts["regjsparser"] and "Apache License" in texts["eslint-visitor-keys"]


@pytest.mark.parametrize("wrong", ["0", "99999", "-1", "1.5", "..%2Findex.json", "index.json"])
def test_only_listed_files_are_returned(server: Server, wrong: str) -> None:
    """一覧にない値では、何も返さない。ファイルの場所としても使わせない。"""
    api = server.member(f"license-wrong-{len(wrong)}-{ord(wrong[0])}")
    assert api("get", "/licenses/{id}", id=wrong).status_code == 404


def test_login_is_required(server: Server) -> None:
    """使っている版が攻撃の手がかりになるので、ログインしていない人には見せない。"""
    anonymous = server.connect()
    assert anonymous("get", "/licenses").status_code == 401
    assert anonymous("get", "/licenses/{id}", id=1).status_code == 401
