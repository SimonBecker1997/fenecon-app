# Energie: schlichte App für FENECON-Anlagen (FEMS)

Zeigt die Werte eines FENECON-Wechselrichters mit Speicher auf Android und iOS. Die App spricht
im Heimnetz direkt mit dem FEMS, ohne Cloud (nur die Prognose holt Wetterdaten aus dem Internet),
oder unterwegs über das FENECON-Portal. Sie liest nur; Einstellungen der Anlage ändert sie nie.

| Seite | Inhalt |
|---|---|
| Aktuell | Energiefluss live: Solar, Haus, Batterie, Netz. Dazu die Werte von heute |
| Verbrauch | Was das Haus verbraucht hat und woher es kam: Solar, Batterie, Netz |
| Erzeugung | Wohin der Solarstrom ging, und was Solar, Batterie und Netz geliefert haben |
| Statistik | Erzeugung und Verbrauch über die Zeit, Autarkie, Eigenverbrauch, Ladestand, Bilanz, Ersparnis in Euro, Vergleich zum Vorjahr |
| Prognose | Erwarteter Solarertrag der nächsten Tage, bestes Zeitfenster heute, Ladetipp fürs Auto |

Verbrauch, Erzeugung und Statistik gibt es je Tag, Monat, Jahr und gesamt.

## Einrichten

Auf der Anmeldeseite wählst du *Heimnetz* oder *Online*. Beide Zugänge bleiben gespeichert; das
Nutzersymbol oben rechts zeigt, wie du angemeldet bist, und dort wechselst du oder meldest dich ab.

**Heimnetz:** *Automatisch suchen* antippen oder die IP-Adresse des FEMS von Hand eingeben
(Geräteliste im Router). Die Suche prüft alle 254 Adressen im Netz des Handys (/24). Das lokale
Gast-Passwort ist ab Werk `user`. Das Handy muss im selben Netz sein.

**Online:** mit E-Mail und Passwort von [portal.fenecon.de](https://portal.fenecon.de) anmelden. Die App
speichert nur das Sitzungstoken, nicht das Passwort; *Abmelden* macht es auch im Portal ungültig.

Ohne Anlage gibt es eine Demo mit Beispieldaten.

### Was online anders ist

| | Heimnetz | Online |
|---|---|---|
| Historie | rund 15 Monate, Älteres nur aus der eigenen Sammlung | seit Inbetriebnahme |
| Vorjahresvergleich | aus der eigenen Sammlung | wird bei Bedarf geladen |
| Tempo | sofort | je nach Auslastung des Portals sofort oder einige Sekunden, selten gar keine Antwort |
| Anlage offline | keine Verbindung | letzte gemeldete Werte, mit Hinweis |

Die Schnittstelle des Portals ist nicht öffentlich dokumentiert. Ändert FENECON sie, kann der
Online-Zugang ausfallen; das Heimnetz ist davon nicht betroffen.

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

## Installieren und Releases

Jeder Merge in `main` (außer reinen Änderungen an `.md`-Dateien) testet und baut die App und legt
sie unter *Releases* ab, siehe `.github/workflows/release.yml`:

- `Energie-….apk` für Android: laden, öffnen, fertig. Updates installieren sich über die alte Version.
- `Energie-…-unsigniert.ipa` für iPhones: Apple verlangt eine Signatur mit der eigenen Apple-ID.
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

- `npm run fake-fems` startet ein nachgebildetes FEMS auf Port 8085 (mit `-- --portal` ein
  nachgebildetes Portal auf Port 8086), `npm test` die Tests.
- Die Oberfläche liegt ohne Build-Schritt in `www/`. Nach Änderungen `npx cap sync` ausführen.

## Grenzen

- Im Heimnetz speichert das FEMS rund 15 Monate. Ältere Monate zeigt die App nur, soweit sie sie
  selbst gesammelt hat; *Gesamt* nutzt die
  Zählerstände seit Inbetriebnahme.
- Monats- und Jahreswerte des laufenden Tages hinken bis zu einer Stunde nach, weil FEMS die
  Zähler stündlich speichert.
- Benachrichtigungen gibt es nur unter Android. Das gelernte Modell frischt sich auf, wenn die App mit
  bestehender Verbindung geöffnet wird.
