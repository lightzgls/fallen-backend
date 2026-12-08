#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "$script_dir/../.." && pwd)"

venv_dir=""
index_dir="$repo_root/.local/kala-e5-index-v2"
force_index=false
verify_only=false

usage() {
  cat <<'EOF'
Usage: setup-kala.sh [options]
  --venv <path>         Python 3.12 virtualenv directory (default: .local/kala-venv)
  --index-dir <path>    FAISS index directory (default: .local/kala-e5-index-v2)
  --force-index         Back up the existing index directory and re-download kala-faiss-v2
  --verify-only         Verify KALA dataset, E5 model, FAISS index, and sample search without reinstalling
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --venv)
      [[ $# -ge 2 ]] || { echo "Missing value for --venv." >&2; exit 1; }
      venv_dir="$2"
      shift 2
      ;;
    --venv=*)
      venv_dir="${1#*=}"
      shift
      ;;
    --index-dir)
      [[ $# -ge 2 ]] || { echo "Missing value for --index-dir." >&2; exit 1; }
      index_dir="$2"
      shift 2
      ;;
    --index-dir=*)
      index_dir="${1#*=}"
      shift
      ;;
    --force-index)
      force_index=true
      shift
      ;;
    --verify-only)
      verify_only=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

find_python312() {
  local candidate
  for candidate in python3.12 python3; do
    if command -v "$candidate" >/dev/null 2>&1; then
      if [[ "$("$candidate" -B -c 'import sys; print(sys.version_info[:2] == (3, 12) and sys.maxsize > 2**32)')" == "True" ]]; then
        echo "$candidate"
        return 0
      fi
    fi
  done
  return 1
}

if ! py_cmd="$(find_python312)"; then
  echo "Can Python 3.12 64-bit de setup va kiem tra KALA/E5/FAISS." >&2
  exit 1
fi

target_venv="${venv_dir:-$repo_root/.local/kala-venv}"

if $verify_only; then
  if $force_index; then
    echo "--verify-only cannot be combined with --force-index." >&2
    exit 1
  fi
  venv_python="$target_venv/bin/python"
  if [[ ! -x "$venv_python" ]]; then
    echo "KALA Python environment not found at $target_venv. Run 'npm run kala:setup' first." >&2
    exit 1
  fi
  echo "[1/2] Verifying KALA dataset, E5 model, and FAISS index..."
  "$venv_python" -X utf8 -B "$script_dir/kala_retrieval.py" verify-all --index-dir "$index_dir"
  echo "[2/2] Running sample KALA search..."
  "$venv_python" -X utf8 -B "$script_dir/kala_retrieval.py" search "từ vựng khi gọi món ở nhà hàng" --index-dir "$index_dir" --top-k 5 --device cpu
  echo "KALA verification complete."
  exit 0
fi

if $force_index && [[ -d "$index_dir" ]]; then
  if [[ -f "$index_dir/index.json" || -f "$index_dir/meanings.faiss" || -f "$index_dir/senses.sqlite" ]]; then
    index_parent="$(dirname -- "$index_dir")"
    backup_dir="$(mktemp -d -- "$index_parent/kala-faiss-backup.XXXXXXXX")"
    echo "Backing up the existing FAISS index to $backup_dir before re-downloading..."
    mv -- "$index_dir" "$backup_dir/"
  else
    echo "Refusing to move $index_dir because it does not look like a KALA FAISS index directory." >&2
    exit 1
  fi
fi

setup_args=(--index-dir "$index_dir")
if [[ -n "$venv_dir" ]]; then
  setup_args+=(--venv "$venv_dir")
fi

"$py_cmd" -X utf8 -B "$script_dir/setup_kala.py" "${setup_args[@]}"

