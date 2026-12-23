# Wocheneinkauf

Der gemeinsame Einkaufsplan der Familie, fürs iPhone und für Android (Samsung).

- **Liste pro Woche**, sortiert nach Abteilungen im Supermarkt. Offenes aus früheren Wochen bleibt stehen, bis es besorgt ist.
- **Abhaken:** Alle sehen nach wenigen Sekunden, was noch fehlt und wer was besorgt hat.
- **Jede Woche:** Milch, Brot und Co. stehen automatisch auf jeder neuen Liste.
- **Wer besorgt es?** Einträge lassen sich jemandem zuteilen.
- **Ohne Empfang:** Die Liste funktioniert auch im Funkloch und gleicht sich später ab.

## Einrichten (einmalig)

Die Schritte 1 und 2 sind erledigt: Die Daten liegen im Supabase-Projekt „Karteikarten-App“ (`ydsyvtpqgobligxjvpop`) in den Tabellen `ek_*`.

1. **Datenbank:** In Supabase im *SQL Editor* den Inhalt von [`supabase/setup.sql`](supabase/setup.sql) ausführen.
2. **Verbinden:** Projekt-URL und *Publishable key* (Supabase → *Settings → API Keys*) in [`config.js`](config.js) eintragen.
3. **Online stellen:** GitHub → *Settings → Pages → Deploy from a branch*, Branch wählen, Ordner `/ (root)`.
4. **Familie anlegen:** App öffnen, Familie anlegen, unter *Familie* die Einladung verschicken.

## Sicherheit

Der Familien-Code im Einladungslink ist der Schlüssel zur Liste: Wer ihn hat, kann sie sehen und ändern. Die Tabellen selbst sind von außen gesperrt; die App erreicht sie nur über die Funktionen `ek_*`, die den Code prüfen.

## Aufbau

Statische Web-App ohne Build. `kern.js` enthält Wochenrechnung, Kategorien und Eingabe-Erkennung, `app.js` Oberfläche und Abgleich, `sw.js` den Offline-Speicher. Nach Änderungen an der Dateiliste `CACHE` in `sw.js` hochzählen.

Lokal starten: `python3 -m http.server`, dann `http://localhost:8000` öffnen.

Schrift: Bricolage Grotesque (SIL Open Font License, siehe `fonts/LICENSE.txt`).
