# Vantage – Signal Terminal

PC-Programm (Windows) mit Live-Kursen und automatischen **LONG-/SHORT-Signalen** – inspiriert von Profi-Plattformen wie BlackRock Aladdin, aber für den privaten Gebrauch.

## Was es kann

### Startseite „Einstieg“
- Die **besten Einstiege zuerst**: alle Werte der Watchlist werden geprüft und nach Qualität sortiert
- Pro Gelegenheit: **LONG/SHORT**, **Sterne (1–5)**, **Einstiegszone** (auf Rücksetzer warten statt hinterherlaufen), **Stop**, **Ziel 1 und 2**, **gültig bis**, **Gründe** und **Positionsgröße**
- **Ampel**: 🟢 jetzt einsteigen (Kurs in der Zone) · 🟡 auf Rücksetzer warten · 🔴 Finger weg (wichtige Wirtschaftsdaten in den nächsten 90 Minuten)
- **Wirtschaftskalender**: wichtige Termine (Zinsentscheide, Inflation, Arbeitsmarkt) der nächsten 24 Stunden
- **Benachrichtigung**, sobald ein Kurs in die Einstiegszone läuft (Glocke oben rechts einschalten)
- Wenn nichts gut ist: „Gerade keine gute Gelegenheit“

### Terminal und Scanner

- **Live-Kurse ohne Konto oder API-Key**: Aktien, Indizes, Forex, Rohstoffe und Krypto (Yahoo Finance, bei Krypto zusätzlich Binance als Ersatz)
- **Signal pro Wert**: LONG, SHORT oder NEUTRAL mit Score von −100 bis +100
- **Gründe**: zeigt genau, welche Faktoren für bzw. gegen das Signal sprechen
- **Smart-Money-Analyse**: Marktstruktur (BOS/CHoCH), Liquiditäts-Sweeps (Stop-Hunts), Fair Value Gaps, Premium/Discount
- **Klassische Indikatoren**: EMA 20/50/200, RSI, MACD, ADX, Bollinger-Bänder, Volumen
- **Übergeordneter Zeitrahmen** wird mitgerechnet (z. B. 1 Std + 4 Std)
- **Trade-Plan**: Einstieg, Stop-Loss, Ziel 1 (1,5 R), Ziel 2 (3 R) direkt im Chart
- **Positionsgröße**: aus Kontogröße und Risiko in %
- **Backtest**: Trefferquote, Profit-Faktor und Ergebnis der Signale auf dem geladenen Kursverlauf
- **Scanner**: alle Werte der Watchlist, sortiert nach Signalstärke, automatisch alle 5 Minuten
- **Windows-Benachrichtigung** bei neuem Signal (Glocke oben rechts)
- Zeitrahmen: 15 Min, 1 Std, 4 Std, 1 Tag

### Großes Geld (öffentlich gemeldete Positionen)

- **Insider (US-Aktien)**: Käufe und Verkäufe von Vorständen und Direktoren aus den offiziellen SEC-Meldungen (Form 4), letzte 90 Tage
- **COT-Bericht (CFTC)**: wöchentliche Positionen von Fonds und Profi-Hedgern bei Gold, Silber, Öl, Gas, Kupfer, Währungen, S&P 500, Nasdaq, Dow, Bitcoin, Ether
- **Krypto-Futures (Binance)**: Funding Rate, Long/Short-Verhältnis aller Trader und der Top-Trader, Open Interest
- **Nachrichten**: Stimmung der aktuellen Schlagzeilen

Diese Daten fließen mit bis zu ±25 Punkten in den Score ein. Alles legal und öffentlich – keine Insider-Informationen.

## Einrichten (einmalig) – mit automatischen Updates

1. Auf GitHub (Konto **foragario4-collab**) ein neues Repository mit dem Namen **vantage** anlegen und auf **Public** stellen.
   Der Name muss genau `vantage` sein, sonst findet das Programm seine Updates nicht (steht in `package.json` unter `build.publish`).
2. **Den kompletten Inhalt dieses Ordners** hochladen (inkl. `.github`-Ordner) und auf **Commit changes** klicken.
3. Im Reiter **Actions** läuft „Vantage bauen und veröffentlichen“ (ca. 5–8 Minuten).
4. Danach rechts auf **Releases** → neueste Version → **Vantage-Setup-x.y.z.exe** herunterladen und installieren.

Ab jetzt sucht Vantage beim Start und alle 3 Stunden selbst nach neuen Versionen, lädt sie im Hintergrund und zeigt
unten rechts „Update bereit – Jetzt neu starten“. Oben links neben dem Namen steht die Versionsnummer – ein Klick darauf sucht sofort nach Updates.

## Ein Update veröffentlichen

1. In `package.json` die **Versionsnummer erhöhen** (z. B. `1.1.0` → `1.2.0`).
2. Geänderte Dateien ins Repository hochladen.
3. GitHub baut automatisch die neue Version und veröffentlicht sie als Release – alle installierten Programme holen sie sich selbst.

Hinweis: Nur die **installierte** Version (Setup) aktualisiert sich selbst, nicht die alte Portable-EXE.
Windows zeigt beim ersten Installieren evtl. „Der Computer wurde durch Windows geschützt“ → **Weitere Informationen → Trotzdem ausführen**.

## Lokal starten (optional)

```bash
npm install
npm start
```

## Bedienung

- Suche oben links: Name oder Symbol eingeben (z. B. „Apple“, „BTC“, „Gold“), Enter fügt hinzu
- Pfeiltasten ↑ ↓ wechseln den Wert
- Chart: Mausrad = Zoom, Ziehen = verschieben, Doppelklick = zurücksetzen
- Dreiecke im Chart = frühere Signale aus dem Backtest (hell = Treffer, blass = Stop)

## Hinweis

Keine Anlageberatung. Die Signale entstehen automatisch aus technischen Indikatoren und können falsch sein. Zuerst auf einem Demokonto testen.
