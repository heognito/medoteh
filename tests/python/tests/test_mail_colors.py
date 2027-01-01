"""メールの色が、画面のテーマからずれていないことを確かめる。"""

import json
import re
import subprocess

from contract import ROOT

# メールの色の名前と、画面のテーマの変数の対応。
VARIABLES = {
    "page": "field",
    "ground": "ground",
    "ink": "ink",
    "sub": "sub",
    "line": "line",
    "bar": "morning",
    "onBar": "on-morning",
    "stripe": "evening",
    "extra": "extra",
    "onExtra": "on-extra",
}


def test_mail_colors_match_themes() -> None:
    """どのテーマの明暗でも、themes.css と同じ値を使う。"""
    script = "import('./src/server/mail/colors.ts').then((m) => console.log(JSON.stringify(m.MAIL_COLORS)))"
    output = subprocess.run(["node", "-e", script], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    css = (ROOT / "src/app/themes.css").read_text()
    expected = {}
    for theme, block in re.findall(r'\[data-theme="(\w+)"\] \{(.*?)\n\}', css, re.DOTALL):
        values = {name: re.findall(r"#\w+", value) for name, value in re.findall(r"--([\w-]+): (.*);", block)}
        # 明暗で同じ色は、1 つだけ書いてある。
        expected[theme] = {
            mode: {key: values[name][index] for key, name in VARIABLES.items()}
            for mode, index in (("light", 0), ("dark", -1))
        }
    assert len(expected) == 4 and json.loads(output) == expected
