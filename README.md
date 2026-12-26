# Energie: schlichte App für FENECON-Anlagen (FEMS)

Zeigt die Werte eines FENECON-Wechselrichters mit Speicher auf Android und iOS. Die App spricht
im Heimnetz direkt mit dem FEMS, ohne Cloud (nur die Prognose holt Wetterdaten aus dem Internet), und liest nur; Einstellungen der Anlage ändert sie nie.

| Seite | Inhalt |
|---|---|
| Aktuell | Energiefluss live: Solar, Haus, Batterie, Netz. Dazu die Werte von heute |
| Verbrauch | Was das Haus verbraucht hat und woher es kam: Solar, Batterie, Netz |
| Erzeugung | Wohin der Solarstrom ging, und was Solar, Batterie und Netz geliefert haben |
| Statistik | Erzeugung und Verbrauch über die Zeit, Autarkie, Eigenverbrauch, Ladestand, Bilanz, Ersparnis in Euro, Vergleich zum Vorjahr |
| Prognose | Erwarteter Solarertrag der nächsten Tage, bestes Zeitfenster heute, Ladetipp fürs Auto |

Verbrauch, Erzeugung und Statistik gibt es je Tag, Monat, Jahr und gesamt.

## Einrichten

Beim ersten Start *Automatisch suchen* antippen oder die IP-Adresse des FEMS von Hand eingeben
(Geräteliste im Router). Die Suche prüft alle 254 Adressen im Netz des Handys (/24). Das lokale
Gast-Passwort ist ab Werk `user`. Das Handy muss im selben Netz sein; unterwegs geht es per VPN
ins Heimnetz. Zur Anlage gibt es auch eine Demo mit Beispieldaten.

## Prognose und Ladetipp

Die App lernt aus den letzten 35 Tagen, wie viel Leistung die Anlage je Tagesstunde aus der
Sonnenstrahlung macht, und rechnet das mit der Wetterprognose von [Open-Meteo](https://open-meteo.com)
hoch. Vom Ertrag gehen der übliche Verbrauch und die Batterieladung ab; der Rest ist der Überschuss
fürs Auto. Open-Meteo erhält dafür nur die auf etwa 10 km gerundeten Koordinaten des eingegebenen Orts.
Auf Wunsch schickt die Android-App den Tipp jeden Abend als Benachrichtigung, auch wenn sie zu ist.

Die Rechnung gibt es zweimal: `www/js/forecast.js` für die App, `ChargeForecast.java` für die
Benachrichtigung. Beide Tests nutzen `android/app/src/test/resources/forecast.json`; nach Änderungen
mit `UPDATE_FIXTURE=1 npm test` neu erzeugen und `./gradlew testDebugUnitTest` ausführen.

## Ersparnis und Vorjahr

Strompreis und Einspeisevergütung gibst du unter *Statistik* ein; sie bleiben auf dem Handy. Ersparnis
ist der nicht gekaufte Strom plus die Vergütung, für alle Zeiträume mit den aktuellen Preisen gerechnet.

Weil das FEMS nur rund 15 Monate speichert, hebt die App die Tageswerte selbst auf und holt fehlende
Tage bei jeder Verbindung nach. Diese Sammlung liegt nur auf dem Handy; beim Deinstallieren geht sie verloren.

## Meldungen (Android)

Hinter dem Regler-Symbol oben rechts lassen sich drei Meldungen einschalten: Störung oder Warnung der
Anlage, Wochen- und Monatsbericht, ungewöhnlich hoher Verbrauch nachts. Dafür fragt die App im WLAN etwa
alle 30 Minuten das FEMS ab, auch wenn sie zu ist. Ungewöhnlich heißt: Der Grundverbrauch der letzten
Nacht lag mindestens 50 % und 100 W über dem Üblichen der zwei Wochen davor. Das Passwort schickt die App
erst, wenn sich die Gegenstelle als FEMS zu erkennen gibt. Eine Störung steht auch auf der Seite *Aktuell*.

## Installieren und Releases

Jeder Merge in `main` (außer reinen Änderungen an `.md`-Dateien) testet und baut die App und legt
sie unter *Releases* ab, siehe `.github/workflows/release.yml`:

- `Energie-….apk` für Android: laden, öffnen, fertig. Updates installieren sich über die alte Version.
- `Energie-…-unsigniert.ipa` für iPhones, wird nach der APK nachgereicht. Bekommt GitHub keinen Mac-Rechner,
  fehlt sie; dann unter *Actions* beim Lauf *Re-run failed jobs* wählen. Apple verlangt eine Signatur mit der eigenen Apple-ID.
  Das geht ohne Mac mit Werkzeugen wie Sideloadly oder AltStore.

Die installierte App schaut bei jedem Start nach einem neueren Release und bietet es an. Unter
Android lädt und startet sie die Installation selbst, unter iOS öffnet sie nur die Release-Seite.
Dafür muss das Repository öffentlich sein.

Einmalig nötig ist das Repository-Secret `ANDROID_KEYSTORE_BASE64` (*Settings → Secrets and variables
→ Actions*): der Signierschlüssel als Base64. Den Schlüssel sicher aufbewahren und nie einchecken.
Ohne ihn lassen sich installierte Apps nicht mehr aktualisieren.

## Selbst bauen

Nötig ist Node 24. `npm install && npx cap sync`, danach:

- **Android:** `cd android && ./gradlew assembleDebug` (Android-SDK nötig). Ergebnis:
  `android/app/build/outputs/apk/debug/app-debug.apk`.
- **iOS:** auf einem Mac `npx cap open ios`, in Xcode unter *Signing & Capabilities* das eigene Team
  wählen und auf dem iPhone starten. Mit kostenloser Apple-ID läuft die App 7 Tage, dann neu aufspielen.
- **Ohne Installation:** `npm start` auf einem Rechner im Heimnetz und die angezeigte Adresse im
  Handy-Browser öffnen, in Safari dann *Teilen → Zum Home-Bildschirm*.

## Entwickeln

- `npm run fake-fems` startet ein nachgebildetes FEMS auf Port 8085, `npm test` die Tests.
- Die Android-Tests des Hintergrunddienstes brauchen `node tools/fake-fems.mjs 18099 stoerung` und
  `FEMS_TEST_PORT=18099`; ohne die Variable entfällt der Verbindungstest.
- Die Oberfläche liegt ohne Build-Schritt in `www/`. Nach Änderungen `npx cap sync` ausführen.

## Grenzen

- FEMS speichert lokal rund 15 Monate. Ältere Monate zeigt die App nur, soweit sie sie
  selbst gesammelt hat; *Gesamt* nutzt die
  Zählerstände seit Inbetriebnahme.
- Monats- und Jahreswerte des laufenden Tages hinken bis zu einer Stunde nach, weil FEMS die
  Zähler stündlich speichert.
- Benachrichtigungen gibt es nur unter Android. Das gelernte Modell frischt sich auf, wenn die App im
  Heimnetz geöffnet wird.
