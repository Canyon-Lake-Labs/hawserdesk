#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Copyright (c) 2026 Canyon Lake Labs.
# HawserDesk Linux dependency bootstrap: Tauri 2 + WebKitGTK/GTK/AppIndicator/NSIS.
set -euo pipefail

CHECK=0
CI=0
SKIP_NPM=0
SKIP_NODE=0
WITH_XVFB=1

usage() {
  cat <<'EOF'
Usage: scripts/bootstrap-linux.sh [options]

Options:
  --check       Dry run: detect distro and print commands without changing the system
  --ci          Non-interactive mode (assume yes, no color/prompts)
  --skip-npm    Do not run npm install for Tauri CLI/workspace dependencies
  --skip-node   Do not try to install Node.js 22 when it is missing
  -h, --help    Show this help

Supported package managers: apt (Debian/Ubuntu/Mint), dnf (Fedora/RHEL),
pacman (Arch/Manjaro). Installs Rust (rustup) if cargo is missing and Node.js 22
if node is missing or older than 22.
EOF
}

for arg in "$@"; do
  case "$arg" in
    --check) CHECK=1 ;;
    --ci) CI=1; export CI ;;
    --skip-npm) SKIP_NPM=1 ;;
    --skip-node) SKIP_NODE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

if [ "$CI" -eq 0 ] && [ -t 1 ]; then
  BOLD=$'\033[1m'; DIM=$'\033[2m'; GOLD=$'\033[38;5;220m'; RESET=$'\033[0m'
else
  BOLD=""; DIM=""; GOLD=""; RESET=""
fi
say() { printf '%s%s%s %s\n' "$GOLD" "•" "$RESET" "$*"; }
run() {
  if [ "$CHECK" -eq 1 ]; then
    printf '%s[dry-run]%s %s\n' "$DIM" "$RESET" "$*"
  else
    printf '%s+%s %s\n' "$DIM" "$RESET" "$*"
    "$@"
  fi
}
run_shell() {
  if [ "$CHECK" -eq 1 ]; then
    printf '%s[dry-run]%s %s\n' "$DIM" "$RESET" "$*"
  else
    printf '%s+%s %s\n' "$DIM" "$RESET" "$*"
    bash -c "$*"
  fi
}

# ---- distro/package manager detection
DISTRO_ID="unknown"; DISTRO_LIKE=""; DISTRO_NAME="Linux"
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  DISTRO_ID="${ID:-unknown}"
  DISTRO_LIKE="${ID_LIKE:-}"
  DISTRO_NAME="${PRETTY_NAME:-${NAME:-$DISTRO_ID}}"
fi

PM=""
case " $DISTRO_ID $DISTRO_LIKE " in
  *" debian "*|*" ubuntu "*|*" linuxmint "*|*" apt "*) PM=apt ;;
  *" fedora "*|*" rhel "*|*" centos "*|*" dnf "*) PM=dnf ;;
  *" arch "*|*" manjaro "*|*" pacman "*) PM=pacman ;;
esac
if [ -z "$PM" ]; then
  if command -v apt-get >/dev/null 2>&1; then PM=apt
  elif command -v dnf >/dev/null 2>&1; then PM=dnf
  elif command -v pacman >/dev/null 2>&1; then PM=pacman
  fi
fi
if [ -z "$PM" ]; then
  echo "Unsupported Linux distribution ($DISTRO_NAME). Supported: apt, dnf, pacman." >&2
  exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
  SUDO=""
elif command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  echo "This script needs root or sudo to install system packages." >&2
  exit 1
fi

say "Detected ${BOLD}${DISTRO_NAME}${RESET} — package manager: ${BOLD}${PM}${RESET}"
[ "$CHECK" -eq 1 ] && say "Dry-run mode: no packages or files will be modified."

# ---- package lists
APT_PKGS=(
  build-essential curl wget file ca-certificates pkg-config
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev
  librsvg2-dev libxdo-dev libssl-dev patchelf
  desktop-file-utils rpm
)
DNF_PKGS=(
  gcc gcc-c++ make curl wget file ca-certificates pkgconf-pkg-config
  webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel
  librsvg2-devel libxdo-devel openssl-devel patchelf
  desktop-file-utils fuse-libs rpm-build
)
PACMAN_PKGS=(
  base-devel curl wget file ca-certificates pkgconf
  webkit2gtk-4.1 gtk3 libappindicator-gtk3
  librsvg libxdo openssl patchelf
  desktop-file-utils fuse2 rpm-tools
)
if [ "$WITH_XVFB" -eq 1 ]; then
  APT_PKGS+=(xvfb); DNF_PKGS+=(xorg-x11-server-Xvfb); PACMAN_PKGS+=(xvfb)
fi

if [ "$PM" = "apt" ]; then
  # NSIS is available on Debian/Ubuntu; include for cross-packaging convenience.
  APT_PKGS+=(nsis)
  export DEBIAN_FRONTEND=noninteractive
  run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get update -y
  run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${APT_PKGS[@]}"
  # libfuse2 was renamed to libfuse2t64 on Ubuntu 24.04+.
  for pkg in libfuse2 libfuse2t64; do
    if apt-cache show "$pkg" >/dev/null 2>&1; then
      run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$pkg"
      break
    fi
  done
elif [ "$PM" = "dnf" ]; then
  DNF_PKGS+=(nsis)
  run $SUDO dnf makecache --refresh -y
  run $SUDO dnf install -y "${DNF_PKGS[@]}"
elif [ "$PM" = "pacman" ]; then
  PACMAN_PKGS+=(nsis)
  run $SUDO pacman -Sy --needed --noconfirm "${PACMAN_PKGS[@]}"
fi

# ---- Rust toolchain
if command -v cargo >/dev/null 2>&1; then
  say "Rust already installed: $(cargo --version)"
else
  say "Installing Rust via rustup"
  if [ "$CHECK" -eq 1 ]; then
    echo "[dry-run] curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal"
  else
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
    # shellcheck disable=SC1091
    source "$HOME/.cargo/env"
  fi
fi

# ---- Node.js 22+
NODE_OK=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "${NODE_MAJOR:-0}" -ge 22 ]; then NODE_OK=1; fi
fi
if [ "$NODE_OK" -eq 1 ]; then
  say "Node.js already installed: $(node --version)"
elif [ "$SKIP_NODE" -eq 1 ]; then
  say "Node.js 22+ missing; --skip-node set, continuing"
else
  say "Installing Node.js 22"
  if [ "$PM" = "apt" ]; then
    run_shell "curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -"
    run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
  elif [ "$PM" = "dnf" ]; then
    run_shell "$SUDO dnf module reset nodejs -y && $SUDO dnf module install nodejs:22/common -y"
  elif [ "$PM" = "pacman" ]; then
    run_shell "$SUDO pacman -S --needed --noconfirm nodejs npm"
  fi
fi

if [ "$SKIP_NPM" -eq 0 ]; then
  ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  cd "$ROOT"
  if [ -f package-lock.json ]; then
    run npm ci
  else
    run npm install
  fi
  if command -v npx >/dev/null 2>&1 && [ "$CHECK" -eq 0 ]; then
    say "Tauri CLI: $(npx --workspace @hawserdesk/desktop tauri --version 2>/dev/null || echo 'installed via npm workspaces')"
  fi
fi

say "Bootstrap complete."
if [ "$CHECK" -eq 1 ]; then
  say "Re-run without --check to apply changes."
else
  say "Next: make test  &&  make build-linux"
fi
