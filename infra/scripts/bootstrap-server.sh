#!/usr/bin/env bash
# One-time hardening + Docker setup for a fresh Ubuntu 24.04 host (any provider, amd64 or arm64).
# Run as root (or with sudo) from the provider console or the first SSH session:
#
#   sudo bash bootstrap-server.sh <deploy-user> "<ssh-public-key>" [ssh-allow-cidr]
#
# Result: Docker Engine + Compose plugin, a non-root deploy user (docker group, key-only SSH),
# root login and password login off, ufw allowing only SSH (optionally from one CIDR), no
# HTTP ports (traffic arrives through the Cloudflare Tunnel), fail2ban, unattended security
# upgrades, 2 GB swap, Asia/Dhaka time, Docker log rotation, and age for backups.
# Safe to re-run. Keep the current SSH session open until a new login as <deploy-user> works.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
[ $# -ge 2 ] || { echo "usage: $0 <deploy-user> \"<ssh-public-key>\" [ssh-allow-cidr]" >&2; exit 2; }
USER_NAME=$1
PUBKEY=$2
SSH_FROM=${3:-}
. /etc/os-release
[ "$ID" = ubuntu ] && [ "${VERSION_ID%%.*}" -ge 24 ] || echo "⚠ tested on Ubuntu 24.04, this is $PRETTY_NAME"
case "$PUBKEY" in ssh-ed25519\ * | ssh-rsa\ * | ecdsa-sha2-*) ;; *) echo "✖ not an SSH public key" >&2; exit 1 ;; esac

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl git ufw fail2ban unattended-upgrades age

# --- Docker Engine from Docker's apt repository (multi-arch) ---
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }
JSON
systemctl enable --now docker
systemctl restart docker

# --- Deploy user: key-only, docker group, no password ---
id "$USER_NAME" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$USER_NAME"
usermod -aG docker "$USER_NAME"
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "/home/$USER_NAME/.ssh"
touch "/home/$USER_NAME/.ssh/authorized_keys"
grep -qxF "$PUBKEY" "/home/$USER_NAME/.ssh/authorized_keys" || echo "$PUBKEY" >> "/home/$USER_NAME/.ssh/authorized_keys"
chown "$USER_NAME:$USER_NAME" "/home/$USER_NAME/.ssh/authorized_keys"
chmod 600 "/home/$USER_NAME/.ssh/authorized_keys"
install -d -m 750 -o "$USER_NAME" -g "$USER_NAME" /srv

# --- SSH: keys only, no root ---
cat > /etc/ssh/sshd_config.d/99-hardening.conf <<'CONF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
X11Forwarding no
MaxAuthTries 3
CONF
sshd -t
systemctl reload ssh

# --- Firewall: SSH only. No 80/443: the Cloudflare Tunnel is outbound-only. ---
ufw default deny incoming
ufw default allow outgoing
if [ -n "$SSH_FROM" ]; then ufw allow from "$SSH_FROM" to any port 22 proto tcp; else ufw allow OpenSSH; fi
ufw --force enable

# --- fail2ban (sshd jail is on by default), automatic security updates ---
systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades

# --- Swap (2 GB) when none exists, timezone for logs and the 02:00 backup ---
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
timedatectl set-timezone Asia/Dhaka

echo "✔ $(hostname) ready. Test now, in a NEW terminal: ssh $USER_NAME@<host>"
echo "  Docker $(docker --version | cut -d' ' -f3) · Compose $(docker compose version --short) · $(dpkg --print-architecture)"
