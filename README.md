# Health Coach

A personal training planner that reads your Garmin data and the weather, then suggests today's workout, the next two best options and a plan for the following seven days. It runs as a double-click Mac app or as a web app on a home NAS, from the same code.

General fitness guidance only, not medical advice. Not affiliated with Garmin, Intervals.icu, Google or OpenAI.

Buy me a coffee-style small donations are welcome and help me maintain the app.  https://ko-fi.com/ivomihaylov

## What it does

- Reads sleep, HRV, Body Battery, resting heart rate, stress, training load and recent activities through the Garmin Personal API (read-only).
- Blends five weather models from Open-Meteo (UK Met Office, ECMWF, DWD ICON, NOAA GFS, Météo-France) and shows a day graph, a 7-day outlook and a RainViewer rain radar.
- Applies your rules: a fixed daily commitment (a dog walk by default), daylight and dry roads for cycling, a minimum temperature, a latest finish time, no workout more than twice a week or two days running.
- Tracks muscle freshness (green fresh, orange recovering, red overworked) and steers strength work to the muscles that need it.
- Suggests what to wear and what to eat before, during and after.
- Optional AI coach review and on-demand workouts ("Ask for a workout") using your own Gemini or OpenAI key.
- "Send to Garmin" through Intervals.icu, which uploads planned workouts to Garmin Connect. One target type per workout.
- Calendar: on the Mac it writes to a calendar you choose; on the NAS it publishes a subscription feed and reads secret iCal addresses to plan around appointments.

## Updating: manual by default

Nothing is fetched and no AI is used until you press **Update everything**. Opening the app shows the last update with its age. Settings, App, "Update by itself every hour" switches hourly updates on. "Create workout" and "Ask again" use the AI once each time you press them.

## Mac app

Needs Apple's Command Line Tools (`xcode-select --install`). No other dependencies.

```
./build.sh             # builds build/Health Coach.app (Intel and Apple silicon, macOS 12 or later)
./build.sh --install   # also copies it to /Applications
```

API keys are entered in Settings and stored in the macOS Keychain. Settings and history live in `~/Library/Application Support/Health Coach/`. The build signs the app with a local identity created in `signing/` (not committed).

## NAS or any web server with PHP

Needs Apache with `.htaccess` support and PHP 8 with curl. Mount the web share, then:

```
COACH_URL=http://your-nas/coach ./nas/deploy.sh /Volumes/Web/coach
```

Open `http://your-nas/coach/` from any device on the home network. Everything it keeps (settings, keys, history) is in `coach/data/`, as guarded files that the web server refuses to serve. Keys never reach the browser. `nas/config.php` sets the time zone and the home-network-only restriction; keep that restriction on, and do not expose the folder to the internet.

## Keys you need

| Service | What for | Required |
|---|---|---|
| Garmin Personal API key | Your training and recovery data | Yes, for the personal parts |
| Gemini or OpenAI API key | Coach review and on-demand workouts | No |
| Intervals.icu API key | Sending workouts to a Garmin watch | No |

Weather, geocoding and radar need no key.

## First settings to change

The defaults are examples: the place (Greenwich), the daily walk (08:00 to 10:00), body weight, protein target and diet notes. Change them in Settings. The built-in food ideas follow a low-FODMAP pattern; the diet notes in Settings are passed to the AI coach.

## Privacy

Everything is kept on your own Mac or server; there is no developer server and no tracking. Data goes only to the services you connect and the weather and map providers. [PRIVACY.md](PRIVACY.md) lists exactly what each one receives.

## Layout

- `web/` the whole interface and planning logic (plain JavaScript, no build step), shared by both versions
- `Sources/` the Mac shell (Swift, WebKit, EventKit, Keychain)
- `nas/` the PHP side for the NAS version, plus `deploy.sh`
- `tests/` logic tests (`node tests/engine.test.js`), screen tests for the Mac build (`tests/ui.sh`), stand-in services

## Tests

```
node tests/engine.test.js
./build.sh && ./tests/ui.sh lifted shot
MANUAL=1 ./tests/ui.sh lifted manual 1240x1500 full 13:20 light tests/ui-manual.js
```

The fixtures are invented data, not anyone's real readings.

## Credits

- Weather data by [Open-Meteo.com](https://open-meteo.com/), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app blends several of its models, so the figures shown are derived from that data. The [Open-Meteo licence page](https://open-meteo.com/en/licence) lists the national weather services behind it.
- Weather radar data by [RainViewer](https://www.rainviewer.com/). Its [free API](https://www.rainviewer.com/api.html) is for personal and educational use.
- Radar base map: Esri, HERE, Garmin, © OpenStreetMap contributors.
- UK postcode search: [postcodes.io](https://postcodes.io/).

## Licence

[MIT](LICENSE) for the code. The weather, radar and map data keep their providers' own terms, so check those before any commercial use.
