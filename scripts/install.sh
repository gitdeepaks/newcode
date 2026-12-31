#!/bin/sh
set -eu

REPO="${NEWCODE_GITHUB_REPO:-gitdeepaks/newcode}"
VERSION="${NEWCODE_VERSION:-latest}"
INSTALL_DIR="${NEWCODE_INSTALL_DIR:-$HOME/.newcode}"
BIN_DIR="${NEWCODE_BIN_DIR:-$HOME/.local/bin}"

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "newcode install error: '$1' is required." >&2
    exit 1
  fi
}

need curl
need tar

if ! command -v bun >/dev/null 2>&1; then
  echo "newcode requires Bun." >&2
  echo "Install Bun first:" >&2
  echo "  curl -fsSL https://bun.sh/install | bash" >&2
  exit 1
fi

# Older versions load a .env file from the folder newcode is started in. Only
# ask for the version: `bun -e` would run code that this folder's bunfig names.
bun_version="$(bun --version 2>/dev/null || true)"
if ! printf '%s\n' "$bun_version" | awk -F '[.-]' '
  { ok = $1 > 1 || ($1 == 1 && ($2 > 3 || ($2 == 3 && $3 >= 3))) }
  END { exit !(ok && $1 ~ /^[0-9]+$/) }
'; then
  echo "newcode needs Bun 1.3.3 or newer. You have Bun ${bun_version:-unknown}." >&2
  echo "Upgrade it, then run this installer again:" >&2
  echo "  bun upgrade" >&2
  exit 1
fi

os="$(uname -s | tr '[:upper:]' '[:lower:]')"
arch="$(uname -m)"

case "$os" in
  darwin) platform="darwin" ;;
  linux) platform="linux" ;;
  *)
    echo "newcode install error: unsupported OS '$os'." >&2
    exit 1
    ;;
esac

case "$arch" in
  arm64|aarch64) cpu="arm64" ;;
  x86_64|amd64) cpu="x64" ;;
  *)
    echo "newcode install error: unsupported CPU '$arch'." >&2
    exit 1
    ;; 
esac

artifact="newcode-$platform-$cpu.tar.gz"

if [ "$VERSION" = "latest" ]; then
  url="https://github.com/$REPO/releases/latest/download/$artifact"
else
  url="https://github.com/$REPO/releases/download/$VERSION/$artifact"
fi

INSTALL_DIR="${INSTALL_DIR%/}"
parent="$(dirname "$INSTALL_DIR")"
mkdir -p "$parent" "$BIN_DIR"

# Beside the installed version, so that swapping the two is only a rename.
tmp="$(mktemp -d "$parent/.newcode-install.XXXXXX")"
new="$tmp/newcode"
old="$tmp/old"

is_there() {
  [ -e "$1" ] || [ -L "$1" ]
}

cleanup() {
  if is_there "$old" && ! is_there "$INSTALL_DIR"; then
    if ! mv "$old" "$INSTALL_DIR"; then
      echo "Your installed version is in $old. Move it to $INSTALL_DIR to use it." >&2
      return
    fi
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "newcode install error: $1" >&2
  if is_there "$INSTALL_DIR" || is_there "$old"; then
    echo "Your installed version is unchanged." >&2
  fi
  exit 1
}

echo "Downloading $artifact from $REPO..."
curl -fL "$url" -o "$tmp/$artifact" || fail "$artifact could not be downloaded."

# -o: as root too, the files belong to whoever installs them.
tar -xzof "$tmp/$artifact" -C "$tmp" ||
  fail "the download is damaged or incomplete. Try again."
for file in bin/newcode dist/index.js package.json; do
  [ -s "$new/$file" ] || fail "the download has no $file. Try again."
done
chmod +x "$new/bin/newcode"

if is_there "$INSTALL_DIR"; then
  mv "$INSTALL_DIR" "$old" || fail "$INSTALL_DIR could not be replaced."
fi
mv "$new" "$INSTALL_DIR" || fail "$INSTALL_DIR could not be written."

ln -sfn "$INSTALL_DIR/bin/newcode" "$BIN_DIR/newcode"

echo "newcode installed to $INSTALL_DIR"
echo "Command linked at $BIN_DIR/newcode"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo "Add $BIN_DIR to your PATH to run 'newcode' directly."
    ;;
esac

echo "Run: newcode"
