/**
 * コード、Markdown、Markdown の中の Mermaid の整形（ADR-0005）。
 * @type {import("prettier").Config}
 */
const config = {
  printWidth: 120,
  // 文を途中で折り返さない。幅に収まらない表の列もそろえないので、1 行の修正で表全体の差分が出ない。
  proseWrap: "never",
  plugins: ["@mermaid-lint/prettier-plugin"],
};

export default config;
