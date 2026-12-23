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
| Verschieben | Möbelstück oder Pfeil greifen und ziehen | halten und ziehen | mit der Maus ziehen |
| Drehen | Menü **Drehen**, am Ring ziehen; oder Thumbstick links/rechts | am Ring ziehen | am Ring ziehen |
| Größe ändern | Menü **Größe**, an einem Würfel ziehen; oder Thumbstick vor/zurück | am Würfel ziehen | am Würfel ziehen |
| Farbe, Duplizieren, Entfernen | Menü neben dem Möbelstück | Menü | Menü |
| Rückgängig | Katalog | Katalog | Katalog |
| Katalog verschieben | Griff unter dem Katalog ziehen | – | – |

In AR sollte auf der Quest die Raumeinrichtung abgeschlossen sein: Dann erkennt die App Boden und Wände des echten
Zimmers. Ohne sie gilt der Hit-Test oder die Bodenhöhe des Systems.

## UI-Konzept

Vorbild ist die App „Layout“ der Meta Quest: weiße Maßlinien, blaue Flächen, Griffe in Magenta, dunkle Menüs.

- **Nicht-diegetische Flächen:** Katalog und Menü gehören nicht zum Raum, wenden sich dem Nutzer zu und werden nie von
  Möbeln verdeckt. Wer sich länger als eine Sekunde vom Katalog abwendet, findet ihn vor sich wieder. Auf dem Smartphone
  liegt immer nur eine der beiden am Bildrand: das Menü, solange ein Möbelstück ausgewählt ist, sonst der Katalog.
- **Werkzeuge am Objekt:** Pfeile, Drehring und Würfel sitzen am Möbelstück und sind selbst implementiert. Getroffen
  wird nach Winkelabstand zum Strahl, darum sind sie auch aus der Ferne leicht zu greifen. Maße stehen direkt daneben.
- **Ein Strahl je Hand:** Sichtbarer Strahl und Auswahl kommen aus derselben Quelle (`targetRaySpace`). Zittern wird
  gedämpft, und das angezielte Element hält den Strahl leicht fest.
- **Raum als Bezug:** Ein Punktraster (30 cm) liegt auf Boden und Wänden, in AR auf den echten. Der Zeiger liegt auf der
  getroffenen Fläche. Im virtuellen Zimmer rasten Möbel an Wänden und bei Vielfachen von 45° ein.
- **Vorschau:** Vor dem Platzieren zeigt ein blaues Modell Ort, Größe und Drehung.
- **Fehler verzeihen:** Entfernen liegt abseits der Farben, jede Änderung lässt sich rückgängig machen, und neu
  erschienene Knöpfe reagieren erst nach 0,4 s, damit ein doppelter Druck nichts Falsches trifft.
- **Rückmeldung:** Aufleuchten beim Zielen, kurze Vibration, leise Töne, weiche Übergänge.
- **Gleich in AR und VR:** dieselben Flächen mit denselben Funktionen; der aktive Modus steht oben rechts im Katalog, auf dem
  Smartphone auch im Menü.

## Aufbau

- `index.html`: Szene und Startknöpfe
- `js/look.js`: gemeinsame Gestaltung (Farben, Flächen, Glaskasten, Zeiger, Maßschilder)
- `js/room.js`: virtuelles Zimmer, erkannte Flächen des echten Zimmers, Licht
- `js/catalog.js`: Möbelkatalog, Laden, Umfärben, Vorschaubilder
- `js/gizmo.js`: Pfeile, Drehring, Würfel und Maßlinien am ausgewählten Möbelstück
- `js/input.js`: gemeinsamer Zeiger für Controller, Hände, Touch und Maus; Hit-Test, Vibration, Töne
- `js/panel.js`: Katalog und Werkzeugmenü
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
