"""Set up KALA, Multilingual E5, and the prebuilt FAISS index, then run a sample search."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import venv


TOOLS = Path(__file__).resolve().parent
REPO = TOOLS.parents[1]
REQUIREMENTS = TOOLS / "requirements-retrieval.txt"
SAMPLE_QUERY = "từ vựng khi gọi món ở nhà hàng"


def default_venv():
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "fallen-kala" / "venv312"
    return REPO / ".local" / "kala-venv"


def environment_python(directory):
    config = directory / "pyvenv.cfg"
    python = directory / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not config.is_file() and directory.exists() and any(directory.iterdir()):
        raise ValueError(f"{directory} is not a Python environment. Choose another path with --venv.")
    if not python.is_file() or not config.is_file():
        venv.EnvBuilder(with_pip=True).create(directory)

    compatible, has_pip = subprocess.check_output(
        [python, "-I", "-B", "-c",
         "from importlib.util import find_spec; import sys; "
         "print(sys.version_info[:2] == (3, 12) and sys.maxsize > 2**32); "
         "print(find_spec('pip') is not None)"],
        text=True,
    ).splitlines()
    if compatible != "True":
        raise ValueError(f"{directory} must use Python 3.12 64-bit. Choose another path with --venv.")
    if has_pip != "True":
        subprocess.run([python, "-I", "-B", "-m", "ensurepip"], check=True)
    return python


def install_dependencies(python):
    pip = [python, "-I", "-B", "-m", "pip", "--disable-pip-version-check"]
    if sys.platform.startswith("linux"):
        torch_pin = next(
            line for line in REQUIREMENTS.read_text(encoding="utf-8").splitlines() if line.startswith("torch==")
        )
        subprocess.run([*pip, "install", "-q", "--index-url", "https://download.pytorch.org/whl/cpu", torch_pin], check=True)
    subprocess.run([*pip, "install", "-q", "-r", REQUIREMENTS], check=True)
    subprocess.run([*pip, "check"], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--venv", type=Path, default=default_venv(), help="Python environment directory")
    parser.add_argument("--index-dir", type=Path, help="Use an alternative directory for the FAISS index")
    args = parser.parse_args()
    if sys.version_info[:2] != (3, 12) or sys.maxsize <= 2**32:
        parser.error("Run setup with Python 3.12 64-bit.")

    import kala_retrieval as kala

    index = (args.index_dir or kala.DEFAULT_INDEX).resolve()
    try:
        print("[1/5] Checking or downloading KALA v3 data and index", flush=True)
        if not index.exists():
            kala.download_index(argparse.Namespace(index_dir=index, dataset=kala.DEFAULT_DATASET))
        kala.verify_installed_index(index, kala.DEFAULT_DATASET)
        stats = kala.verify_dataset(kala.DEFAULT_DATASET, index / "goi-y.jsonl")
        print(f"Verified {stats['wordCount']:,} words and {stats['meaningCount']:,} meanings.", flush=True)

        environment = args.venv.resolve()
        print(f"[2/5] Installing Python dependencies in {environment}", flush=True)
        python = environment_python(environment)
        install_dependencies(python)
        retrieval = [python, "-X", "utf8", "-B", TOOLS / "kala_retrieval.py"]

        print("[3/5] Checking or downloading the pinned E5 model", flush=True)
        subprocess.run([*retrieval, "download"], check=True)

        print("[4/5] Checking or downloading the FAISS index", flush=True)
        print(f"Using the verified KALA index at {index}.", flush=True)

        print("[5/5] Running a sample search", flush=True)
        subprocess.run([*retrieval, "search", SAMPLE_QUERY, "--index-dir", index, "--top-k", "5", "--device", "cpu"], check=True)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Setup failed: {error}\n")
    print("KALA setup complete.", flush=True)


if __name__ == "__main__":
    main()
