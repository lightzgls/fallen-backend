#!/usr/bin/env bash
# Source this in any terminal that calls seed or local tooling:
#   source ./tools/emulator-env.sh

export GCLOUD_PROJECT="demo-fallen"
export GOOGLE_CLOUD_PROJECT="demo-fallen"
export FIRESTORE_EMULATOR_HOST="127.0.0.1:8080"
export FIREBASE_AUTH_EMULATOR_HOST="127.0.0.1:9099"
export FIREBASE_STORAGE_EMULATOR_HOST="127.0.0.1:9199"
export STORAGE_EMULATOR_HOST="http://127.0.0.1:9199"
export FIREBASE_CONFIG='{"projectId":"demo-fallen","storageBucket":"demo-fallen.firebasestorage.app"}'

_fallen_env_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
_fallen_repo_root="$(cd -- "$_fallen_env_dir/.." && pwd)"

if [[ -z "${JAVA_HOME:-}" || ! -x "$JAVA_HOME/bin/java" ]]; then
  for _fallen_jdk in \
    "/usr/lib/jvm/java-21-openjdk-amd64" \
    "/usr/lib/jvm/default-java" \
    "/opt/android-studio/jbr" \
    "$HOME/android-studio/jbr" \
    "$HOME/.local/share/JetBrains/Toolbox/apps/android-studio/jbr"; do
    if [[ -x "$_fallen_jdk/bin/java" ]]; then
      export JAVA_HOME="$_fallen_jdk"
      break
    fi
  done
  unset _fallen_jdk
fi

if [[ -n "${JAVA_HOME:-}" && -d "$JAVA_HOME/bin" ]]; then
  case ":$PATH:" in
    *":$JAVA_HOME/bin:"*) ;;
    *) export PATH="$JAVA_HOME/bin:$PATH" ;;
  esac
fi

_fallen_req_node_major=""
if [[ -f "$_fallen_repo_root/.nvmrc" ]]; then
  _fallen_req_node_major="$(tr -d '[:space:]' < "$_fallen_repo_root/.nvmrc")"
fi

_fallen_node_ver="$(node --version 2>/dev/null || true)"
if ! command -v npm >/dev/null 2>&1 || [[ -n "$_fallen_req_node_major" && "$_fallen_node_ver" != "v${_fallen_req_node_major}."* ]]; then
  _fallen_nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  if [[ -n "$_fallen_req_node_major" && -d "$_fallen_nvm_dir/versions/node" ]]; then
    _fallen_nvm_bin="$(find "$_fallen_nvm_dir/versions/node" -maxdepth 2 -type d -name "v${_fallen_req_node_major}.*" 2>/dev/null | sort -V | tail -n 1)/bin"
    if [[ -x "$_fallen_nvm_bin/node" && -x "$_fallen_nvm_bin/npm" ]]; then
      export PATH="$_fallen_nvm_bin:$PATH"
    fi
    unset _fallen_nvm_bin
  fi
  unset _fallen_nvm_dir
fi

unset _fallen_env_dir _fallen_repo_root _fallen_req_node_major _fallen_node_ver
