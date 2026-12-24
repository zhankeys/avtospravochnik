#!/bin/bash
# Regenerate sources/<id>.md: text of the capacity-table pages listed in tools/sources.tsv.
# PDFs stay local (not in git). Usage: tools/extract-sources.sh "/path/to/Книги по авто"
set -euo pipefail
BOOKS="${1:-$HOME/Cloude Code/Книги по авто}"
cd "$(dirname "$0")/.."
mkdir -p sources
tail -n +2 tools/sources.tsv | while IFS=$'\t' read -r id pdf pages method; do
  out="sources/$id.md"
  {
    echo "# $id"
    echo
    echo "- Файл: \`Книги по авто/$pdf\`"
    echo "- Страницы PDF: $pages"
    if [ "$method" = scan ]; then
      echo "- Скан без текстового слоя: значения сверены по изображению страниц и внесены в запись \`$id\` в data/data.js."
    else
      echo "- Извлечено: \`pdftotext -layout\` (только страницы таблиц)."
      echo
      echo '```text'
      for r in $pages; do
        f=${r%-*}; l=${r#*-}
        pdftotext -layout -f "$f" -l "$l" "$BOOKS/$pdf" - | if [ "$method" = shift ]; then perl -CSD -pe 's/([\x{23A}-\x{27A}])/chr(ord($1)+0x1D6)/ge'; else cat; fi | sed -e 's/[[:space:]]*$//' | cat -s
      done
      echo '```'
    fi
  } > "$out"
done
ls sources | wc -l
