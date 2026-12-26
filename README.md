# Energie: schlichte App für FENECON-Anlagen (FEMS)

Zeigt die Werte eines FENECON-Wechselrichters mit Speicher auf Android und iOS. Die App spricht
im Heimnetz direkt mit dem FEMS, ohne Cloud, und liest nur; Einstellungen der Anlage ändert sie nie.

| Seite | Inhalt |
|---|---|
| Aktuell | Energiefluss live: Solar, Haus, Batterie, Netz. Dazu die Werte von heute |
| Verbrauch | Was das Haus verbraucht hat und woher es kam: Solar, Batterie, Netz |
| Erzeugung | Wohin der Solarstrom ging, und was Solar, Batterie und Netz geliefert haben |
| Statistik | Erzeugung und Verbrauch über die Zeit, Autarkie, Eigenverbrauch, Ladestand, Bilanz |

Verbrauch, Erzeugung und Statistik gibt es je Tag, Monat, Jahr und gesamt.

## Einrichten

Beim ersten Start *Automatisch suchen* antippen oder die IP-Adresse des FEMS von Hand eingeben
(Geräteliste im Router). Die Suche prüft alle 254 Adressen im Netz des Handys (/24). Das lokale
Gast-Passwort ist ab Werk `user`. Das Handy muss im selben Netz sein; unterwegs geht es per VPN
ins Heimnetz. Zur Anlage gibt es auch eine Demo mit Beispieldaten.

## Bauen

Nötig ist Node 24. `npm install && npx cap sync`, danach:

- **Android:** `cd android && ./gradlew assembleDebug` (Android-SDK nötig). Ergebnis:
  `android/app/build/outputs/apk/debug/app-debug.apk`.
- **iOS:** auf einem Mac `npx cap open ios`, in Xcode unter *Signing & Capabilities* das eigene Team
  wählen und auf dem iPhone starten. Mit kostenloser Apple-ID läuft die App 7 Tage, dann neu aufspielen.
- **Ohne Installation:** `npm start` auf einem Rechner im Heimnetz und die angezeigte Adresse im
  Handy-Browser öffnen, in Safari dann *Teilen → Zum Home-Bildschirm*.

## Entwickeln

- `npm run fake-fems` startet ein nachgebildetes FEMS auf Port 8085, `npm test` die Tests.
- Die Oberfläche liegt ohne Build-Schritt in `www/`. Nach Änderungen `npx cap sync` ausführen.

## Grenzen

- FEMS speichert lokal rund 15 Monate. Ältere Monate zeigt die App nicht; *Gesamt* nutzt die
  Zählerstände seit Inbetriebnahme.
- Monats- und Jahreswerte des laufenden Tages hinken bis zu einer Stunde nach, weil FEMS die
  Zähler stündlich speichert.
