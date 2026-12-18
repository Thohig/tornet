#!/bin/sh
# Ställer in servern för Tornet. Körs en gång som root och går att köra igen:
#
#   sh installera.sh "<publik nyckel för utläggningen>"
#
# Filerna tornet.service, tornet-byt.service, tornet-deploy och tornet-byt ska ligga i samma mapp som skriptet.
# Servern ska redan vara uppsatt med cloud-init.yaml från serverrepot (thohig-server-hetzner), där Caddy skickar
# /tornet* till 127.0.0.1:8803. Skriptet rör inte Caddy, ufw eller de andra spelen. Själva servern kommer med första
# utläggningen från GitHub Actions (.github/workflows/pages.yml). Huset sparas i /var/lib/tornet (StateDirectory)
# och följer med varje byte av version. UTREDNING-multiplayer.md, fas 7.
set -eu
cd "$(dirname "$0")"

KEY="${1:-}"
case "$KEY" in
  ssh-ed25519\ *) ;;
  *) echo "Ange den publika nyckeln (ssh-ed25519 …) som första argument." >&2; exit 1 ;;
esac
[ "$(id -u)" -eq 0 ] || { echo "Kör som root." >&2; exit 1; }
command -v node > /dev/null || { echo "Node saknas." >&2; exit 1; }
command -v curl > /dev/null || { echo "curl saknas." >&2; exit 1; }
for f in tornet.service tornet-byt.service tornet-deploy tornet-byt; do
  [ -f "$f" ] || { echo "$f saknas bredvid skriptet." >&2; exit 1; }
done
sh -n tornet-deploy
sh -n tornet-byt

# 1. Användaren som lägger ut. Får bara köra tornet-deploy och starta bytet.
if ! id tornet-deploy > /dev/null 2>&1; then
  useradd --system --create-home --shell /bin/sh tornet-deploy
fi
passwd -l tornet-deploy > /dev/null
# Hemmet och nyckelfilen ägs av root: tornet-deploy kör paketets kod (importkontrollen) och ska inte kunna skriva
# bort restrict, byta ut .ssh eller lägga till en egen nyckel.
chown root:root /home/tornet-deploy
chmod 755 /home/tornet-deploy
install -d -m 755 -o root -g root /home/tornet-deploy/.ssh
printf 'restrict,command="/usr/local/bin/tornet-deploy" %s\n' "$KEY" > /home/tornet-deploy/.ssh/authorized_keys
chown root:root /home/tornet-deploy/.ssh/authorized_keys
chmod 644 /home/tornet-deploy/.ssh/authorized_keys

install -m 755 tornet-deploy /usr/local/bin/tornet-deploy
install -m 755 tornet-byt /usr/local/bin/tornet-byt
# /opt/tornet (pekarna aktuell och forra, läget, kopian av huset före ett byte) ägs av root. tornet-deploy skriver
# bara i utlagg, där versionerna ligger: den kör paketets kod, och root skriver aldrig där.
install -d -m 755 -o root -g root /opt/tornet
install -d -m 755 -o tornet-deploy -g tornet-deploy /opt/tornet/utlagg

SUDOERS=/etc/sudoers.d/tornet-deploy
printf 'tornet-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl start tornet-byt.service\n' > "$SUDOERS.tmp"
chmod 440 "$SUDOERS.tmp"
visudo -cf "$SUDOERS.tmp" > /dev/null
mv "$SUDOERS.tmp" "$SUDOERS"

# 2. Tjänsten (startar först när en version finns) och bytet.
install -m 644 tornet.service /etc/systemd/system/tornet.service
install -m 644 tornet-byt.service /etc/systemd/system/tornet-byt.service
systemctl daemon-reload
systemctl enable tornet > /dev/null

# 3. Caddy hör till serverrepot och har vägen /tornet*. Kontrollera bara att den finns.
if curl -fsS -m 3 "${CADDY_ADMIN:-http://127.0.0.1:2019}/config/" 2> /dev/null | grep -q '127.0.0.1:8803'; then
  echo "Caddy skickar /tornet till tjänsten."
else
  echo "Obs: Caddy skickar inte /tornet till 127.0.0.1:8803. Lägg ut Caddyfile från serverrepot" >&2
  echo "(caddy/installera.sh där); det här skriptet rör inte Caddy." >&2
fi

echo "Klart. Tjänsten startar vid första utläggningen."
