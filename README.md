# MR-Raumplaner

Möbel in AR und VR platzieren und anpassen. Kürteil im Kurs Mixed Reality (HTW Berlin).
Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri

**Starten:** https://mohammed-suhaiqi.github.io/MR-Raumplaner/ im Browser der Meta Quest oder in Chrome auf einem
Android-Smartphone mit ARCore öffnen und **AR** oder **VR** wählen. Am PC läuft die Szene mit der Maus.

## Bedienung

| Aktion | Meta Quest | Android (AR) | PC |
| --- | --- | --- | --- |
| Möbelstück wählen | Karte anzielen, Trigger | Karte antippen | Karte anklicken |
| Platzieren | Vorschau auf den Boden richten, Trigger | Boden antippen | Boden anklicken |
| Auswählen | Möbelstück anzielen, Trigger | antippen | anklicken |
| Verschieben | Trigger halten und ziehen | halten und ziehen | mit der Maus ziehen |
| Drehen, Skalieren | Thumbstick oder Regler im Panel | Regler im Panel | Regler im Panel |
| Farbe, Duplizieren, Entfernen | Panel | Panel | Panel |
| Rückgängig | Panel | Panel | Panel |
| Panel verschieben | Griff unter dem Panel ziehen | – | Griff unter dem Panel ziehen |

In AR sollte auf der Quest die Raumeinrichtung abgeschlossen sein, damit der Hit-Test den echten Boden erkennt.

## UI-Konzept

- **Nicht-diegetisches Panel:** Es gehört nicht zum Raum, dreht sich zum Nutzer und wird nie von Möbeln verdeckt.
  Verlässt es für mehr als eine Sekunde das Sichtfeld, gleitet es zurück. Auf dem Smartphone liegt es am unteren Bildrand.
- **Ein Strahl je Hand:** Sichtbarer Strahl und Auswahl kommen aus derselben Quelle (`targetRaySpace`). Zittern wird
  gedämpft, und das angezielte Element hält den Strahl leicht fest.
- **Vorschau:** Vor dem Platzieren zeigt ein durchscheinendes Modell Ort, Größe und Drehung.
- **Fehler verzeihen:** Entfernen liegt abseits der übrigen Knöpfe, und jede Änderung lässt sich rückgängig machen.
- **Rückmeldung:** Aufleuchten beim Zielen, kurze Vibration der Controller, weiche Übergänge.
- **Gleich in AR und VR:** dasselbe Panel mit denselben Funktionen; der aktive Modus steht oben rechts.

## Aufbau

- `index.html`: Szene
- `js/room.js`: virtuelles Zimmer und Licht
- `js/catalog.js`: Möbelkatalog, Laden, Umfärben und Hervorheben
- `js/input.js`: gemeinsamer Zeiger für Controller, Touch und Maus, Hit-Test
- `js/panel.js`: Bedienpanel
- `js/planner.js`: Platzieren, Verschieben, Drehen, Skalieren, Löschen, Rückgängig, Speichern
- `models/`: glTF-Modelle und Bodentextur

Das Layout des virtuellen Zimmers wird im Browser gespeichert (localStorage). In AR beginnt der Raum leer, weil die
Positionen des virtuellen Zimmers nicht zum echten passen; beim Verlassen von AR ist das Zimmer wieder da.

## Lokal starten

```
python -m http.server 8080
```

Dann http://localhost:8080 öffnen. Auf der Quest über USB: `adb reverse tcp:8080 tcp:8080`.

## Fremdanteile

- [A-Frame 1.8.0](https://aframe.io) (MIT)
- 3D-Modelle und Bodentextur: [Poly Haven](https://polyhaven.com) (CC0), siehe `models/License.txt`
