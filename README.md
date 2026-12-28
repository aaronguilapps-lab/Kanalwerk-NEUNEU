# Kanalwerk

Kanalwerk ist ein browserbasierter Senderlisten-Editor im Stil einer Windows-Desktop-Anwendung. Dateien werden lokal im Browser verarbeitet und nicht automatisch hochgeladen.

## Aktueller Stand

Die neue Projektgrundlage ist eingerichtet. Enthalten sind eine responsive Oberfläche, Dateiauswahl und Drag-and-drop, ein erster Import für M3U/M3U8, CSV/TSV und VDR, eine Sender-Tabelle mit Suche und Filtern, einfache Bearbeitung sowie Export.

Die erweiterten Receiver-Formate (Enigma2 lamedb v4/Bouquets, DVBViewer INI, CHL/CHMax und SDX) sind noch nicht implementiert. Auch erweiterte Funktionen wie Mehrfachbearbeitung, Favoritenverwaltung und vollständige formatspezifische Roundtrips folgen noch.

## Lokal starten

Voraussetzung: Node.js 20 oder neuer.

```bash
npm install
npm run dev
```

Produktionsbuild:

```bash
npm run build
npm run preview
```

## Datenschutz

Die Verarbeitung findet lokal im Browser statt. Die Anwendung benötigt kein Benutzerkonto und keinen Backend-Server.

## Unterstützte Importformate im aktuellen Stand

- M3U / M3U8
- CSV / TSV (einfacher Tabellenimport)
- VDR `channels.conf` (Basisimport)

## Geplante Formate

- Enigma2 lamedb v4, optional mit Bouquets
- DVBViewer INI
- CHL / CHMax
- SDX
