# JK3DA PDF Studio

**Kostenloser PDF-Editor für Windows — komplett offline.**
*Free, fully offline PDF editor for Windows (German UI).*

Kein Abo, keine Cloud, kein Konto, keine Telemetrie. Alles läuft lokal auf deinem Rechner.

![JK3DA PDF Studio](docs/screenshot.png)

---

## Features

- **Ansehen & Navigieren** — schnelles Rendering auch bei vielen hundert Seiten, Zoom (Strg+Mausrad), Einzelseite/Fortlaufend/Doppelseite, Volltextsuche mit hervorgehobenen Treffern, anklickbare Links, Lesezeichen, Text markieren & kopieren
- **Mehrere Dokumente** — PDFs in Tabs nebeneinander öffnen, wechseln und schließen
- **Anmerkungen** — Text, Markieren, Unterstreichen, Durchstreichen, Freihand, Linien, Pfeile, Rechtecke, Ellipsen, Notizen — mit Resize-Griffen, Kontextmenü, Undo/Redo
- **Unterschriften** — zeichnen, speichern, per Vorschau exakt platzieren
- **Stempel** — GENEHMIGT, BEZAHLT, ENTWURF oder eigener Text, optional mit Datum
- **Seiten organisieren** — drehen, löschen, duplizieren, verschieben (Drag & Drop), zusammenführen, aufteilen, extrahieren, zuschneiden
- **Formulare** — Felder erkennen und ausfüllen, festschreiben (flatten)
- **Echtes Schwärzen** — Inhalte werden wirklich entfernt, nicht nur überdeckt
- **Passwortschutz** — PDFs mit AES-256 verschlüsseln (Passwort zum Öffnen und für Rechte), geschützte PDFs mit Passwort öffnen
- **Texterkennung (OCR)** — macht gescannte Seiten durchsuchbar, ohne sie zu verändern: der erkannte Text liegt unsichtbar über der Originalseite; Formulare, Lesezeichen und Anmerkungen bleiben erhalten (Deutsch und Englisch eingebaut)
- **Messen** — Distanz, Fläche und Umfang in mm
- **Konvertieren** — PDF zu Bildern (PNG/JPG), PDF aus Bildern erstellen
- **Dokument-Werkzeuge** — Wasserzeichen, Kopf-/Fußzeilen, Seitenzahlen, Metadaten bearbeiten/entfernen
- **Drucken** — sauber über den System-Druckdialog
- **Claude im Seitenfenster** (optional) — Fragen zum Dokument stellen, Formulare ausfüllen und Anmerkungen setzen lassen; mit Chat-Verlauf, Modellwahl und drei Arbeitsweisen (ändern, vorher fragen, nur lesen)
- **Gewohnte Bedienung** — Acrobat-Tastenkürzel (Hilfe → Tastenkürzel), Drag & Drop, „Öffnen mit"-Integration

## Download

**[Neueste Version unter Releases](../../releases/latest)**

| Datei | Zweck |
|---|---|
| `…-Setup.exe` | Installation mit Startmenü-Eintrag und „Öffnen mit"-Integration |
| `…-Portable.exe` | Ohne Installation, läuft auch vom USB-Stick |
| `….zip` | Beide Varianten plus Kurzanleitung, zum Weitergeben |

> **Hinweis zur Windows-SmartScreen-Warnung:** Beim ersten Start kann „Unbekannter
> Herausgeber" erscheinen, weil die App nicht code-signiert ist (Zertifikate kosten
> laufend Geld). Das ist bei kostenloser Open-Source-Software üblich —
> *Weitere Informationen → Trotzdem ausführen*. Der komplette Quellcode liegt offen
> in diesem Repository; die App macht von sich aus keinerlei Netzwerkzugriffe.

## Transparenz

Diese App wurde mit **Claude** (KI-Assistent von Anthropic) entwickelt — unter Anleitung,
Prüfung und Aufsicht von JK3DA. Veröffentlicht wird nur, was JK3DA geprüft und freigegeben hat.
Der gesamte Quellcode ist hier offen einsehbar, inklusive der vollständigen Commit-Historie und
einer Unit-Test-Suite.

## Optionale Zusatzfunktionen

Office-Import und Kompression nutzen die freien Programme LibreOffice bzw. Ghostscript, wenn
sie auf dem Rechner installiert sind — die App findet sie von selbst. Ohne sie funktioniert
alles andere vollständig. Beide werden bewusst **nicht mitgeliefert** (eigene Lizenzen,
u. a. GPL/AGPL).

Passwortschutz (qpdf, Apache-2.0) und Texterkennung (Tesseract als WebAssembly, Apache-2.0)
sind eingebaut und brauchen nichts weiter.

## Datenschutz

Die App stellt von sich aus **keine Netzwerkverbindungen** her. Keine Telemetrie, keine
Update-Pings, keine Cloud. Was du bearbeitest, bleibt auf deinem Rechner.

**Einzige Ausnahme — nur wenn du sie benutzt:** die Claude-Anbindung (Seitenfenster „Claude"
bzw. *Werkzeuge → Claude-Steuerung*, standardmäßig aus). Sie arbeitet mit deinem eigenen,
auf dem Rechner installierten Claude Code und deiner Anmeldung. Was Claude dabei im Dokument
liest, geht an Claude (Anthropic) — an JK3DA geht nichts.

## Lizenz

[MIT](LICENSE) — verwendete Open-Source-Bibliotheken stehen unter ihren jeweiligen
Lizenzen (überwiegend MIT und Apache-2.0). Die Lizenztexte im Wortlaut zeigt die App unter
*Hilfe → Lizenzen*; sie liegen außerdem als `THIRD-PARTY-LICENSES.txt` im Programmordner.
