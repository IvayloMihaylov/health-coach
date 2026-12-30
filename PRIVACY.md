# Privacy

Health Coach runs on your own Mac or your own server. The developer runs no server for it and receives nothing: no accounts, analytics, adverts or tracking.

## What is kept, and where

| | Mac app | NAS version |
|---|---|---|
| API keys | macOS Keychain | `coach/data/` on your server |
| Settings, saved readings, plans and history | `~/Library/Application Support/Health Coach/` | `coach/data/` on your server |

On the NAS version the keys and data are plain text on your server. The web server is told not to serve that folder, and the app answers only your home network by default. Anyone who can open the server's files can read them.

## What is sent, and to whom

The app contacts these services directly. Each has its own privacy policy.

| Service | What it receives | When |
|---|---|---|
| Garmin | Your Garmin key, to read your data | At each update, if a key is saved |
| Open-Meteo | The coordinates of your chosen place, or a town you search for | At each update and place search |
| postcodes.io | A UK postcode you search for | Place search only |
| RainViewer and Esri | Which map area to draw | At each update |
| Google Gemini or OpenAI (optional) | See below | At updates that need a new review, and when you ask for a workout or another review |
| Intervals.icu (optional) | The workout you send, with its date | When you send, change or remove one; it passes workouts on to Garmin |
| Your calendar provider (optional) | On the Mac, your workouts, through macOS Calendar. On the NAS, a request for each calendar address you added | At each update |

These services also see your internet address, as any website does.

## If you add an AI key

The AI receives a summary, not your raw Garmin account: sleep, HRV, heart rate, Body Battery, stress, weight, food totals, the last 7 days of activities, the names and exercises of today's sessions, the weather, your place name, your rules, your diet notes and anything you type in the notes or request box. Appointment titles are not sent. The app does not add your name or email, but a Garmin activity name or your own notes may contain personal details.

How long the provider keeps this, and whether it is used to improve its models, depends on your plan with them. Without an AI key, nothing is sent to an AI.

## Calendar feed (NAS version)

The feed lists your planned and completed workouts. Any device on your home network that knows the address can read it.

## Deleting your data

- Remove a key: Settings, Connections, Remove.
- Mac: quit the app, then delete the folder above.
- NAS: delete the `coach` folder.
- Workouts already sent to Intervals.icu, Garmin or a calendar must be deleted there.
