"""応答が `openapi/` の定義に合うかを調べる。"""

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).parents[3]
OPENAPI = (ROOT / "openapi/openapi.json").as_uri()
# 操作の定義はどれも `paths/` にあるので、その中の `$ref` の起点は同じになる。
OPENAPI_PATHS = (ROOT / "openapi/paths/").as_uri() + "/"


@lru_cache
def read_definitions(uri: str) -> Resource:
    """`$ref` が指すファイルを読む。リポジトリの外は読まない。

    Args:
        uri: `openapi/` の中のファイルの `file:` の URI。
    """
    path = Path.from_uri(uri).resolve()
    assert path.is_relative_to(ROOT / "openapi")
    return Resource.from_contents(json.loads(path.read_text()), default_specification=DRAFT202012)


REGISTRY: Registry = Registry(retrieve=read_definitions)


def assert_matches_contract(response: httpx.Response, method: str, path: str) -> None:
    """応答のステータスと本文を、OpenAPI の定義で検証する。

    Args:
        response: 調べる応答。
        method: 小文字の HTTP メソッド。
        path: OpenAPI に書かれたパス。`{id}` は置き換えずに渡す。

    Raises:
        KeyError: 定義にないパスやステータスが返ったとき。
        jsonschema.ValidationError: 本文が定義と合わないとき。
    """
    # 定義は、領域ごとのファイルに分かれている。`$ref` は、それを書いたファイルの場所を起点にたどる。
    root = REGISTRY.resolver().lookup(OPENAPI)
    routes = root.resolver.lookup(root.contents["paths"][path]["$ref"])
    responses = routes.contents[method]["responses"]
    status = str(response.status_code)
    # 失敗の形はすべての操作で同じなので、default にまとめてある。成功は個別の定義が必要になる。
    definition = responses[status] if status in responses or response.is_success else responses["default"]
    if "$ref" in definition:
        definition = routes.resolver.lookup(definition["$ref"]).contents
    if "content" not in definition:
        assert response.content == b""
        return
    schema = definition["content"]["application/json"]["schema"]
    # 検証でも同じ場所を起点にするため、操作の定義がある場所を `$id` で伝える。
    Draft202012Validator({"$id": OPENAPI_PATHS, **schema}, registry=REGISTRY).validate(response.json())


class Api:
    """応答を毎回 OpenAPI の定義で検証する、`/api/v1` のクライアント。"""

    def __init__(self, client: httpx.Client) -> None:
        """
        Args:
            client: 送信に使うクライアント。Cookie はこの中に残る。
        """
        self.client = client

    def __call__(self, method: str, path: str, body: Any = None, *, id: int | None = None) -> httpx.Response:
        """API を呼ぶ。

        Args:
            method: 小文字の HTTP メソッド。
            path: `/api/v1` の後ろの部分。ID の場所は `{id}` と書く。
            body: JSON で送る値。
            id: `{id}` に入れる値。
        """
        template = f"/api/v1{path}"
        response = self.client.request(method.upper(), template.replace("{id}", str(id)), json=body)
        assert_matches_contract(response, method, template)
        return response
