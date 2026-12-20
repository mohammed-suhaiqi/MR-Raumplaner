# MR-Raumplaner

Möbel in AR und VR platzieren und anpassen. Kürteil im Kurs Mixed Reality (HTW Berlin).
Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri

**Starten:** https://mohammed-suhaiqi.github.io/MR-Raumplaner/ im Browser der Meta Quest oder in Chrome auf einem
Android-Smartphone mit ARCore öffnen und **AR** oder **VR** wählen. Am PC läuft die Szene mit der Maus.

## Bedienung

| Aktion | Meta Quest | Android (AR) | PC |
| --- | --- | --- | --- |
| Möbelstück wählen | Strahl auf das Panel, Trigger | Panel antippen | Panel anklicken |
| Platzieren | Boden anzielen, Trigger | Fläche antippen | Boden anklicken |
| Auswählen | Möbelstück anzielen, Trigger | antippen | anklicken |
| Verschieben | Trigger halten und ziehen | halten und ziehen | mit der Maus ziehen |
| Drehen | Thumbstick links/rechts oder Panel `-` / `+` | Panel `-` / `+` | Panel `-` / `+` |
| Skalieren, Farbe, Entfernen | Panel | Panel | Panel |
| Auswahl aufheben | `Fertig` oder Boden anzielen, Trigger | `Fertig` oder Fläche antippen | `Fertig` oder Boden anklicken |

In AR muss die Quest den Raum kennen (Einstellungen: Raumeinrichtung), sonst findet der Hit-Test keinen Boden.

## UI-Konzept

Das Panel ist nicht-diegetisch: Es gehört nicht zum Raum, dreht sich zum Nutzer und gleitet zurück ins
Sichtfeld, wenn es länger als eine Sekunde nicht zu sehen ist. Es zeigt den aktiven Modus und wechselt je nach
Auswahl zwischen Katalog und Werkzeugen. In AR und VR ist es dasselbe Panel mit denselben Funktionen.

## Aufbau

- `index.html`: Szene, Raum, Licht, Eingabe
- `js/menu.js`: Katalog, Panel, Bodentextur
- `js/placement.js`: Platzierung per Strahl (VR, PC) und Hit-Test (AR)
- `js/manipulation.js`: Auswählen, Verschieben, Drehen, Skalieren, Färben, Löschen, Speichern
- `models/`: glTF-Modelle

Das Layout wird im Browser gespeichert (localStorage). In AR liegt der Nullpunkt dort, wo die Session startet,
darum stehen gespeicherte Möbel nach einem Neustart relativ zur neuen Startposition.

## Lokal starten

```
python -m http.server 8080
```

Dann http://localhost:8080 öffnen. Auf der Quest über USB: `adb reverse tcp:8080 tcp:8080`.

## Fremdanteile

- [A-Frame 1.8.0](https://aframe.io) (MIT)
- 3D-Modelle: Kenney Furniture Kit 2.0 (CC0), siehe `models/License.txt`
