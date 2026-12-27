# Hilfsprogramme

JK3DA PDF Studio läuft ohne zusätzliche Programme. Zwei Funktionen greifen auf fremde
Programme zurück, ein drittes liegt der App bei:

| Funktion | Programm | Woher die App es nimmt |
|---|---|---|
| Passwortschutz, geschützte PDFs öffnen | qpdf (Apache-2.0) | liegt bei — dieser Ordner, samt Lizenztexten |
| Office-Datei importieren | LibreOffice | normale Installation auf dem Rechner (`Programme\LibreOffice`) |
| Komprimieren | Ghostscript | normale Installation auf dem Rechner (`Programme\gs\gs…`) |

LibreOffice und Ghostscript werden bewusst nicht mitgeliefert (Größe, eigene Lizenzen —
u. a. GPL/AGPL). Fehlt eines, erklärt die App das beim Aufruf der Funktion und bietet die
Download-Seite an.

Die Texterkennung (OCR) braucht kein Programm: sie ist eingebaut (Tesseract als WebAssembly,
Sprachdaten Deutsch und Englisch). Lizenzhinweise dazu: `tesseract-LICENSE.txt`.

Liegt hier zusätzlich eine `soffice.exe` oder `gswin64c.exe`, hat sie Vorrang vor der
Installation auf dem Rechner.
