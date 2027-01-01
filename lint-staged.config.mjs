/**
 * コミットする変更だけを整形する。pre-commit フックから動く（ADR-0005）。
 * @type {import("lint-staged").Configuration}
 */
const config = {
  // Prettier が扱えない種類のファイルは飛ばす。
  "*": "prettier --write --ignore-unknown",
  // Python は Prettier で扱えない。テストで使っている uv の環境で整形する。
  "tests/python/**/*.py": "uv run --project tests/python ruff format",
};

export default config;
