# Szybkie Oko

Szybkie Oko to otwarte narzędzie do czytania polskich tekstów metodą tunelowej prezentacji wzrokowej, czyli wyświetlania tekstu po jednym słowie w stałym punkcie ekranu, wraz z towarzyszącym mu badaniem pilotażowym. Czas ekspozycji każdego słowa zależy od jego trudności, którą przed odczytem szacuje model językowy Claude (Anthropic) w skali 0–9, przy niezmienionym średnim tempie. Badanie (n = 1, okulograf Tobii Pro X3-120, 120 Hz, 450 słów na minutę) zestawia tę ocenę z zachowaniem wzroku dla 1032 słów z 8 tekstów i porównuje rozumienie tekstu przy tempie sterowanym przez AI oraz tempie klasycznym.

**Strony:**
- Trener: https://patwronski.github.io/tunnel-vision-research
- Badanie, wyniki i odtwarzacz wzroku: https://patwronski.github.io/tunnel-vision-research/study.html

![Tryb adaptacyjny z okulografem: po mrugnięciu tekst zatrzymuje się i powtarza słowo](assets/demo/demo-mrugniecie.gif)

## Jak używać

Trener działa w przeglądarce bez instalacji. Wbudowane teksty mają gotowe oceny trudności i pytania, więc wystarczy wybrać tekst, tempo i nacisnąć spację. Żeby przeanalizować własny tekst, potrzebny jest klucz API Anthropic; jest zapisywany tylko w przeglądarce i wysyłany wyłącznie do api.anthropic.com.

Lokalnie:

```bash
python3 -m http.server 8000
# potem http://localhost:8000/
```

## Badanie

Jedna osoba (n=1) przeczytała 8 tekstów w tempie AI i w tempie klasycznym, przy tym samym średnim tempie, z okulografem zapisującym wzrok. Wyniki, wykresy i odtwarzacz nagrania są na [stronie badania](https://patwronski.github.io/szybkie-oko/study.html). To pilotaż, a nie rozstrzygnięcie.

Powtórzenie analizy (Python 3 + numpy):

```bash
python tools/analyze.py data/szybkie-oko-data.zip
```

Wynik trafia do `data/results.json` i `data/sessions/PAT.json`. Własną sesję z okulografem można nagrać według [instrukcji dla Windows](README-windows.md) (po angielsku): most `tools/gaze_server.py` i strona `experiment.html`.

## Co gdzie jest

- `index.html`, `src/app.js`: trener
- `study.html`, `src/study.js`: strona badania
- `experiment.html`, `src/experiment.js`, `tools/gaze_server.py`: nagrywanie sesji z okulografem
- `src/prezentacja.js`: silnik wyświetlania i tempa
- `src/ai-core.js`, `src/ai.js`: zapytania do Claude (mapa trudności, pytania)
- `tools/analyze.py`: analiza danych
- `data/`: teksty, wyniki i surowe nagrania (`szybkie-oko-data.zip`)
- `docs/`: dokumentacja projektu (PRD, roadmapa)

## Licencje

Kod: MIT ([LICENSE](LICENSE)). Dane: CC BY 4.0 ([data/LICENSE.md](data/LICENSE.md)). Jeśli korzystasz z danych, podaj źródło:

> Pat Wronski (2026). *Szybkie Oko: eye-tracking data for tunelowa prezentacja wzrokowa with AI pacing* (n=1 pilot). https://github.com/patwronski/szybkie-oko
