# ticketingpeter – termelési hibajegyek (demo)

Termelési problémák bejelentése fotóval (Veritas). Két oldal:

| Oldal | URL | Ki használja |
|---|---|---|
| Bejelentő | `/feltoltes` | Péter / termelés – telefonról fotó + rövid leírás |
| Admin | `/admin` | állapot, prioritás, gépsor, válasz, törlés, gépsor-lista, CSV export |

Kezdőlap: `/` (két gomb). Cél URL: **https://ticketingpeter.vitarius.hu**

> **Nincs bejelentkezés.** Aki ismeri a címet, látja, módosítja és törölheti a
> hibajegyeket. Demóra jó; ha tovább él, védd az `/admin` és `/api` útvonalakat a
> reverse proxyban (pl. Caddy `basic_auth`), vagy tegyük be a jelszót az appba.

## Technika

- Node.js ≥ 18, **nincs npm függőség** – nincs `npm install`.
- Adat: `DATA_DIR/tickets.json`, `DATA_DIR/lines.json`, fotók: `DATA_DIR/uploads/<id>/`.
- Fotók a böngészőben 1920 px-re kicsinyítve (JPEG), max 10 db / jegy.
- CSV: UTF-8 BOM, `;` elválasztó – Excel magyar beállítással közvetlenül nyitja.

| Környezeti változó | Alapértelmezés |
|---|---|
| `PORT` | `3000` |
| `HOST` | `0.0.0.0` |
| `DATA_DIR` | `./data` |

## Helyi futtatás

```bash
node server.js
# http://localhost:3000
```

## Telepítés a Pi-re (egyszer)

```bash
# Node (ha nincs): node -v  → ha < 18:
#   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs

sudo git clone https://github.com/svhss/ticketingpeter.git /opt/ticketingpeter
sudo mkdir -p /var/lib/ticketingpeter
sudo chown -R "$USER": /opt/ticketingpeter /var/lib/ticketingpeter

# service: a User= sort írd át a saját felhasználódra
sed "s/^User=pi$/User=$USER/" /opt/ticketingpeter/ticketingpeter.service | sudo tee /etc/systemd/system/ticketingpeter.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now ticketingpeter
curl -s http://localhost:3000/healthz   # → ok
```

Utána a `ticketingpeter.vitarius.hu` aldomaint a reverse proxyban a Pi `:3000` portjára kell irányítani.
Feltöltési limit a proxyban legalább **60 MB** legyen (pl. nginx `client_max_body_size 60m;`).

## Frissítés

```bash
/opt/ticketingpeter/update.sh
```

(`git pull --ff-only` + `systemctl restart ticketingpeter`.)

## Napló, mentés

```bash
journalctl -u ticketingpeter -f          # napló
sudo tar czf ~/ticketingpeter-backup.tgz -C /var/lib ticketingpeter   # adat mentése
```
