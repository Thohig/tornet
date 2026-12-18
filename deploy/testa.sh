#!/bin/sh
# Provar utläggningen på den egna datorn: tornet-deploy och tornet-byt med en låtsad systemctl som startar och
# stoppar servern på port 8806, i en tillfällig mapp. Huset ska följa med varje byte, en version som inte svarar ska
# ge tillbaka den förra med huset från före bytet, och paket med fel filer ska inte tas emot.
#
#   sh deploy/testa.sh
set -eu
cd "$(dirname "$0")/.."
ROOT=$(pwd)
T=$(mktemp -d)
PORT=8806
export TORNET_DIR="$T/opt" TORNET_STATE="$T/state" TORNET_HALSA="http://127.0.0.1:$PORT/tornet/halsa"
export TORNET_SYSTEMCTL="sh $T/systemctl" TORNET_BYT="sh $ROOT/deploy/tornet-byt"
mkdir -p "$TORNET_DIR" "$TORNET_STATE"
FEL=0
ok() { echo "✓ $1"; }
nej() { echo "✗ $1" >&2; FEL=$((FEL + 1)); }

# Den låtsade systemctl: start/stop tornet (SIGTERM sparar huset, som i tjänsten).
cat > "$T/systemctl" <<EOF
case "\$1" in
  start) TORNET_PORT=$PORT TORNET_DATA="$TORNET_STATE" TORNET_SNAP_S=2 node "$TORNET_DIR/aktuell/server/index.mjs" > "$T/server.log" 2>&1 &
         echo \$! > "$T/pid" ;;
  stop)  if [ -f "$T/pid" ]; then P=\$(cat "$T/pid"); kill \$P 2> /dev/null || true
           while kill -0 \$P 2> /dev/null; do sleep 0.2; done; rm -f "$T/pid"; fi ;;
esac
EOF
slut() { sh "$T/systemctl" stop; rm -rf "$T"; }
trap slut EXIT
halsa() { curl -fsS -m 2 "$TORNET_HALSA"; }
steg() { halsa | sed 's/.*"steg":\([0-9]*\).*/\1/'; }
paket() { (cd "$1" && COPYFILE_DISABLE=1 tar -czf "$2" $3); }

# 1. Första utläggningen.
sh deploy/packa.sh "$T/v1.tgz" > /dev/null
R=$(sh deploy/tornet-deploy < "$T/v1.tgz" 2>&1 || true)
case "$R" in *utlagd:*) ok "första utläggningen: $(echo "$R" | tail -1)" ;; *) nej "första utläggningen: $R" ;; esac
sleep 3
S1=$(steg || echo 0)
[ "${S1:-0}" -gt 0 ] && ok "huset går (steg $S1)" || nej "huset går inte"

# 2. Samma paket igen.
R=$(sh deploy/tornet-deploy < "$T/v1.tgz" 2>&1 || true)
case "$R" in *oförändrad*) ok "samma paket: ingen omstart" ;; *) nej "samma paket: $R" ;; esac

# 3. En ny version: huset följer med.
mkdir "$T/v2" && tar -xzf "$T/v1.tgz" -C "$T/v2"
echo "// ny version" >> "$T/v2/server/index.mjs"
paket "$T/v2" "$T/v2.tgz" "package.json src server tests"
sleep 2
FORE=$(steg)
R=$(sh deploy/tornet-deploy < "$T/v2.tgz" 2>&1 || true)
case "$R" in *utlagd:*) ok "ny version utlagd" ;; *) nej "ny version: $R" ;; esac
EFTER=$(steg || echo 0)
[ "${EFTER:-0}" -ge "$FORE" ] && ok "huset följde med bytet (steg $FORE → $EFTER)" || nej "huset började om (steg $FORE → $EFTER)"
grep -q "Huset inläst" "$T/server.log" && ok "den nya versionen läste in huset" || nej "den nya versionen läste inte in huset"

# 4. En version som inte startar: den förra kommer tillbaka, med huset.
mkdir "$T/v3" && tar -xzf "$T/v1.tgz" -C "$T/v3"
printf 'throw new Error("trasig");\n' >> "$T/v3/server/index.mjs"
paket "$T/v3" "$T/v3.tgz" "package.json src server tests"
FORE=$(steg)
R=$(sh deploy/tornet-deploy < "$T/v3.tgz" 2>&1 || true)
case "$R" in *"svarade inte"*) ok "en trasig version läggs inte ut" ;; *) nej "trasig version: $R" ;; esac
sleep 2
EFTER=$(steg || echo 0)
[ "${EFTER:-0}" -ge "$FORE" ] && ok "den förra versionen är tillbaka med huset (steg $FORE → $EFTER)" || nej "efter den trasiga: $(halsa || echo 'svarar inte')"

# 5. Paket som inte tas emot.
mkdir "$T/v4" && tar -xzf "$T/v1.tgz" -C "$T/v4" && echo 'echo hej' > "$T/v4/evil.sh"
paket "$T/v4" "$T/v4.tgz" "package.json src server tests evil.sh"
R=$(sh deploy/tornet-deploy < "$T/v4.tgz" 2>&1 || true)
case "$R" in *"otillåten fil"*) ok "en fil utanför spelet tas inte emot" ;; *) nej "fil utanför: $R" ;; esac
ln -s /etc/passwd "$T/v4/server/lank.mjs"
paket "$T/v4" "$T/v5.tgz" "package.json src server tests"
R=$(sh deploy/tornet-deploy < "$T/v5.tgz" 2>&1 || true)
case "$R" in *"länkar"*) ok "en länk tas inte emot" ;; *) nej "länk: $R" ;; esac
R=$(echo "inget paket" | sh deploy/tornet-deploy 2>&1 || true)
case "$R" in *"inget tar.gz"*) ok "något annat än ett paket tas inte emot" ;; *) nej "inget paket: $R" ;; esac

[ "$FEL" -eq 0 ] && echo "✓ utläggningen fungerar" || { echo "✗ $FEL fel"; cat "$T/server.log" >&2; exit 1; }
