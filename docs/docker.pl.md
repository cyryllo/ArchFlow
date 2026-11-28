# ArchFlow w Dockerze

<p>
 <a href="docker.md">English</a> | <b>Polski</b>
</p>

Gotowy obraz jest publikowany w GitHub Container Registry po każdym udanym buildzie gałęzi `master`:

```
ghcr.io/cyryllo/archflow
```

| Tag | Znaczenie |
|---|---|
| `latest` | Najnowszy build gałęzi `master` |
| `0.6.1` (dowolna wersja) | Konkretna wersja ArchFlow, z `package.json` |
| `sha-abc1234` | Konkretny commit |

Na razie obraz jest budowany tylko dla `linux/amd64`.

We wszystkich przykładach poniżej ArchFlow działa na porcie **9500**. Porty takie jak 80 czy 8080 są często zajęte przez inne usługi, więc 9500 jest bezpieczniejszym wyborem. Możesz go zmienić, patrz [Zmiana portu](#zmiana-portu).

## Opcja 1: Docker Compose (zalecane)

Nie trzeba klonować repozytorium, wystarczy sam plik compose.

```bash
# 1. Utwórz katalog na ArchFlow i pobierz plik compose
mkdir archflow && cd archflow
curl -O https://raw.githubusercontent.com/cyryllo/ArchFlow/master/compose.yml

# 2. Pobierz obraz i uruchom kontener w tle
docker compose pull
docker compose up -d
```

Otwórz **http://localhost:9500** w przeglądarce. Diagramy są zapisywane jako pliki JSON w `./diagrams`, obok `compose.yml`.

Codzienne komendy (uruchamiane z tego samego katalogu):

```bash
docker compose ps                   # czy działa?
docker compose logs -f              # podgląd logów
docker compose stop                 # zatrzymanie (kontener zostaje)
docker compose start                # ponowne uruchomienie
docker compose down                 # zatrzymanie i usunięcie kontenera (diagramy zostają w ./diagrams)
docker compose pull && docker compose up -d   # aktualizacja do najnowszego obrazu
```

Aby przypiąć konkretną wersję zamiast `latest`, ustaw `ARCHFLOW_VERSION`, w linii komendy albo w pliku `.env` obok `compose.yml`:

```bash
ARCHFLOW_VERSION=0.6.1 docker compose up -d
```

## Opcja 2: `docker run`

```bash
docker run -d --name archflow \
  -p 9500:80 \
  -v "$(pwd)/diagrams:/data/diagrams" \
  --restart unless-stopped \
  ghcr.io/cyryllo/archflow:latest
```

Codzienne komendy:

```bash
docker ps                        # czy działa?
docker logs -f archflow          # podgląd logów
docker stop archflow             # zatrzymanie kontenera
docker start archflow            # ponowne uruchomienie
docker rm -f archflow            # usunięcie kontenera (diagramy zostają w ./diagrams)
```

Aktualizacja: `docker pull ghcr.io/cyryllo/archflow:latest`, potem `docker rm -f archflow` i ponownie komenda powyżej. Diagramy zostają w `./diagrams`.

Jeśli wolisz nazwany wolumen Dockera zamiast katalogu na hoście, użyj `-v archflow-diagrams:/data/diagrams`. Wolumen przetrwa `docker rm`. Podgląd i usuwanie:

```bash
docker volume ls                                                          # lista wolumenów
docker run --rm -v archflow-diagrams:/data alpine ls -la /data            # zawartość wolumenu
docker volume rm archflow-diagrams                                        # usunięcie wolumenu razem z diagramami
```

## Opcja 3: Budowanie ze źródeł

Jeśli masz sklonowane repozytorium, możesz zbudować obraz samodzielnie zamiast go pobierać:

```bash
docker compose up -d --build                     # zbuduj z lokalnych źródeł i uruchom
docker compose -f compose.dev.yml up --build     # wariant deweloperski: porty 3000 (aplikacja) i 3001 (API)
```

## Zmiana portu

Port to liczba **przed** dwukropkiem w mapowaniu portów (`HOST:KONTENER`). W kontenerze ArchFlow zawsze nasłuchuje na `80`, zmieniasz tylko stronę hosta.

- **Compose:** zmień linię `ports` w `compose.yml`, np. na `- "9600:80"`, i uruchom `docker compose up -d`.
- **`docker run`:** zmień `-p 9500:80` np. na `-p 9600:80`.

Sprawdzenie, czy port jest wolny (Linux): `ss -ltn | grep :9500` (brak wyniku oznacza, że jest wolny).

## Jak działa kontener

Warto wiedzieć, zanim uruchomisz go na serwerze:

- **Jeden kontener, dwa procesy.** nginx serwuje aplikację na porcie `80` w kontenerze, a mały backend w Node.js (port `3001`) zapisuje diagramy. nginx przekazuje zapytania `/api/...` do backendu, więc wystarczy wystawić port 80 (zmapowany na 9500 na hoście). Portu 3001 nie wystawiaj.
- **Gdzie są diagramy.** Backend zapisuje każdy diagram jako plik JSON w `/data/diagrams` w kontenerze. Obraz nie deklaruje wolumenu, więc **jeśli nic tam nie zamontujesz, diagramy są tylko wewnątrz kontenera**. Przetrwają `stop`/`start`/restart, ale **znikną po `docker rm`, `docker compose down` albo przy aktualizacji do nowego obrazu**. Zawsze montuj katalog albo nazwany wolumen (przykłady powyżej to robią).
- **Katalog na hoście czy nazwany wolumen.**
  - Katalog na hoście (`./diagrams:/data/diagrams`): pliki widać bezpośrednio na dysku, łatwo je skopiować i zrobić kopię zapasową. Jeśli katalog nie istnieje, Docker sam go utworzy przy pierwszym starcie.
  - Nazwany wolumen (`archflow-diagrams:/data/diagrams`): miejscem zarządza Docker (na Linuksie w `/var/lib/docker/volumes/`). Nie widać go jako zwykłego katalogu, ale nie ma problemu z uprawnieniami opisanego niżej.
- **Właściciel plików (Linux).** Kontener działa jako `root`, więc katalog `./diagrams` i pliki JSON w nim należą na hoście do `root`. Aby je ręcznie edytować, przenosić czy usuwać, użyj `sudo` albo przejmij je: `sudo chown -R $USER: diagrams`. ArchFlow dalej będzie działał.
- **Działa bez internetu.** Wszystko, czego potrzebuje aplikacja, jest w obrazie, więc kontener startuje w kilka sekund i nie potrzebuje internetu, poza samym pobraniem obrazu.
- **Restarty.** Oba przykłady używają `restart: unless-stopped`: kontener wstaje sam po awarii albo po restarcie maszyny, chyba że sam go zatrzymasz.
- **Logowanie.** Z `compose.yml` od wersji 0.9.0 ArchFlow wymaga logowania: zobacz [Konta i logowanie](#konta-i-logowanie). Z `AUTH_MODE=none` nie ma kont i każdy, kto otworzy adres, może przeglądać, zmieniać i usuwać diagramy. Taką instalację trzymaj w zaufanej sieci.
- **Kopie zapasowe.** Wszystko, co zapisuje ArchFlow, jest w `/data/diagrams` (czyli w katalogu `./diagrams`), łącznie z kontami (`.archflow/auth.json`), więc wystarczy kopia tego katalogu.

## Konta i logowanie

Od wersji 0.9.0 ArchFlow w Dockerze może wymagać logowania. Włącza je `compose.yml` (`AUTH_MODE=local`). Sam obraz albo `compose.yml` sprzed 0.9.0 działają jak dotąd, bez logowania (`AUTH_MODE=none`).

**Pierwszy administrator.** W świeżym ArchFlow z logowaniem pierwsza osoba, która go otworzy, zobaczy *Utwórz konto administratora*. Zrób to od razu po uruchomieniu kontenera: do tego czasu każdy, kto dotrze do adresu, mógłby zająć tę rolę. Możesz też ustawić `ADMIN_EMAIL` i `ADMIN_PASSWORD` (np. w `.env`), a konto powstanie przy starcie kontenera. Działa to tylko, dopóki nie ma żadnych kont.

**Role**

| Rola | Może |
|---|---|
| Administrator | Wszystko, plus użytkownicy, grupy, ustawienia i dziennik zmian (☰ → *Użytkownicy i ustawienia*) |
| Edytor | Tworzyć, zmieniać i usuwać diagramy |
| Czytelnik | Otwierać diagramy bez ich zmieniania |

Każdy zalogowany widzi wszystkie diagramy *zespołu*, a *prywatne* tylko wtedy, gdy zostały mu udostępnione (niżej). Administratorzy widzą wszystko. Każdy diagram zapamiętuje, kto go utworzył i kto zmienił ostatni; *Moje diagramy* pokazują tę drugą osobę.

**Dodawanie osób.** W ☰ → *Użytkownicy i ustawienia* wpisz e-mail, imię i rolę, a potem kliknij *Dodaj użytkownika*. ArchFlow raz pokaże hasło tymczasowe. Przekaż je tej osobie; przy pierwszym logowaniu ustawi własne. W tym samym panelu resetujesz hasła, zmieniasz role oraz wyłączasz i usuwasz użytkowników. ArchFlow zawsze zostawia co najmniej jednego aktywnego administratora.

**Dostęp publiczny.** Gdy włączysz *Ustawienia* → *Dostęp publiczny*, niezalogowani mogą otworzyć ArchFlow i projektować. Zapisują tylko w swojej przeglądarce albo do pliku, nigdy na serwer, i mogą się zalogować przyciskiem u góry.

**Udostępnianie diagramu** (0.9.1). W *Moich diagramach* autor diagramu albo administrator klika *Udostępnij*:
- **Zespół** (domyślnie): widzą go wszyscy zalogowani, a edytorzy mogą go zmieniać.
- **Prywatny**: tylko autor, administratorzy i osoby dodane w oknie.
- **Osoby i grupy**: każda z *Może oglądać* albo *Może edytować*. Czytelnik może tylko oglądać, niezależnie od wyboru.
- **Linki**: każdy, kto ma link, zobaczy diagram tylko do odczytu, bez konta. Link może wygasnąć po 7, 30 albo 90 dniach i można go w każdej chwili unieważnić. Przy logowaniu linki zastępują stare adresy `/display/<nazwa>`, które wymagają teraz zalogowania.

*Moje diagramy* oznaczają diagramy prywatne, udostępnione Tobie i takie, które możesz tylko oglądać.

**Grupy** (0.9.9). W zakładce *Grupy* w ☰ → *Użytkownicy i ustawienia* administrator tworzy grupy (np. *Zespół sieci*) i dodaje do nich osoby. W oknie *Udostępnij* można wtedy udostępnić diagram całej grupie, z prawem *Może oglądać* albo *Może edytować*:
- Kto dołączy do grupy później, też dostaje ten dostęp, a kto z niej wyjdzie, traci go.
- Gdy ktoś ma dostęp na kilka sposobów (bezpośrednio i przez grupy), liczy się najszerszy.
- Usunięcie grupy kończy dostęp, który dawała; diagramy zostają.

**Dziennik zmian** (0.9.9). Zakładka *Dziennik* pokazuje, kto co zrobił i kiedy:
- logowania i nieudane próby logowania;
- utworzenie, zapis, zmianę nazwy i usunięcie diagramów, zmiany udostępniania, utworzenie i unieważnienie linków;
- zmiany użytkowników, grup, tokenów i ustawień.

Zmiany zrobione przez asystentów AI albo skrypty pokazują nazwę tokenu. Dziennik można filtrować po osobie, rodzaju działania albo tekście i pobrać w całości jako CSV. Zawiera e-maile i imiona, nigdy hasła ani tokeny. Jest w `.archflow/audit.log` w katalogu z diagramami. Po przekroczeniu 5 MB plik dostaje nazwę `audit.log.1`, więc zostaje mniej więcej ostatnie 5–10 MB historii. ArchFlow bez logowania nie prowadzi dziennika.

**Tokeny dla asystentów AI i skryptów.**
- Każdy użytkownik tworzy własne tokeny w *Konto* → *Tokeny*: tylko do odczytu albo do odczytu i zmian, z opcjonalną datą wygaśnięcia. Token działa z uprawnieniami właściciela.
- Tokeny mogą tworzyć administratorzy, użytkownicy z zaznaczonym *API i MCP* albo wszyscy, gdy włączone jest *Ustawienia* → *Dostęp do API i MCP dla wszystkich*.
- Administrator widzi wszystkie tokeny w zakładce *Tokeny* i może unieważnić każdy z nich.
- Zobacz [Asystenci AI (MCP)](mcp.pl.md#mcp-w-dockerze-przez-http).

**Sesje**
- Zalogowanie trwa 30 dni.
- Zmiana hasła wylogowuje pozostałe przeglądarki.
- Wyłączenie użytkownika od razu go wylogowuje i zatrzymuje jego tokeny.
- Po 10 nieudanych logowaniach z jednego adresu w ciągu 15 minut logowanie z niego jest zablokowane do końca tego okresu.

**HTTPS.** We własnej sieci logowanie działa przez zwykłe HTTP. Przez internet wystaw ArchFlow za reverse proxy z HTTPS, np. Nginx Proxy Manager. Proxy musi przekazywać `X-Forwarded-Proto` (większość to robi), żeby ciasteczko logowania było oznaczone jako bezpieczne. Nie dokładaj zabezpieczenia hasłem w samym proxy (basic auth): zajmuje ten sam nagłówek `Authorization`, którego potrzebują tokeny.

**Gdzie są konta.** Konta, grupy i ustawienia są w `.archflow/auth.json` w katalogu z diagramami, a dziennik obok, w `.archflow/audit.log`. Hasła są zapisane jako skróty scrypt, a tokeny jako skróty SHA-256. Rób kopię katalogu `.archflow` razem z diagramami.

**Zgubione hasło jedynego administratora?**
1. Zatrzymaj kontener.
2. Usuń `.archflow/auth.json` z katalogu z diagramami (może być potrzebne `sudo`).
3. Uruchom kontener ponownie i utwórz administratora od nowa.

Diagramy i dziennik zostają. Konta, grupy i tokeny przepadają i trzeba je dodać ponownie.

## Konfiguracja

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `ARCHFLOW_VERSION` | `latest` | Tag obrazu używany przez `compose.yml`. |
| `ENABLE_SERVER_STORAGE` | `true` | Zapis diagramów jako plików na serwerze (Moje diagramy). `false` przełącza na zapis tylko w przeglądarce (sesja). |
| `STORAGE_PATH` | `/data/diagrams` | Gdzie w kontenerze zapisywane są diagramy. Tu montuj katalog z hosta albo wolumen. |
| `AUTH_MODE` | `none` w obrazie, `local` w `compose.yml` | `local` = konta i logowanie, `none` = bez logowania (tylko zaufane sieci). Zobacz [Konta i logowanie](#konta-i-logowanie). |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | *(puste)* | Tworzą pierwszego administratora przy starcie, zamiast kreatora. Używane tylko, gdy nie ma jeszcze kont. |
| `MCP_TOKEN` | *(puste)* | Tylko bez logowania (`AUTH_MODE=none`): włącza serwer MCP dla asystentów AI pod `/mcp`. Z logowaniem każdy używa własnego tokenu. Klienci wysyłają go jako `Authorization: Bearer <token>`. Zobacz [Asystenci AI (MCP)](mcp.pl.md#mcp-w-dockerze-przez-http). |

Aby wyłączyć zapis serwerowy i wrócić do zapisu tylko w przeglądarce (sesja), ustaw `ENABLE_SERVER_STORAGE=false`:
```bash
ENABLE_SERVER_STORAGE=false docker compose up -d
# albo
docker run -d -p 9500:80 -e ENABLE_SERVER_STORAGE=false ghcr.io/cyryllo/archflow:latest
```

Co wtedy zmienia się w aplikacji, opisuje sekcja [Zapisywanie i otwieranie diagramów](saving.pl.md).

---

[← Powrót do README](README.pl.md)
