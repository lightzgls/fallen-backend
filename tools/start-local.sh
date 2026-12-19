#!/usr/bin/env bash
set -euo pipefail

mobile=false
serial=""
startup_timeout=180
setup_all=false
kala_venv=""
skip_offline=false

usage() {
  cat <<'EOF'
Usage: start-local.sh [options]
  --setup-all, -SetupAll                Install deps, setup KALA/E5/FAISS, build admin web, start emulators, and seed demo data
  --mobile, -Mobile                     Connect/install/launch sibling ../fallen-mobile Android debug app
  --serial, -Serial <id>                ADB device serial (e.g. emulator-5554)
  --kala-venv, -KalaVenv <path>         Custom Python 3.12 venv path for KALA setup
  --skip-offline, -SkipOffline          Install the app without building its offline dictionary first
  --startup-timeout, -StartupTimeoutSeconds <sec>  Startup wait timeout (1-3600, default 180)
  -h, --help                            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --setup-all|-SetupAll)
      setup_all=true
      shift
      ;;
    --mobile|-Mobile)
      mobile=true
      shift
      ;;
    --serial|-Serial)
      [[ $# -ge 2 ]] || { echo "Thieu gia tri cho $1." >&2; exit 1; }
      serial="$2"
      shift 2
      ;;
    --serial=*)
      serial="${1#*=}"
      shift
      ;;
    --kala-venv|-KalaVenv)
      [[ $# -ge 2 ]] || { echo "Thieu gia tri cho $1." >&2; exit 1; }
      kala_venv="$2"
      shift 2
      ;;
    --kala-venv=*)
      kala_venv="${1#*=}"
      shift
      ;;
    --skip-offline|-SkipOffline)
      skip_offline=true
      shift
      ;;
    --startup-timeout|-StartupTimeoutSeconds)
      [[ $# -ge 2 ]] || { echo "Thieu gia tri cho $1." >&2; exit 1; }
      startup_timeout="$2"
      shift 2
      ;;
    --startup-timeout=*)
      startup_timeout="${1#*=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Tham so khong hop le: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! [[ "$startup_timeout" =~ ^[0-9]+$ ]] || (( startup_timeout < 1 || startup_timeout > 3600 )); then
  echo "StartupTimeoutSeconds phai nam trong khoang 1..3600." >&2
  exit 1
fi

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "$script_dir/.." && pwd)"
workspace_root="$(cd -- "$repo_root/.." && pwd)"
admin_env_file="$repo_root/admin-web/.env.local"
admin_env_example="$repo_root/admin-web/.env.example"
mobile_root="$workspace_root/fallen-mobile"
mobile_script="$mobile_root/tools/start-firebase-emulator.sh"
offline_script="$mobile_root/tools/build-offline.mjs"
build_offline=false
if $setup_all && $mobile && ! $skip_offline; then
  build_offline=true
fi

# shellcheck source=./emulator-env.sh
source "$script_dir/emulator-env.sh"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Khong tim thay Node.js 22 va npm tren PATH." >&2
  exit 1
fi

if ! command -v java >/dev/null 2>&1; then
  echo "Khong tim thay Java. Hay cai Java 21 tro len va kiem tra JAVA_HOME." >&2
  exit 1
fi

if $mobile && [[ ! -f "$mobile_script" && ! -x "$mobile_root/gradlew" ]]; then
  echo "Khong tim thay thu muc hoac script Android tai: $mobile_root" >&2
  exit 1
fi
if $build_offline && [[ ! -f "$offline_script" ]]; then
  echo "Khong tim thay $offline_script. Hay cap nhat fallen-mobile sang nhanh beta." >&2
  exit 1
fi

test_local_port() {
  local port="$1"
  node -e '
    const net = require("node:net");
    const port = Number(process.argv[1]);
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(250);
    socket.once("connect", () => { socket.destroy(); process.exit(0); });
    socket.once("timeout", () => { socket.destroy(); process.exit(1); });
    socket.once("error", () => { socket.destroy(); process.exit(1); });
  ' "$port"
}

test_local_dictionary_callable() {
  local port="$1"
  local region="${FUNCTION_REGION:-asia-southeast1}"
  node -e '
    const [port, region] = process.argv.slice(1);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    fetch(`http://127.0.0.1:${port}/demo-fallen/${region}/findWords`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{\"data\":{}}",
      signal: controller.signal,
    })
      .then((res) => process.exit(res.status === 400 ? 0 : 1))
      .catch(() => process.exit(1))
      .finally(() => clearTimeout(timer));
  ' "$port" "$region"
}

assert_local_port_available() {
  local port="$1"
  if ! node -e '
    const net = require("node:net");
    const port = Number(process.argv[1]);
    const srv = net.createServer();
    srv.unref();
    srv.once("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.error(`Cong 127.0.0.1:${port} dang duoc su dung. Hay dung tien trinh dang giu cong truoc khi khoi dong phien moi.`);
      } else {
        console.error(`Khong the mo cong 127.0.0.1:${port} (${err.code || err.message}).`);
      }
      process.exit(1);
    });
    srv.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      srv.close(() => process.exit(0));
    });
  ' "$port"; then
    exit 1
  fi
}

admin_port=5173
mapfile -t emulator_ports < <(node -e '
  const fs = require("node:fs");
  const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  for (const val of Object.values(cfg.emulators || {})) {
    if (val && typeof val === "object" && val.port && val.enabled !== false) {
      console.log(val.port);
    }
  }
' "$repo_root/firebase.json")

ports=("$admin_port" "${emulator_ports[@]}")
kala_recommendation_port=8786
if $setup_all; then
  ports+=("$kala_recommendation_port")
fi

ui_port="$(node -e '
  const fs = require("node:fs");
  const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (cfg.emulators?.ui?.enabled && cfg.emulators?.ui?.port) {
    console.log(cfg.emulators.ui.port);
  }
' "$repo_root/firebase.json")"

functions_port="$(node -e '
  const fs = require("node:fs");
  const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (cfg.emulators?.functions?.port) {
    console.log(cfg.emulators.functions.port);
  }
' "$repo_root/firebase.json")"

for port in "${ports[@]}"; do
  assert_local_port_available "$port"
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

initialize_local_setup() {
  local required_node_major node_version java_line java_major py_cmd kala_setup
  required_node_major="$(tr -d '[:space:]' < "$repo_root/.nvmrc")"
  node_version="$(node --version)"
  if [[ "$node_version" != "v${required_node_major}."* ]]; then
    echo "Can Node.js $required_node_major tren PATH. Phien ban tren PATH la $node_version." >&2
    exit 1
  fi

  java_line="$(java -version 2>&1 | head -n 1)"
  if [[ "$java_line" =~ \"([0-9]+) ]]; then
    java_major="${BASH_REMATCH[1]}"
  else
    java_major=0
  fi
  if (( java_major < 21 )); then
    echo "Can Java 21 tro len (hien tai: $java_line). Hay kiem tra JAVA_HOME." >&2
    exit 1
  fi

  if ! py_cmd="$(find_python312)"; then
    echo "Can Python 3.12 64-bit de setup KALA/E5/FAISS." >&2
    exit 1
  fi

  echo "Dang cai dependencies cua backend va admin web..."
  (cd "$repo_root" && npm ci --include=dev --no-audit --no-fund)

  kala_setup="$script_dir/personalization/setup_kala.py"
  local -a kala_args=()
  if [[ -n "$kala_venv" ]]; then
    local abs_venv
    abs_venv="$(node -e 'console.log(require("node:path").resolve(process.argv[1]))' "$kala_venv")"
    kala_args=(--venv "$abs_venv")
  fi
  "$py_cmd" -X utf8 -B "$kala_setup" "${kala_args[@]}"
  export FALLEN_SEED_KALA=1

  echo "Dang build admin web cho Hosting Emulator..."
  (
    cd "$repo_root"
    while IFS='=' read -r k v; do
      [[ -n "$k" ]] && export "$k=$v"
    done < <(node -e '
      const fs = require("node:fs");
      const { parseEnv } = require("node:util");
      const env = parseEnv(fs.readFileSync(process.argv[1], "utf8"));
      for (const [k, v] of Object.entries(env)) {
        console.log(`${k}=${v}`);
      }
    ' "$admin_env_example")
    npm run build -w admin-web
  )
}

find_adb_executable() {
  if command -v adb >/dev/null 2>&1; then
    command -v adb
    return 0
  fi
  local -a candidates=()
  [[ -n "${ANDROID_SDK_ROOT:-}" ]] && candidates+=("$ANDROID_SDK_ROOT")
  [[ -n "${ANDROID_HOME:-}" ]] && candidates+=("$ANDROID_HOME")
  if [[ -f "$mobile_root/local.properties" ]]; then
    local sdk_dir
    sdk_dir="$(grep -E '^sdk\.dir=' "$mobile_root/local.properties" | head -n 1 | sed 's/^sdk\.dir=//; s/\\:/:/g; s/\\\\/\\/g' || true)"
    [[ -n "$sdk_dir" ]] && candidates+=("$sdk_dir")
  fi
  candidates+=("$HOME/Android/Sdk")
  local root
  for root in "${candidates[@]}"; do
    if [[ -x "$root/platform-tools/adb" ]]; then
      echo "$root/platform-tools/adb"
      return 0
    fi
  done
  return 1
}

connect_mobile_app() {
  if [[ -x "$mobile_script" ]]; then
    local -a mobile_args=(--connect-only)
    [[ -n "$serial" ]] && mobile_args+=(--serial "$serial")
    bash "$mobile_script" "${mobile_args[@]}"
    return
  fi

  local adb_bin target_serial
  if ! adb_bin="$(find_adb_executable)"; then
    echo "Khong tim thay adb tren PATH, ANDROID_SDK_ROOT/ANDROID_HOME, hoac local.properties." >&2
    exit 1
  fi

  mapfile -t online_devices < <("$adb_bin" devices | tail -n +2 | awk '$2 == "device" { print $1 }')
  if [[ -n "$serial" ]]; then
    local found=false d
    for d in "${online_devices[@]}"; do
      [[ "$d" == "$serial" ]] && found=true && break
    done
    if ! $found; then
      echo "ADB device '$serial' khong online. Kiem tra 'adb devices' va thu lai." >&2
      exit 1
    fi
    target_serial="$serial"
  elif (( ${#online_devices[@]} == 1 )); then
    target_serial="${online_devices[0]}"
  elif (( ${#online_devices[@]} == 0 )); then
    echo "Khong co thiet bi Android nao dang online. Bat emulator hoac ket noi thiet bi roi thu lai." >&2
    exit 1
  else
    echo "Co nhieu hon 1 thiet bi Android online. Thu lai voi --serial <device-id>." >&2
    exit 1
  fi

  echo "Dang cau hinh adb reverse cho thiet bi $target_serial (9099, 5001, 9199)..."
  local existing_routes port
  existing_routes="$("$adb_bin" -s "$target_serial" reverse --list)"
  for port in 9099 5001 9199; do
    if ! grep -qE "\\btcp:${port}[[:space:]]+tcp:${port}$" <<< "$existing_routes"; then
      "$adb_bin" -s "$target_serial" reverse --no-rebind "tcp:$port" "tcp:$port"
    fi
  done

  if ! $setup_all; then
    echo "Dang nap du lieu va tai khoan demo vao Firebase Emulator..."
    (cd "$repo_root" && npm run seed)
  fi

  local learner_email="${SEED_LEARNER_EMAIL:-learner@fallen.local}"
  local seed_password="${SEED_PASSWORD:-Local-demo-2026!}"
  echo "Dang xac minh dang nhap learner ($learner_email) tren Auth Emulator..."
  node -e '
    const [email, password] = process.argv.slice(1);
    fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    }).then(async (res) => {
      const data = await res.json();
      if (!res.ok || !data.localId) {
        console.error("Learner sign-in verification failed:", JSON.stringify(data));
        process.exit(1);
      }
    }).catch((err) => { console.error(err); process.exit(1); });
  ' "$learner_email" "$seed_password"

  echo "Dang build va cai dat Android debug app voi 127.0.0.1 emulator routing..."
  (
    cd "$mobile_root"
    export ANDROID_SERIAL="$target_serial"
    ./gradlew :app:assembleDebug -PfirebaseEmulatorHost=127.0.0.1
  )
  local debug_apk="$mobile_root/app/build/outputs/apk/debug/app-debug.apk"
  if [[ ! -f "$debug_apk" ]]; then
    echo "Gradle da hoan tat nhung khong tim thay APK tai $debug_apk" >&2
    exit 1
  fi
  "$adb_bin" -s "$target_serial" install -r "$debug_apk"
  "$adb_bin" -s "$target_serial" shell am start -n "vn.fallen.mobile.debug/com.fallen.app.MainActivity"
  echo "Phien Android debug da san sang. Dang nhap voi tai khoan $learner_email."
}

firebase_pid=""
admin_pid=""
kala_pid=""
cleaning_up=false

kill_process_group() {
  local pid="$1"
  [[ -z "$pid" ]] && return 0
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    local i
    for (( i = 0; i < 10; i++ )); do
      kill -0 "$pid" 2>/dev/null || return 0
      sleep 0.2
    done
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  trap '' INT TERM
  if $cleaning_up; then
    return
  fi
  cleaning_up=true
  if [[ -n "$firebase_pid" || -n "$admin_pid" ]]; then
    echo ""
    echo "Dang dung backend va admin web..."
  fi
  kill_process_group "$admin_pid"
  kill_process_group "$firebase_pid"
  kill_process_group "$kala_pid"
  wait "$admin_pid" 2>/dev/null || true
  wait "$firebase_pid" 2>/dev/null || true
  wait "$kala_pid" 2>/dev/null || true
}

trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM
trap 'cleanup' EXIT

if $setup_all; then
  mkdir -p "$repo_root/.local"
  exec 9>"$repo_root/.local/setup-all.lock"
  if ! flock -n 9; then
    echo "Khong mo duoc khoa setup. Hay kiem tra co phien setup:all nao dang chay." >&2
    exit 1
  fi
  initialize_local_setup
  if [[ -z "${FUNCTIONS_DISCOVERY_TIMEOUT:-}" ]]; then
    export FUNCTIONS_DISCOVERY_TIMEOUT=60
  fi
  for port in "${ports[@]}"; do
    assert_local_port_available "$port"
  done
fi

for binary in firebase tsc vite; do
  if [[ ! -e "$repo_root/node_modules/.bin/$binary" ]]; then
    echo "Chua co dependencies. Hay chay \"npm ci\" tai thu muc fallEN." >&2
    exit 1
  fi
done

if [[ ! -f "$admin_env_file" ]]; then
  cp "$admin_env_example" "$admin_env_file"
  echo "Da tao admin-web/.env.local tu cau hinh emulator mau."
fi

if $setup_all; then
  kala_python="${kala_venv:-$repo_root/.local/kala-venv}/bin/python"
  export FALLEN_KALA_RECOMMENDER_PORT="$kala_recommendation_port"
  setsid "$kala_python" -X utf8 -B "$script_dir/personalization/recommend_kala.py" \
    --port "$kala_recommendation_port" 9>&- &
  kala_pid=$!
fi

echo "Dang khoi dong Firebase backend va admin web..."
echo "Nhan Ctrl+C de dung ca hai."

setsid bash -c 'cd "$1" && exec npm run emulators' _ "$repo_root" 9>&- &
firebase_pid=$!

setsid bash -c 'cd "$1" && exec npm run dev' _ "$repo_root" 9>&- &
admin_pid=$!

start_ts="$(date +%s)"
ready=false

while true; do
  if $setup_all && ! kill -0 "$kala_pid" 2>/dev/null; then
    kala_status=0
    wait "$kala_pid" || kala_status=$?
    echo "KALA E5 + FAISS da dung (exit code $kala_status). Xem log phia tren." >&2
    exit 1
  fi
  if ! kill -0 "$firebase_pid" 2>/dev/null; then
    wait "$firebase_pid" || status=$?
    echo "Firebase da dung (exit code ${status:-1}). Xem log phia tren." >&2
    exit 1
  fi
  if ! kill -0 "$admin_pid" 2>/dev/null; then
    wait "$admin_pid" || status=$?
    echo "Admin web da dung (exit code ${status:-1}). Xem log phia tren." >&2
    exit 1
  fi

  if ! $ready; then
    pending_ports=()
    for port in "${ports[@]}"; do
      if ! test_local_port "$port"; then
        pending_ports+=("$port")
      fi
    done

    local_ports_ready=false
    if (( ${#pending_ports[@]} == 0 )); then
      local_ports_ready=true
    fi

    dictionary_ready=false
    if $local_ports_ready; then
      if ! $setup_all || { [[ -n "$functions_port" ]] && test_local_dictionary_callable "$functions_port"; }; then
        dictionary_ready=true
      fi
    fi

    if $dictionary_ready; then
      if $setup_all; then
        echo "Dang nap du lieu va tai khoan demo vao Firebase Emulator..."
        (cd "$repo_root" && npm run seed)
      fi
      ready=true
      echo "Server local da san sang."
      echo "Admin:       http://127.0.0.1:$admin_port"
      if [[ -n "$ui_port" ]]; then
        echo "Emulator UI: http://127.0.0.1:$ui_port"
      fi
      if $build_offline; then
        echo "Dang tao kho tu dien cho app Android..."
        FALLEN_LOCAL_BACKEND_ROOT="$repo_root" node "$offline_script" --running --python "$kala_python"
      fi
      if $mobile; then
        connect_mobile_app
      fi
    else
      now_ts="$(date +%s)"
      if (( now_ts - start_ts >= startup_timeout )); then
        if $local_ports_ready; then
          echo "Firebase Functions da mo cong nhung callable findWords chua san sang. Xem log nap Cloud Functions phia tren." >&2
        else
          echo "Het thoi gian khoi dong. Cac cong chua san sang: ${pending_ports[*]}. Xem log phia tren." >&2
        fi
        exit 1
      fi
    fi
  fi

  sleep 0.5
done
